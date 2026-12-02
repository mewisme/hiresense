//! Known embedding model profiles and the resolution of settings into the profile whose
//! identity is hashed into every response.

use serde::Serialize;
use serde_json::json;

use crate::{config::EmbeddingSettings, util::canonical_hash};

#[derive(Debug, Clone)]
pub struct EmbeddingModelProfile {
    pub model: String,
    pub revision: Option<String>,
    pub default_dimension: u64,
    pub supported_dimensions: Option<Vec<u64>>,
    pub max_length: u64,
    pub trust_remote_code: bool,
    pub license_name: String,
    pub commercial_use_note: Option<String>,
    pub query_prompt_name: Option<String>,
    pub document_prompt_name: Option<String>,
}

const JINA_MODEL: &str = "jinaai/jina-embeddings-v3";

fn bge_m3() -> EmbeddingModelProfile {
    EmbeddingModelProfile {
        model: "BAAI/bge-m3".into(),
        revision: Some("e1f456861c4ba62db1cf7fc31093d04e66b5040f".into()),
        default_dimension: 1024,
        supported_dimensions: Some(vec![1024]),
        max_length: 8192,
        trust_remote_code: false,
        license_name: "MIT".into(),
        commercial_use_note: None,
        query_prompt_name: None,
        document_prompt_name: None,
    }
}

fn jina_embeddings_v3() -> EmbeddingModelProfile {
    EmbeddingModelProfile {
        model: JINA_MODEL.into(),
        revision: Some("ab036b023d30b4d1138c4c3bfa9f0c445ab455d6".into()),
        default_dimension: 1024,
        supported_dimensions: Some(vec![32, 64, 128, 256, 512, 768, 1024]),
        max_length: 8192,
        trust_remote_code: true,
        license_name: "CC-BY-NC-4.0".into(),
        commercial_use_note: Some(
            "Public model license is non-commercial; production/commercial deployment requires appropriate licensing rights.".into(),
        ),
        query_prompt_name: Some("retrieval.query".into()),
        document_prompt_name: Some("retrieval.passage".into()),
    }
}

