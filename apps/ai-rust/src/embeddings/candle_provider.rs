//! Sentence-embedding provider on candle: tokenizer -> encoder -> pooling -> optional
//! normalisation, equivalent to the Sentence Transformers pipeline the model repos
//! declare (`modules.json`, `1_Pooling/config.json`).

use std::{
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use candle_core::{D, DType, Device, Tensor};
use candle_nn::VarBuilder;
use serde::Deserialize;
use tokenizers::{Tokenizer, TruncationDirection, TruncationParams, TruncationStrategy};

use super::{
    EmbeddingProvider, EmbeddingRuntimeError, EncodeFailure, EncodeParams, ProviderIdentity, ProviderResult,
    encoder::{Encoder, EncoderConfig},
    profiles::ResolvedEmbeddingProfile,
};
use crate::{
    device::{dtype_name, is_cuda_failure, resolve_dtype, select_device},
    hub::{self, WeightFiles},
    logging,
};

const LOGGER: &str = "hiresense.ai.embeddings";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Pooling {
    Cls,
    Mean,
}

#[derive(Deserialize, Default)]
struct PoolingConfig {
    #[serde(default)]
    pooling_mode_cls_token: bool,
    #[serde(default)]
    pooling_mode_mean_tokens: bool,
}

struct State {
    encoder: Encoder,
    device_name: &'static str,
    dtype: DType,
}

pub struct CandleEmbeddingProvider {
    state: Mutex<State>,
    tokenizer: Tokenizer,
    pad_id: u32,
    pooling: Pooling,
    normalize_module: bool,
    config: EncoderConfig,
    weights: WeightFiles,
    requested_dtype: String,
}

fn load_error(message: &str) -> EmbeddingRuntimeError {
    EmbeddingRuntimeError::new("EMBEDDING_MODEL_LOAD_FAILED", message)
}

fn build_encoder(
    weights: &WeightFiles,
    config: &EncoderConfig,
    device: &Device,
    dtype: DType,
) -> candle_core::Result<Encoder> {
    let vb = if weights.safetensors {
        // SAFETY: the snapshot files are immutable hub-cache blobs for the process lifetime.
        unsafe { VarBuilder::from_mmaped_safetensors(&weights.paths, dtype, device)? }
    } else {
        VarBuilder::from_pth(&weights.paths[0], dtype, device)?
    };
    let vb = ["", "roberta", "bert", "xlm-roberta"]
        .into_iter()
        .map(|prefix| if prefix.is_empty() { vb.clone() } else { vb.pp(prefix) })
        .find(|candidate| candidate.contains_tensor("embeddings.word_embeddings.weight"))
        .unwrap_or(vb);
    Encoder::load(vb, config)
}

impl CandleEmbeddingProvider {
    /// Blocking: resolves the snapshot, downloads missing files and loads the weights.
    pub fn load(profile: &ResolvedEmbeddingProfile) -> Result<Self, EmbeddingRuntimeError> {
        if profile.trust_remote_code {
            return Err(EmbeddingRuntimeError::new(
                "EMBEDDING_PROVIDER_UNSUPPORTED",
                "Models that need custom remote code are not supported by the Rust runtime",
            ));
        }
        let cache: PathBuf = PathBuf::from(&profile.model_cache_dir);
        logging::info(
            LOGGER,
            &format!("Loading embedding model {} (requested device={})", profile.model, profile.device),
        );
        let snapshot = hub::fetch(
            &cache,
            &profile.model,
            Some(&profile.revision),
            &["config.json", "tokenizer.json"],
            &["modules.json", "1_Pooling/config.json"],
        )
        .map_err(|_| load_error("Embedding model files are not available"))?;
        let weights = hub::fetch_weights(&cache, &profile.model, Some(&profile.revision))
            .map_err(|_| load_error("Embedding model weights are not available"))?;

        let raw =
            std::fs::read(snapshot.dir.join("config.json")).map_err(|_| load_error("config.json is unreadable"))?;
        let config: EncoderConfig =
            serde_json::from_slice(&raw).map_err(|_| load_error("config.json is not a supported encoder"))?;
        if !matches!(config.model_type.as_str(), "xlm-roberta" | "roberta" | "bert") {
            return Err(EmbeddingRuntimeError::new(
                "EMBEDDING_PROVIDER_UNSUPPORTED",
                format!("Unsupported embedding architecture: {}", config.model_type),
            ));
        }

        let pooling = snapshot
            .file("1_Pooling/config.json")
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|raw| serde_json::from_slice::<PoolingConfig>(&raw).ok())
            .map(|p| if p.pooling_mode_cls_token && !p.pooling_mode_mean_tokens { Pooling::Cls } else { Pooling::Mean })
            .unwrap_or(Pooling::Mean);
        let normalize_module = snapshot
            .file("modules.json")
            .and_then(|path| std::fs::read_to_string(path).ok())
            .is_some_and(|text| text.contains("models.Normalize"));

        let mut tokenizer = Tokenizer::from_file(snapshot.dir.join("tokenizer.json"))
            .map_err(|_| load_error("tokenizer.json is unreadable"))?;
        tokenizer.with_padding(None);
        let pad_id = config.padding_idx();
        // Position embeddings bound the usable length (RoBERTa reserves the pad offset).
        let reserved = if config.is_roberta() { pad_id as usize + 1 } else { 0 };
        let token_limit =
            (profile.max_length as usize).min(config.max_position_embeddings.saturating_sub(reserved)).max(1);
        tokenizer
            .with_truncation(Some(TruncationParams {
                max_length: token_limit,
                strategy: TruncationStrategy::LongestFirst,
                stride: 0,
                direction: TruncationDirection::Right,
            }))
            .map_err(|_| load_error("tokenizer truncation could not be configured"))?;

        let selected = select_device(&profile.device, LOGGER);
        let on_cuda = selected.name == "cuda";
        let dtype = resolve_dtype(&profile.dtype, on_cuda, DType::F16);
        let (encoder, device_name, dtype) = match build_encoder(&weights, &config, &selected.device, dtype) {
            Ok(encoder) => (encoder, selected.name, dtype),
            Err(error) if on_cuda => {
                logging::warn(
                    LOGGER,
                    &format!("Failed to load embedding model on CUDA ({error}); falling back to CPU"),
                );
                let encoder = build_encoder(&weights, &config, &Device::Cpu, DType::F32)
                    .map_err(|_| load_error("Embedding model failed to load"))?;
                (encoder, "cpu", DType::F32)
            }
            Err(_) => return Err(load_error("Embedding model failed to load")),
        };
        logging::info(
            LOGGER,
            &format!("Loaded embedding model {} on {device_name} ({})", profile.model, dtype_name(dtype)),
        );
        Ok(Self {
            state: Mutex::new(State { encoder, device_name, dtype }),
            tokenizer,
            pad_id,
            pooling,
            normalize_module,
            config,
            weights,
            requested_dtype: profile.dtype.clone(),
        })
    }

    fn tokenize(&self, texts: &[String]) -> Result<Vec<Vec<u32>>, EncodeFailure> {
        let encodings = self
            .tokenizer
            .encode_batch(texts.iter().map(String::as_str).collect::<Vec<_>>(), true)
            .map_err(|e| EncodeFailure::Failed(e.to_string()))?;
        Ok(encodings.into_iter().map(|e| e.get_ids().to_vec()).collect())
    }

    fn run_batches(
        &self,
        state: &State,
        tokens: &[Vec<u32>],
        params: &EncodeParams,
        cancel: &AtomicBool,
    ) -> Result<Vec<Vec<f32>>, EncodeFailure> {
        // Sentence Transformers orders by length so each batch pads as little as possible.
        let mut order: Vec<usize> = (0..tokens.len()).collect();
        order.sort_by_key(|index| std::cmp::Reverse(tokens[*index].len()));
        let mut vectors: Vec<Option<Vec<f32>>> = vec![None; tokens.len()];

        for chunk in token_budget_batches(&order, tokens, params.batch_size.max(1)) {
            if cancel.load(Ordering::Relaxed) {
                return Err(EncodeFailure::Cancelled);
            }
            let seq = chunk.iter().map(|i| tokens[*i].len()).max().unwrap_or(1).max(1);
            let mut ids = Vec::with_capacity(chunk.len() * seq);
            let mut mask = Vec::with_capacity(chunk.len() * seq);
            for index in &chunk {
                let row = &tokens[*index];
                ids.extend_from_slice(row);
                mask.extend(std::iter::repeat_n(1u32, row.len()));
                ids.extend(std::iter::repeat_n(self.pad_id, seq - row.len()));
                mask.extend(std::iter::repeat_n(0u32, seq - row.len()));
            }
            let pooled =
                self.forward(state, &ids, &mask, chunk.len(), seq).map_err(|e| EncodeFailure::Failed(e.to_string()))?;
            for (slot, vector) in chunk.iter().zip(pooled) {
                vectors[*slot] = Some(vector);
            }
        }
        vectors.into_iter().map(|v| v.ok_or_else(|| EncodeFailure::Failed("missing vector".into()))).collect()
    }

    fn forward(
        &self,
        state: &State,
        ids: &[u32],
        mask: &[u32],
        batch: usize,
        seq: usize,
    ) -> candle_core::Result<Vec<Vec<f32>>> {
        let hidden = state.encoder.forward(ids, mask, batch, seq)?;
        let pooled = match self.pooling {
            Pooling::Cls => hidden.narrow(1, 0, 1)?.squeeze(1)?,
            Pooling::Mean => {
                let mask_f = Tensor::from_slice(mask, (batch, seq), hidden.device())?
                    .to_dtype(hidden.dtype())?
                    .unsqueeze(D::Minus1)?;
                let sum = hidden.broadcast_mul(&mask_f)?.sum(1)?;
                let count = mask_f.sum(1)?.clamp(1e-9, f64::MAX)?;
                sum.broadcast_div(&count)?
            }
        };
        pooled.to_dtype(DType::F32)?.to_vec2::<f32>()
    }

    fn finish(&self, mut vectors: Vec<Vec<f32>>, params: &EncodeParams) -> Vec<Vec<f32>> {
        for vector in &mut vectors {
            if self.normalize_module {
                l2_normalize(vector);
            }
            vector.truncate(params.output_dimension);
            if params.normalize {
                l2_normalize(vector);
            }
        }
        vectors
    }

    fn fall_back_to_cpu(&self, state: &mut State) -> Result<(), EncodeFailure> {
        logging::warn(LOGGER, "CUDA embedding inference failed; falling back to CPU");
        if self.requested_dtype != "float32" && self.requested_dtype != "auto" {
            logging::warn(LOGGER, "half precision is not used on CPU; using float32");
        }
        let encoder = build_encoder(&self.weights, &self.config, &Device::Cpu, DType::F32)
            .map_err(|e| EncodeFailure::Failed(e.to_string()))?;
        *state = State { encoder, device_name: "cpu", dtype: DType::F32 };
        Ok(())
    }
}

