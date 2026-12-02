//! Qwen2 / Qwen3 causal LM on candle with KV cache, grammar-constrained JSON decoding
//! through llguidance, and fast-forwarding of grammar-forced tokens: tokens the schema
//! determines uniquely (keys, punctuation) are appended and fed to the model in one
//! multi-token pass instead of one forward pass each.

use std::{collections::HashSet, path::PathBuf, sync::Mutex};

use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use llguidance::{Matcher, ParserFactory, api::TopLevelGrammar};
use serde::Deserialize;
use serde_json::Value;
use tokenizers::Tokenizer;
use toktrie::TokEnv;
use toktrie_hf_tokenizers::ByteTokenizer;

use super::{
    GenParams, GenerationResult, GenerationStop, LlmProvider, ProviderError,
    json_schema::grammar_for,
    profiles::{ResolvedLlmProfile, decoder_identity, local_config_hash},
    qwen2,
    sampling::{NEG_INF, Sampler, SplitMix64, apply_repetition_penalty},
    template::{ChatTemplate, TemplateMessage},
};
use crate::{
    device::{dtype_name, resolve_dtype, select_device},
    hub, logging,
    schemas::{FinishReason, InferenceMessage, LocalModelIdentity},
};

const LOGGER: &str = "hiresense.ai.llm";
/// Prompt tokens per forward pass: bounds the attention mask and activation memory.
const PREFILL_CHUNK: usize = 1024;

type Model = qwen2::ModelForCausalLM;

#[derive(Deserialize, Default)]
struct GenerationConfig {
    #[serde(default)]
    repetition_penalty: Option<f32>,
    #[serde(default)]
    top_k: Option<usize>,
    #[serde(default)]
    top_p: Option<f32>,
    #[serde(default)]
    eos_token_id: Option<Value>,
}

fn eos_ids(value: Option<&Value>) -> Vec<u32> {
    match value {
        Some(Value::Number(n)) => n.as_u64().map(|v| vec![v as u32]).unwrap_or_default(),
        Some(Value::Array(list)) => list.iter().filter_map(|v| v.as_u64().map(|v| v as u32)).collect(),
        _ => Vec::new(),
    }
}

struct Loaded {
    model: Model,
    device: Device,
}

pub struct CandleLlmProvider {
    state: Mutex<Loaded>,
    tokenizer: Tokenizer,
    template: ChatTemplate,
    eos: HashSet<u32>,
    vocab_size: usize,
    repetition_penalty: f32,
    top_k: usize,
    top_p: f32,
    factory: ParserFactory,
    identity: LocalModelIdentity,
}

/// A provider failure; the cause is logged at DEBUG level only (it can never contain the
/// prompt: candle, tokenizer and grammar errors describe shapes, ids and schema keywords).
fn failed(line: u32, error: &dyn std::fmt::Display) -> ProviderError {
    logging::log(
        logging::Level::Debug,
        LOGGER,
        "provider failure",
        serde_json::json!({"line": line, "cause": error.to_string()}),
    );
    ProviderError::Failed
}

fn profile_error(message: &str) -> ProviderError {
    ProviderError::Profile(message.to_owned())
}

fn context_limit(max_positions: Option<usize>, tokenizer_config: &Value, known: Option<u64>) -> Option<u64> {
    let mut limits: Vec<u64> = Vec::new();
    if let Some(positions) = max_positions.filter(|p| *p > 0 && *p < 1_000_000_000) {
        limits.push(positions as u64);
    }
    if let Some(value) =
        tokenizer_config.get("model_max_length").and_then(Value::as_u64).filter(|v| *v > 0 && *v < 1_000_000_000)
    {
        limits.push(value);
    }
    if limits.is_empty() {
        return None;
    }
    limits.extend(known);
    limits.into_iter().min()
}

