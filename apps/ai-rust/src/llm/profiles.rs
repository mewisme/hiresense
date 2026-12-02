//! LLM profile resolution and the identity hashes of a loaded local model.

use serde_json::{Value, json};

use crate::{config::LlmSettings, util::canonical_hash};

// Generic constrained-decoding algorithm. It carries no recruitment prompt, schema or
// policy version: those belong to the Node backend.
pub const DECODER_ALGORITHM: &str = "llguidance-json-schema-v1";
pub const DECODER_DEPENDENCY: &str = "llguidance";
// Pinned in Cargo.toml (`llguidance = "1.9"`); bump together with the algorithm id.
pub const DECODER_VERSION: &str = "1.9.1";
pub const FORCE_FIELD_ORDER: bool = true;
pub const MAX_CONSECUTIVE_WHITESPACES: u32 = 1;

pub fn decoder_identity() -> crate::schemas::LocalDecoderIdentity {
    crate::schemas::LocalDecoderIdentity {
        algorithm: DECODER_ALGORITHM.to_owned(),
        dependency: DECODER_DEPENDENCY.to_owned(),
        version: DECODER_VERSION.to_owned(),
    }
}

/// Hash of what actually ran: loaded snapshot, device/dtype after any CPU fallback,
/// context limit and decoder. Never request data or business versions.
pub fn local_config_hash(
    provider: &str,
    model: &str,
    revision: &str,
    device: &str,
    dtype: &str,
    max_context_length: u64,
) -> String {
    canonical_hash(
        &json!({
            "provider": provider,
            "model": model,
            "revision": revision,
            "device": device,
            "dtype": dtype,
            "maxContextLength": max_context_length,
            "decoder": {
                "algorithm": DECODER_ALGORITHM,
                "dependency": DECODER_DEPENDENCY,
                "version": DECODER_VERSION,
                "forceFieldOrder": FORCE_FIELD_ORDER,
                "maxConsecutiveWhitespaces": MAX_CONSECUTIVE_WHITESPACES,
            },
        }),
        false,
    )
}

pub fn configured_fingerprint(settings: &LlmSettings) -> String {
    let value: Value = serde_json::to_value(settings).expect("settings serialize");
    canonical_hash(&value, false)
}

struct KnownLlm {
    model: &'static str,
    max_context_length: u64,
    license_name: &'static str,
}

const KNOWN: [KnownLlm; 2] = [
    KnownLlm { model: "Qwen/Qwen2.5-1.5B-Instruct", max_context_length: 32_768, license_name: "Apache-2.0" },
    KnownLlm { model: "Qwen/Qwen2.5-3B-Instruct", max_context_length: 32_768, license_name: "Qwen-Research" },
];

#[derive(Debug, Clone)]
pub struct ResolvedLlmProfile {
    pub provider: String,
    pub model: String,
    pub revision: Option<String>,
    pub device: String,
    pub dtype: String,
    pub model_cache_dir: String,
    pub trust_remote_code: bool,
    pub license_name: String,
    pub max_context_length: Option<u64>,
    pub config_hash: String,
}

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct LlmProfileError(pub String);

pub fn resolve_llm_profile(settings: &LlmSettings) -> ResolvedLlmProfile {
    let lowered = settings.model.to_lowercase();
    let known = KNOWN.iter().find(|k| k.model.to_lowercase() == lowered);
    ResolvedLlmProfile {
        provider: if settings.provider == "fake" { "fake" } else { "candle" }.to_owned(),
        model: known.map_or_else(|| settings.model.clone(), |k| k.model.to_owned()),
        revision: settings.revision.clone().filter(|r| !r.is_empty()),
        device: settings.device.clone(),
        dtype: settings.dtype.clone(),
        model_cache_dir: settings.model_cache_dir.to_string_lossy().into_owned(),
        trust_remote_code: settings.trust_remote_code,
        license_name: known.map_or("UNKNOWN", |k| k.license_name).to_owned(),
        max_context_length: known.map(|k| k.max_context_length),
        config_hash: configured_fingerprint(settings),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_models_resolve_case_insensitively_with_their_limits() {
        let settings = LlmSettings { model: "qwen/qwen2.5-3b-instruct".into(), ..LlmSettings::default() };
        let profile = resolve_llm_profile(&settings);
        assert_eq!(profile.model, "Qwen/Qwen2.5-3B-Instruct");
        assert_eq!(profile.max_context_length, Some(32_768));
        assert_eq!(profile.license_name, "Qwen-Research");
    }

    #[test]
    fn unknown_models_have_no_declared_limit() {
        let settings = LlmSettings { model: "acme/chat".into(), ..LlmSettings::default() };
        let profile = resolve_llm_profile(&settings);
        assert_eq!((profile.max_context_length, profile.license_name.as_str()), (None, "UNKNOWN"));
    }

    #[test]
    fn fingerprint_depends_on_every_setting_and_is_stable() {
        let a = LlmSettings::default();
        let mut b = LlmSettings::default();
        assert_eq!(configured_fingerprint(&a), configured_fingerprint(&b));
        b.default_temperature = 0.2;
        assert_ne!(configured_fingerprint(&a), configured_fingerprint(&b));
    }

    #[test]
    fn local_config_hash_changes_with_device() {
        let on = |device| local_config_hash("candle", "m", "r", device, "float16", 100);
        assert_ne!(on("cuda:0"), on("cpu"));
        assert_eq!(on("cpu"), on("cpu"));
    }
}