/// Upper bound of padded tokens (batch x longest row) per forward pass: activation memory
/// stays flat however long the inputs are.
pub const MAX_TOKENS_PER_BATCH: usize = 16_384;

/// Splits length-sorted (descending) indices into batches of at most `batch_size` rows whose
/// padded size stays within [`MAX_TOKENS_PER_BATCH`]; a single oversized row is its own batch.
pub fn token_budget_batches(order: &[usize], tokens: &[Vec<u32>], batch_size: usize) -> Vec<Vec<usize>> {
    let mut batches: Vec<Vec<usize>> = Vec::new();
    let mut current: Vec<usize> = Vec::new();
    let mut longest = 0usize;
    for &index in order {
        let len = tokens[index].len().max(1);
        let widest = longest.max(len);
        if !current.is_empty() && (current.len() >= batch_size || (current.len() + 1) * widest > MAX_TOKENS_PER_BATCH) {
            batches.push(std::mem::take(&mut current));
            longest = 0;
        }
        longest = longest.max(len);
        current.push(index);
    }
    if !current.is_empty() {
        batches.push(current);
    }
    batches
}

pub fn l2_normalize(vector: &mut [f32]) {
    let norm = vector.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 0.0 {
        vector.iter_mut().for_each(|v| *v /= norm);
    }
}