impl CandleLlmProvider {
    /// Blocking: resolves the snapshot, downloads missing files, loads weights, builds the
    /// grammar tokenizer environment.
    pub fn load(profile: &ResolvedLlmProfile) -> Result<Self, ProviderError> {
        let cache = PathBuf::from(&profile.model_cache_dir);
        logging::info(LOGGER, &format!("Loading LLM {} (requested device={})", profile.model, profile.device));
        let snapshot = hub::fetch(
            &cache,
            &profile.model,
            profile.revision.as_deref(),
            &["config.json", "tokenizer.json", "tokenizer_config.json"],
            &["generation_config.json"],
        )
        .map_err(|_| profile_error("LLM model files are not available"))?;
        let weights = hub::fetch_weights(&cache, &profile.model, Some(&snapshot.revision))
            .map_err(|_| profile_error("LLM model weights are not available"))?;
        if !weights.safetensors {
            return Err(profile_error("LLM weights must be safetensors"));
        }

        let read_json = |name: &str| -> Option<Value> {
            snapshot.file(name).and_then(|p| std::fs::read(p).ok()).and_then(|raw| serde_json::from_slice(&raw).ok())
        };
        let config_json = read_json("config.json").ok_or_else(|| profile_error("config.json is unreadable"))?;
        let tokenizer_config = read_json("tokenizer_config.json").unwrap_or(Value::Null);
        let generation: GenerationConfig =
            read_json("generation_config.json").and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
        let model_type = config_json.get("model_type").and_then(Value::as_str).unwrap_or_default().to_owned();

        let tokenizer = Tokenizer::from_file(snapshot.dir.join("tokenizer.json"))
            .map_err(|_| profile_error("tokenizer.json is unreadable"))?;
        let template = ChatTemplate::from_tokenizer_config(&tokenizer_config)
            .map_err(|_| profile_error("chat template is invalid"))?;
        let vocab_size = config_json
            .get("vocab_size")
            .and_then(Value::as_u64)
            .ok_or_else(|| profile_error("config.json has no vocab_size"))? as usize;

        let mut eos = eos_ids(generation.eos_token_id.as_ref());
        if eos.is_empty() {
            eos = eos_ids(config_json.get("eos_token_id"));
        }
        if eos.is_empty()
            && let Some(token) =
                tokenizer_config.get("eos_token").and_then(Value::as_str).and_then(|t| tokenizer.token_to_id(t))
        {
            eos.push(token);
        }
        if eos.is_empty() {
            return Err(profile_error("Constrained decoding requires EOS"));
        }

        let max_positions = config_json.get("max_position_embeddings").and_then(Value::as_u64).map(|v| v as usize);
        let context = context_limit(max_positions, &tokenizer_config, profile.max_context_length)
            .ok_or_else(|| profile_error("Loaded model does not declare a usable context limit"))?;

        let selected = select_device(&profile.device, LOGGER);
        let on_cuda = selected.name == "cuda";
        let dtype = resolve_dtype(&profile.dtype, on_cuda, DType::BF16);
        let build = |device: &Device, dtype: DType| -> candle_core::Result<Model> {
            // SAFETY: snapshot files are immutable hub-cache blobs for the process lifetime.
            let vb = unsafe { VarBuilder::from_mmaped_safetensors(&weights.paths, dtype, device)? };
            let cfg: qwen2::Config = serde_json::from_value(config_json.clone()).map_err(candle_core::Error::wrap)?;
            qwen2::ModelForCausalLM::new(&cfg, vb)
        };
        if model_type != "qwen2" {
            return Err(profile_error("Unsupported LLM architecture: only qwen2 (Qwen2.5) is supported"));
        }
        let (model, device, dtype, device_label) = match build(&selected.device, dtype) {
            Ok(model) => (model, selected.device.clone(), dtype, selected.name),
            Err(error) if on_cuda => {
                logging::warn(LOGGER, &format!("LLM CUDA load failed ({error}); falling back to CPU"));
                let model = build(&Device::Cpu, DType::F32).map_err(|e| failed(line!(), &e))?;
                (model, Device::Cpu, DType::F32, "cpu")
            }
            Err(error) => return Err(failed(line!(), &error)),
        };
        // Same convention as the Python service: torch reports "cuda:0".
        let device_name = if device_label == "cuda" { "cuda:0" } else { "cpu" };

        let mut byte_tokenizer = ByteTokenizer::from_tokenizer(tokenizer.clone()).map_err(|e| failed(line!(), &e))?;
        byte_tokenizer.set_eos_tokens(&eos);
        let tok_env: TokEnv = byte_tokenizer.into_tok_env(Some(vocab_size)).map_err(|e| failed(line!(), &e))?;
        let factory = ParserFactory::new_simple(&tok_env).map_err(|e| failed(line!(), &e))?;

        let dtype_label = dtype_name(dtype);
        let identity = LocalModelIdentity {
            provider: "huggingface".into(),
            model: profile.model.clone(),
            config_hash: local_config_hash(
                "candle",
                &profile.model,
                &snapshot.revision,
                device_name,
                dtype_label,
                context,
            ),
            revision: snapshot.revision.clone(),
            device: device_name.into(),
            dtype: dtype_label.into(),
            max_context_length: context,
            decoder: decoder_identity(),
        };
        logging::info(
            LOGGER,
            &format!(
                "Loaded LLM {} revision={} device={device_name} dtype={dtype_label} context={context}",
                profile.model, snapshot.revision
            ),
        );
        Ok(Self {
            state: Mutex::new(Loaded { model, device }),
            tokenizer,
            template,
            eos: eos.into_iter().collect(),
            vocab_size,
            repetition_penalty: generation.repetition_penalty.unwrap_or(1.0),
            top_k: generation.top_k.unwrap_or(0),
            top_p: generation.top_p.unwrap_or(1.0),
            factory,
            identity,
        })
    }