fn known_profile(model: &str) -> Option<EmbeddingModelProfile> {
    let lowered = model.to_lowercase();
    [bge_m3(), jina_embeddings_v3()].into_iter().find(|p| p.model.to_lowercase() == lowered)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ResolvedEmbeddingProfile {
    pub provider: String,
    pub model: String,
    pub revision: String,
    pub device: String,
    pub dtype: String,
    pub batch_size: u64,
    pub max_length: u64,
    pub output_dimension: u64,
    pub normalize: bool,
    pub model_cache_dir: String,
    pub trust_remote_code: bool,
    pub license_name: String,
    pub commercial_use_note: Option<String>,
    pub query_prompt_name: Option<String>,
    pub document_prompt_name: Option<String>,
}

impl ResolvedEmbeddingProfile {
    /// SHA-256 of the canonical profile: identical to the Python service's hash input
    /// shape (sorted keys, compact separators, ASCII escapes).
    pub fn config_hash(&self) -> String {
        canonical_hash(&json!(self), true)
    }
}

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct EmbeddingProfileError(pub String);

fn err<T>(message: impl Into<String>) -> Result<T, EmbeddingProfileError> {
    Err(EmbeddingProfileError(message.into()))
}

pub fn resolve_embedding_profile(
    settings: &EmbeddingSettings,
) -> Result<ResolvedEmbeddingProfile, EmbeddingProfileError> {
    let known = match known_profile(&settings.model) {
        Some(known) => known,
        None => {
            let Some(revision) = settings.revision.as_deref().filter(|r| !r.is_empty()) else {
                return err("Custom embedding models require an explicit pinned revision");
            };
            let Some(dimension) = settings.output_dimension else {
                return err("Custom embedding models require an explicit output dimension");
            };
            let Some(max_length) = settings.max_length else {
                return err("Custom embedding models require an explicit maximum input length");
            };
            EmbeddingModelProfile {
                model: settings.model.clone(),
                revision: Some(revision.to_owned()),
                default_dimension: dimension as u64,
                supported_dimensions: None,
                max_length: max_length as u64,
                trust_remote_code: false,
                license_name: "UNKNOWN".into(),
                commercial_use_note: Some("Custom model licensing must be reviewed before production use.".into()),
                query_prompt_name: None,
                document_prompt_name: None,
            }
        }
    };

    let revision =
        settings.revision.as_deref().filter(|r| !r.is_empty()).or(known.revision.as_deref()).map(str::to_owned);
    let Some(revision) = revision else {
        return err(format!("Embedding model {} requires an explicit pinned revision", known.model));
    };

    let dimension = settings.output_dimension.map_or(known.default_dimension, |d| d as u64);
    if let Some(supported) = &known.supported_dimensions
        && !supported.contains(&dimension)
    {
        let list = supported.iter().map(u64::to_string).collect::<Vec<_>>().join(", ");
        return err(format!(
            "Embedding dimension {dimension} is not supported by {}; supported dimensions: {list}",
            known.model
        ));
    }

    let max_length = settings.max_length.map_or(known.max_length, |m| m as u64);
    if max_length > known.max_length {
        return err(format!(
            "Embedding max length {max_length} exceeds {} profile limit of {}",
            known.model, known.max_length
        ));
    }

    // Remote code runs only for profiles that require it, and the operator can still
    // switch it off; a setting alone never enables it for other models.
    let trust_remote_code = known.trust_remote_code && settings.trust_remote_code != Some(false);
    if known.model == JINA_MODEL {
        if !trust_remote_code {
            return err("jinaai/jina-embeddings-v3 currently requires trust_remote_code=true");
        }
        if !settings.allow_restricted_license {
            return err("jinaai/jina-embeddings-v3 requires explicit restricted-license acknowledgement");
        }
    }

    let provider = match settings.provider.as_str() {
        "auto" | "sentence-transformers" | "candle" => "candle".to_owned(),
        other => other.to_owned(),
    };
    Ok(ResolvedEmbeddingProfile {
        provider,
        model: known.model.clone(),
        revision,
        device: settings.device.clone(),
        dtype: settings.dtype.clone(),
        batch_size: settings.batch_size as u64,
        max_length,
        output_dimension: dimension,
        normalize: settings.normalize,
        model_cache_dir: settings.model_cache_dir.to_string_lossy().into_owned(),
        trust_remote_code,
        license_name: known.license_name.clone(),
        commercial_use_note: known.commercial_use_note.clone(),
        query_prompt_name: known.query_prompt_name.clone(),
        document_prompt_name: known.document_prompt_name.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> EmbeddingSettings {
        EmbeddingSettings::default()
    }

    #[test]
    fn bge_m3_resolves_with_the_pinned_revision() {
        let profile = resolve_embedding_profile(&settings()).unwrap();
        assert_eq!(profile.model, "BAAI/bge-m3");
        assert_eq!(profile.revision, "e1f456861c4ba62db1cf7fc31093d04e66b5040f");
        assert_eq!((profile.output_dimension, profile.max_length), (1024, 8192));
        assert_eq!(profile.provider, "candle");
        assert_eq!(profile.config_hash().len(), 64);
    }

    #[test]
    fn model_names_match_case_insensitively() {
        let mut s = settings();
        s.model = "baai/BGE-M3".into();
        assert_eq!(resolve_embedding_profile(&s).unwrap().model, "BAAI/bge-m3");
    }

    #[test]
    fn custom_models_need_revision_dimension_and_length() {
        let mut s = settings();
        s.model = "acme/embed".into();
        assert!(resolve_embedding_profile(&s).unwrap_err().0.contains("pinned revision"));
        s.revision = Some("abc".into());
        assert!(resolve_embedding_profile(&s).unwrap_err().0.contains("output dimension"));
        s.output_dimension = Some(384);
        assert!(resolve_embedding_profile(&s).unwrap_err().0.contains("maximum input length"));
        s.max_length = Some(512);
        let profile = resolve_embedding_profile(&s).unwrap();
        assert_eq!(
            (profile.output_dimension, profile.max_length, profile.license_name.as_str()),
            (384, 512, "UNKNOWN")
        );
    }

    #[test]
    fn unsupported_dimension_and_oversized_length_are_rejected() {
        let mut s = settings();
        s.output_dimension = Some(512);
        assert!(resolve_embedding_profile(&s).unwrap_err().0.contains("supported dimensions: 1024"));
        let mut s = settings();
        s.max_length = Some(9000);
        assert!(resolve_embedding_profile(&s).unwrap_err().0.contains("exceeds"));
    }

    #[test]
    fn jina_requires_license_acknowledgement() {
        let mut s = settings();
        s.model = "jinaai/jina-embeddings-v3".into();
        assert!(resolve_embedding_profile(&s).unwrap_err().0.contains("restricted-license"));
        s.allow_restricted_license = true;
        assert!(resolve_embedding_profile(&s).is_ok());
        s.trust_remote_code = Some(false);
        assert!(resolve_embedding_profile(&s).unwrap_err().0.contains("trust_remote_code"));
    }

    #[test]
    fn config_hash_changes_with_the_effective_device() {
        let mut a = resolve_embedding_profile(&settings()).unwrap();
        let before = a.config_hash();
        a.device = "cpu".into();
        assert_ne!(before, a.config_hash());
    }
}