impl EmbeddingProvider for CandleEmbeddingProvider {
    fn identity(&self) -> Option<ProviderIdentity> {
        let state = self.state.lock().ok()?;
        Some(ProviderIdentity { device: state.device_name.to_owned(), dtype: dtype_name(state.dtype).to_owned() })
    }

    fn encode(
        &self,
        texts: &[String],
        params: &EncodeParams,
        cancel: &AtomicBool,
    ) -> Result<ProviderResult, EncodeFailure> {
        let tokens = self.tokenize(texts)?;
        // One lock serialises encoding, the CUDA->CPU switch and identity updates.
        let mut state = self.state.lock().map_err(|_| EncodeFailure::Failed("provider lock poisoned".into()))?;
        let vectors = match self.run_batches(&state, &tokens, params, cancel) {
            Ok(vectors) => vectors,
            Err(EncodeFailure::Failed(message)) if state.device_name == "cuda" && is_cuda_failure(&message) => {
                self.fall_back_to_cpu(&mut state)?;
                self.run_batches(&state, &tokens, params, cancel)?
            }
            Err(error) => return Err(error),
        };
        let identity =
            ProviderIdentity { device: state.device_name.to_owned(), dtype: dtype_name(state.dtype).to_owned() };
        Ok(ProviderResult { vectors: self.finish(vectors, params), identity: Some(identity) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn batches_respect_the_row_cap_and_the_padded_token_budget() {
        let tokens: Vec<Vec<u32>> =
            vec![vec![0; 9000], vec![0; 8000], vec![0; 100], vec![0; 90], vec![0; 80], vec![0; 10]];
        let order: Vec<usize> = (0..tokens.len()).collect();
        let batches = token_budget_batches(&order, &tokens, 8);
        assert_eq!(
            batches,
            vec![vec![0], vec![1, 2], vec![3, 4, 5]],
            "two rows near the cap never pad together; short rows ride along within budget"
        );
        let capped = token_budget_batches(&order, &tokens, 2);
        assert_eq!(capped, vec![vec![0], vec![1, 2], vec![3, 4], vec![5]]);
        assert!(token_budget_batches(&[], &tokens, 8).is_empty());
    }

    #[test]
    fn l2_normalize_produces_unit_vectors_and_keeps_zero() {
        let mut v = vec![3.0, 4.0];
        l2_normalize(&mut v);
        assert!((v[0] - 0.6).abs() < 1e-6 && (v[1] - 0.8).abs() < 1e-6);
        let mut zero = vec![0.0, 0.0];
        l2_normalize(&mut zero);
        assert_eq!(zero, vec![0.0, 0.0]);
    }
}