    fn matcher_for(&self, schema: &Value) -> Result<Matcher, ProviderError> {
        let grammar = TopLevelGrammar::from_json_schema(grammar_for(schema));
        let parser = self.factory.create_parser(grammar);
        let matcher = Matcher::new(parser);
        match matcher.get_error() {
            Some(_) => Err(profile_error("JSON schema is not supported by the decoder")),
            None => Ok(matcher),
        }
    }

    /// Runs `tokens` through the model starting at `offset` and returns the logits of the
    /// last position as f32 on the host.
    fn forward(&self, loaded: &mut Loaded, tokens: &[u32], offset: usize) -> Result<Vec<f32>, ProviderError> {
        let mut position = offset;
        let mut last: Option<Tensor> = None;
        for chunk in tokens.chunks(PREFILL_CHUNK) {
            let input = Tensor::from_slice(chunk, (1, chunk.len()), &loaded.device).map_err(|e| failed(line!(), &e))?;
            let logits = loaded.model.forward(&input, position).map_err(|e| failed(line!(), &e))?;
            position += chunk.len();
            last = Some(logits);
        }
        let logits = last.ok_or_else(|| failed(line!(), &"missing value"))?;
        let logits = logits
            .squeeze(0)
            .and_then(|t| t.squeeze(0))
            .and_then(|t| t.to_dtype(DType::F32))
            .map_err(|e| failed(line!(), &e))?;
        let mut values: Vec<f32> = logits.to_vec1().map_err(|e| failed(line!(), &e))?;
        values.truncate(self.vocab_size);
        Ok(values)
    }
}

fn interrupted(reason: FinishReason) -> GenerationResult {
    GenerationResult { text: String::new(), tokens_generated: 0, finish_reason: reason }
}

impl LlmProvider for CandleLlmProvider {
    fn describe_identity(&self) -> LocalModelIdentity {
        self.identity.clone()
    }

    fn render_prompt(
        &self,
        messages: &[InferenceMessage],
        assistant_prefix: Option<&str>,
    ) -> Result<String, ProviderError> {
        let rendered: Vec<TemplateMessage<'_>> =
            messages.iter().map(|m| TemplateMessage { role: m.role.as_str(), content: &m.content }).collect();
        self.template
            .render(&rendered, assistant_prefix)
            .map_err(|_| profile_error("LLM chat template did not render text"))
    }

