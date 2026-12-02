//! Deterministic test provider: never loads weights, answers any schema with its
//! smallest valid instance.

use serde_json::{Map, Value};

use super::{GenParams, GenerationResult, GenerationStop, LlmProvider, ProviderError, profiles::*};
use crate::{
    schemas::{FinishReason, InferenceMessage, LocalDecoderIdentity, LocalModelIdentity},
    util::canonical_hash,
};

pub const FAKE_CONTEXT_LENGTH: u64 = 32_768;

/// Smallest value accepted by a JSON schema, so the fake can answer any request.
pub fn minimal_json_instance(schema: &Value, definitions: Option<&Map<String, Value>>) -> Value {
    let Value::Object(node) = schema else { return Value::Null };
    let owned;
    let definitions = match definitions {
        Some(defs) => defs,
        None => {
            owned = ["$defs", "definitions"]
                .iter()
                .find_map(|key| node.get(*key).and_then(Value::as_object))
                .cloned()
                .unwrap_or_default();
            &owned
        }
    };
    if let Some(constant) = node.get("const") {
        return constant.clone();
    }
    if let Some(first) = node.get("enum").and_then(Value::as_array).and_then(|e| e.first()) {
        return first.clone();
    }
    if let Some(first) =
        ["anyOf", "oneOf"].iter().find_map(|k| node.get(*k).and_then(Value::as_array).and_then(|l| l.first()))
    {
        return minimal_json_instance(first, Some(definitions));
    }
    if let Some(reference) = node.get("$ref").and_then(Value::as_str)
        && let Some(target) = definitions.get(reference.rsplit('/').next().unwrap_or(reference))
    {
        return minimal_json_instance(target, Some(definitions));
    }
    let node_type = match node.get("type") {
        Some(Value::Array(list)) => list.first().and_then(Value::as_str),
        Some(Value::String(name)) => Some(name.as_str()),
        _ => None,
    };
    match node_type {
        Some("object") => {
            let properties = node.get("properties").and_then(Value::as_object).cloned().unwrap_or_default();
            let required: Vec<String> = match node.get("required").and_then(Value::as_array) {
                Some(list) if !list.is_empty() => list.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect(),
                _ => properties.keys().cloned().collect(),
            };
            let mut out = Map::new();
            for name in required {
                if let Some(child) = properties.get(&name) {
                    out.insert(name, minimal_json_instance(child, Some(definitions)));
                }
            }
            Value::Object(out)
        }
        Some("array") => {
            let count = node.get("minItems").and_then(Value::as_u64).unwrap_or(0);
            let item = node.get("items").cloned().unwrap_or(Value::Null);
            Value::Array((0..count).map(|_| minimal_json_instance(&item, Some(definitions))).collect())
        }
        Some("string") => {
            Value::String("x".repeat(node.get("minLength").and_then(Value::as_u64).unwrap_or(0) as usize))
        }
        Some("integer" | "number") => node.get("minimum").cloned().unwrap_or(Value::from(0)),
        Some("boolean") => Value::Bool(false),
        _ => Value::Null,
    }
}

pub struct FakeLlmProvider {
    model: String,
    max_context_length: u64,
}

impl FakeLlmProvider {
    pub fn new(profile: &ResolvedLlmProfile) -> Self {
        Self {
            model: profile.model.clone(),
            max_context_length: profile.max_context_length.unwrap_or(FAKE_CONTEXT_LENGTH),
        }
    }
}

impl LlmProvider for FakeLlmProvider {
    fn describe_identity(&self) -> LocalModelIdentity {
        let revision = canonical_hash(&serde_json::json!({"provider": "fake", "fixtureVersion": "2"}), false);
        LocalModelIdentity {
            provider: "huggingface".into(),
            model: self.model.clone(),
            config_hash: local_config_hash("fake", &self.model, &revision, "cpu", "float32", self.max_context_length),
            revision,
            device: "cpu".into(),
            dtype: "float32".into(),
            max_context_length: self.max_context_length,
            decoder: LocalDecoderIdentity {
                algorithm: "fake-json-schema-minimal-instance-v1".into(),
                dependency: DECODER_DEPENDENCY.into(),
                version: "fake".into(),
            },
        }
    }

    /// Deterministic ChatML rendering; production uses the tokenizer's chat template.
    fn render_prompt(
        &self,
        messages: &[InferenceMessage],
        assistant_prefix: Option<&str>,
    ) -> Result<String, ProviderError> {
        let mut rendered = String::new();
        for message in messages {
            rendered.push_str(&format!("<|im_start|>{}\n{}<|im_end|>\n", message.role.as_str(), message.content));
        }
        Ok(format!("{rendered}<|im_start|>assistant\n{}", assistant_prefix.unwrap_or("")))
    }

    fn count_tokens(&self, prompt: &str) -> Result<u64, ProviderError> {
        Ok(prompt.len() as u64)
    }

    fn generate(
        &self,
        _prompt: &str,
        params: &GenParams,
        stop: &GenerationStop,
    ) -> Result<GenerationResult, ProviderError> {
        if let Some(reason) = stop.check() {
            return Ok(GenerationResult { text: String::new(), tokens_generated: 0, finish_reason: reason });
        }
        let text = match &params.json_schema {
            Some(schema) => {
                serde_json::to_string(&minimal_json_instance(schema, None)).map_err(|_| ProviderError::Failed)?
            }
            None => "OK".to_owned(),
        };
        let tokens = text.len() as u64;
        if tokens > params.max_new_tokens as u64 {
            let truncated: String = text.chars().take(params.max_new_tokens).collect();
            return Ok(GenerationResult {
                text: truncated,
                tokens_generated: params.max_new_tokens as u64,
                finish_reason: FinishReason::Length,
            });
        }
        Ok(GenerationResult { text, tokens_generated: tokens, finish_reason: FinishReason::Stop })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn minimal_instance_covers_the_schema_keywords() {
        let schema = json!({
            "$defs": {"tag": {"type": "string", "minLength": 2}},
            "type": "object",
            "properties": {
                "n": {"type": "integer", "minimum": 3},
                "t": {"$ref": "#/$defs/tag"},
                "e": {"enum": ["a", "b"]},
                "l": {"type": "array", "items": {"type": "boolean"}, "minItems": 2},
                "o": {"type": "string"}
            },
            "required": ["n", "t", "e", "l"]
        });
        assert_eq!(minimal_json_instance(&schema, None), json!({"n": 3, "t": "xx", "e": "a", "l": [false, false]}));
    }
}