    fn count_tokens(&self, prompt: &str) -> Result<u64, ProviderError> {
        // The chat template already rendered every special token as text.
        let encoding = self.tokenizer.encode(prompt, false).map_err(|e| failed(line!(), &e))?;
        Ok(encoding.len() as u64)
    }

    fn generate(
        &self,
        prompt: &str,
        params: &GenParams,
        stop: &GenerationStop,
    ) -> Result<GenerationResult, ProviderError> {
        if let Some(reason) = stop.check() {
            return Ok(interrupted(reason));
        }
        let encoding = self.tokenizer.encode(prompt, false).map_err(|e| failed(line!(), &e))?;
        let prompt_ids = encoding.get_ids().to_vec();
        let mut matcher = match &params.json_schema {
            Some(schema) => Some(self.matcher_for(schema)?),
            None => None,
        };
        if let Some(reason) = stop.check() {
            return Ok(interrupted(reason));
        }

        let mut loaded = self.state.lock().map_err(|e| failed(line!(), &e))?;
        loaded.model.clear_kv_cache();
        let mut sampler = Sampler::new(params.temperature, self.top_k, self.top_p, SplitMix64::from_entropy());
        let mut seen: HashSet<u32> = prompt_ids.iter().copied().collect();
        let mut output: Vec<u32> = Vec::with_capacity(params.max_new_tokens.min(4096));
        let mut pending = prompt_ids;
        let mut offset = 0usize;
        let mut finished = false;

        let outcome = (|| -> Result<Option<FinishReason>, ProviderError> {
            while output.len() < params.max_new_tokens {
                if let Some(reason) = stop.check() {
                    return Ok(Some(reason));
                }
                let mut logits = self.forward(&mut loaded, &pending, offset)?;
                offset += pending.len();
                apply_repetition_penalty(&mut logits, &seen, self.repetition_penalty);
                if let Some(matcher) = matcher.as_mut() {
                    let mask = matcher.compute_mask_or_eos().map_err(|e| failed(line!(), &e))?;
                    let mut masked = vec![NEG_INF; logits.len()];
                    mask.iter_set_entries(|index| {
                        if let (Some(slot), Some(value)) = (masked.get_mut(index), logits.get(index)) {
                            *slot = *value;
                        }
                    });
                    logits = masked;
                }
                let token = sampler.sample(&mut logits).ok_or_else(|| failed(line!(), &"missing value"))?;
                output.push(token);
                seen.insert(token);
                if self.eos.contains(&token) {
                    if let Some(matcher) = matcher.as_mut() {
                        let _ = matcher.consume_token(token);
                    }
                    finished = true;
                    return Ok(None);
                }
                pending.clear();
                pending.push(token);
                if let Some(matcher) = matcher.as_mut() {
                    matcher.consume_token(token).map_err(|e| failed(line!(), &e))?;
                    for forced in matcher.consume_ff_tokens() {
                        if output.len() >= params.max_new_tokens {
                            break;
                        }
                        output.push(forced);
                        seen.insert(forced);
                        pending.push(forced);
                    }
                }
            }
            Ok(None)
        })();
        loaded.model.clear_kv_cache();
        drop(loaded);

        let stopped = outcome?;
        if let Some(reason) = stopped {
            // A deadline/cancel stop can end on any token: it is never a completed result.
            return Ok(interrupted(reason));
        }
        let text = self.tokenizer.decode(&output, true).map_err(|e| failed(line!(), &e))?;
        let finish_reason = if finished {
            FinishReason::Stop
        } else if output.len() >= params.max_new_tokens {
            FinishReason::Length
        } else {
            FinishReason::Unknown
        };
        Ok(GenerationResult { text, tokens_generated: output.len() as u64, finish_reason })
    }
}
