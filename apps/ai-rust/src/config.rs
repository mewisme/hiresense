//! Environment configuration. Same variables, defaults and bounds as `apps/ai`
//! (`AI_EMBEDDING_*`, `AI_LLM_*`, `AI_OCR_*`, `AI_SERVICE_API_KEY`,
//! `AI_ALLOW_UNAUTHENTICATED`); one invalid value fails startup with all problems listed.

use std::{collections::HashMap, path::PathBuf};

use serde::Serialize;

pub const SERVICE_API_KEY_MIN_BYTES: usize = 32;

/// Environment snapshot with case-insensitive names (pydantic-settings behaviour).
pub struct Env {
    vars: HashMap<String, String>,
}

impl Env {
    pub fn from_process() -> Self {
        Self::from_pairs(std::env::vars())
    }

    pub fn from_pairs<I: IntoIterator<Item = (String, String)>>(pairs: I) -> Self {
        Self { vars: pairs.into_iter().map(|(k, v)| (k.to_uppercase(), v)).collect() }
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        self.vars.get(&name.to_uppercase()).map(String::as_str)
    }
}

struct Reader<'a> {
    env: &'a Env,
    prefix: &'static str,
    problems: &'a mut Vec<String>,
}

impl Reader<'_> {
    fn raw(&self, name: &str) -> Option<&str> {
        self.env.get(&format!("{}{}", self.prefix, name))
    }

    fn fail(&mut self, name: &str, message: &str) {
        self.problems.push(format!("{}{}: {message}", self.prefix, name.to_uppercase()));
    }

    fn string(&mut self, name: &str, default: &str) -> String {
        self.raw(name).map(str::to_owned).unwrap_or_else(|| default.to_owned())
    }

    fn opt_string(&mut self, name: &str) -> Option<String> {
        self.raw(name).map(str::to_owned)
    }

    fn boolean(&mut self, name: &str, default: bool) -> bool {
        match self.raw(name) {
            None => default,
            Some(value) => match parse_bool(value) {
                Some(parsed) => parsed,
                None => {
                    self.fail(name, "must be a boolean");
                    default
                }
            },
        }
    }

    fn opt_bool(&mut self, name: &str) -> Option<bool> {
        let value = self.raw(name)?.to_owned();
        match parse_bool(&value) {
            Some(parsed) => Some(parsed),
            None => {
                self.fail(name, "must be a boolean");
                None
            }
        }
    }

    fn int(&mut self, name: &str, default: i64, min: i64, max: i64) -> i64 {
        match self.opt_int(name, min, max) {
            Some(value) => value,
            None => default,
        }
    }

    fn opt_int(&mut self, name: &str, min: i64, max: i64) -> Option<i64> {
        let value = self.raw(name)?.trim().to_owned();
        if value.is_empty() {
            return None;
        }
        match value.parse::<i64>() {
            Ok(parsed) if (min..=max).contains(&parsed) => Some(parsed),
            Ok(_) => {
                self.fail(name, &format!("must be between {min} and {max}"));
                None
            }
            Err(_) => {
                self.fail(name, "must be an integer");
                None
            }
        }
    }

    fn float(&mut self, name: &str, default: f64, min: f64, max: f64) -> f64 {
        let Some(value) = self.raw(name).map(|v| v.trim().to_owned()) else {
            return default;
        };
        match value.parse::<f64>() {
            Ok(parsed) if parsed.is_finite() && parsed >= min && parsed <= max => parsed,
            Ok(_) => {
                self.fail(name, &format!("must be between {min} and {max}"));
                default
            }
            Err(_) => {
                self.fail(name, "must be a number");
                default
            }
        }
    }

    fn choice(&mut self, name: &str, default: &'static str, allowed: &[&'static str]) -> String {
        match self.raw(name) {
            None => default.to_owned(),
            Some(value) if allowed.contains(&value) => value.to_owned(),
            Some(_) => {
                self.fail(name, &format!("must be one of: {}", allowed.join(", ")));
                default.to_owned()
            }
        }
    }
}

fn parse_bool(value: &str) -> Option<bool> {
    match value.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "t" | "yes" | "y" | "on" => Some(true),
        "0" | "false" | "f" | "no" | "n" | "off" => Some(false),
        _ => None,
    }
}

/// Per-runtime `AI_<RUNTIME>_MODEL_CACHE_DIR`, then the shared `AI_MODEL_CACHE_DIR` (config.yml
/// `ai.modelCacheDir`), then `HF_HOME`, then `.cache/huggingface`; empty values are unset.
fn cache_dir(env: &Env, reader: &mut Reader<'_>) -> PathBuf {
    let non_empty = |value: Option<&str>| value.map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
    let chosen = non_empty(reader.raw("model_cache_dir"))
        .or_else(|| non_empty(env.get("AI_MODEL_CACHE_DIR")))
        .or_else(|| non_empty(env.get("HF_HOME")))
        .unwrap_or_else(|| ".cache/huggingface".to_owned());
    PathBuf::from(chosen)
}

fn path_string(path: &std::path::Path) -> String {
    path.to_string_lossy().into_owned()
}

#[derive(Debug, Clone, Serialize)]
pub struct EmbeddingSettings {
    pub enabled: bool,
    pub eager_load: bool,
    pub provider: String,
    pub model: String,
    pub revision: Option<String>,
    pub device: String,
    pub dtype: String,
    pub batch_size: i64,
    pub max_length: Option<i64>,
    pub output_dimension: Option<i64>,
    pub normalize: bool,
    #[serde(serialize_with = "ser_path")]
    pub model_cache_dir: PathBuf,
    pub trust_remote_code: Option<bool>,
    pub allow_restricted_license: bool,
}

// serde passes the field by its exact type.
#[allow(clippy::ptr_arg)]
fn ser_path<S: serde::Serializer>(path: &PathBuf, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&path_string(path))
}

impl Default for EmbeddingSettings {
    fn default() -> Self {
        Self::read(&Env::from_pairs([]), &mut Vec::new())
    }
}

impl EmbeddingSettings {
    fn read(env: &Env, problems: &mut Vec<String>) -> Self {
        let mut r = Reader { env, prefix: "AI_EMBEDDING_", problems };
        let model_cache_dir = cache_dir(env, &mut r);
        Self {
            enabled: r.boolean("enabled", false),
            eager_load: r.boolean("eager_load", false),
            provider: r.choice("provider", "auto", &["auto", "fake", "candle", "sentence-transformers"]),
            model: r.string("model", "BAAI/bge-m3"),
            revision: r.opt_string("revision"),
            device: r.choice("device", "cuda", &["cuda", "cpu", "auto"]),
            dtype: r.choice("dtype", "auto", &["auto", "float32", "float16", "bfloat16"]),
            batch_size: r.int("batch_size", 8, 1, 256),
            max_length: r.opt_int("max_length", 1, 65_536),
            output_dimension: r.opt_int("output_dimension", 1, 65_536),
            normalize: r.boolean("normalize", true),
            model_cache_dir,
            trust_remote_code: r.opt_bool("trust_remote_code"),
            allow_restricted_license: r.boolean("allow_restricted_license", false),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct LlmSettings {
    pub enabled: bool,
    pub eager_load: bool,
    pub warmup: bool,
    pub provider: String,
    pub model: String,
    pub revision: Option<String>,
    pub device: String,
    pub dtype: String,
    #[serde(serialize_with = "ser_path")]
    pub model_cache_dir: PathBuf,
    pub trust_remote_code: bool,
    pub max_output_tokens: i64,
    pub max_request_timeout_seconds: f64,
    pub default_max_new_tokens: i64,
    pub default_temperature: f64,
    pub default_timeout_seconds: f64,
}

impl Default for LlmSettings {
    fn default() -> Self {
        Self::read(&Env::from_pairs([]), &mut Vec::new())
    }
}

impl LlmSettings {
    fn read(env: &Env, problems: &mut Vec<String>) -> Self {
        let mut r = Reader { env, prefix: "AI_LLM_", problems };
        let model_cache_dir = cache_dir(env, &mut r);
        Self {
            enabled: r.boolean("enabled", false),
            eager_load: r.boolean("eager_load", false),
            warmup: r.boolean("warmup", true),
            provider: r.choice("provider", "auto", &["auto", "fake", "huggingface", "candle"]),
            model: r.string("model", "Qwen/Qwen2.5-1.5B-Instruct"),
            revision: r.opt_string("revision"),
            device: r.choice("device", "cuda", &["cuda", "cpu", "auto"]),
            dtype: r.choice("dtype", "auto", &["auto", "float32", "float16", "bfloat16"]),
            model_cache_dir,
            trust_remote_code: r.boolean("trust_remote_code", false),
            max_output_tokens: r.int("max_output_tokens", 8192, 1, 131_072),
            max_request_timeout_seconds: r.float("max_request_timeout_seconds", 300.0, 1.0, 3600.0),
            default_max_new_tokens: r.int("default_max_new_tokens", 1536, 1, 131_072),
            default_temperature: r.float("default_temperature", 0.1, 0.0, 2.0),
            default_timeout_seconds: r.float("default_timeout_seconds", 25.0, 1.0, 3600.0),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct OcrSettings {
    pub enabled: bool,
    pub eager_load: bool,
    pub mode: String,
    pub vision_model: String,
    pub vision_device: String,
    pub vision_dtype: String,
    pub tesseract_cmd: Option<String>,
    pub timeout_seconds: f64,
    pub max_image_pixels: i64,
    pub max_document_pixels: i64,
    #[serde(serialize_with = "ser_path")]
    pub model_cache_dir: PathBuf,
}

impl Default for OcrSettings {
    fn default() -> Self {
        Self::read(&Env::from_pairs([]), &mut Vec::new())
    }
}

impl OcrSettings {
    fn read(env: &Env, problems: &mut Vec<String>) -> Self {
        let mut r = Reader { env, prefix: "AI_OCR_", problems };
        let model_cache_dir = cache_dir(env, &mut r);
        Self {
            enabled: r.boolean("enabled", false),
            eager_load: r.boolean("eager_load", false),
            mode: r.choice("mode", "auto", &["fake", "vision_vlm", "lightweight", "auto"]),
            vision_model: r.string("vision_model", "PaddlePaddle/PaddleOCR-VL"),
            vision_device: r.string("vision_device", "cuda"),
            vision_dtype: r.string("vision_dtype", "auto"),
            tesseract_cmd: r.opt_string("tesseract_cmd").filter(|v| !v.is_empty()),
            timeout_seconds: r.float("timeout_seconds", 35.0, 1.0, 300.0),
            max_image_pixels: r.int("max_image_pixels", 25_000_000, 1, i64::MAX),
            max_document_pixels: r.int("max_document_pixels", 100_000_000, 1, i64::MAX),
            model_cache_dir,
        }
    }
}

#[derive(Clone)]
pub struct ServiceAuthSettings {
    pub api_key: Option<String>,
    pub allow_unauthenticated: bool,
    pub production: bool,
}

impl std::fmt::Debug for ServiceAuthSettings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ServiceAuthSettings")
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .field("allow_unauthenticated", &self.allow_unauthenticated)
            .finish()
    }
}

impl ServiceAuthSettings {
    fn read(env: &Env, problems: &mut Vec<String>) -> Self {
        let api_key = env.get("AI_SERVICE_API_KEY").map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned);
        let allow_unauthenticated = match env.get("AI_ALLOW_UNAUTHENTICATED") {
            None => false,
            Some(value) => parse_bool(value).unwrap_or_else(|| {
                problems.push("AI_ALLOW_UNAUTHENTICATED: must be a boolean".to_owned());
                false
            }),
        };
        Self { api_key, allow_unauthenticated, production: is_production(env) }
    }

    /// Fails before any model or worker starts when the configuration is unsafe.
    pub fn validate_for_runtime(&self) -> Result<(), String> {
        if self.production && self.api_key.is_none() {
            return Err("AI_SERVICE_API_KEY is required in production".into());
        }
        if self.api_key.is_none() && !self.allow_unauthenticated {
            return Err("AI_SERVICE_API_KEY is required; set AI_ALLOW_UNAUTHENTICATED=true only for local development without service authentication".into());
        }
        if let Some(key) = &self.api_key
            && key.len() < SERVICE_API_KEY_MIN_BYTES
        {
            return Err("AI_SERVICE_API_KEY must be at least 32 UTF-8 bytes".into());
        }
        Ok(())
    }
}

fn is_production(env: &Env) -> bool {
    env.get("NODE_ENV").is_some_and(|v| v.trim().eq_ignore_ascii_case("production"))
}

#[derive(Debug, Clone)]
pub struct AiSettings {
    pub embedding: EmbeddingSettings,
    pub llm: LlmSettings,
    pub ocr: OcrSettings,
    pub service_auth: ServiceAuthSettings,
    pub dev_endpoints_disabled: bool,
    pub production: bool,
    pub log_level: String,
    pub host: String,
    pub port: u16,
}

impl AiSettings {
    pub fn from_environment() -> Result<Self, String> {
        Self::from_env(&Env::from_process())
    }

    pub fn from_env(env: &Env) -> Result<Self, String> {
        let mut problems = Vec::new();
        let embedding = EmbeddingSettings::read(env, &mut problems);
        let llm = LlmSettings::read(env, &mut problems);
        let ocr = OcrSettings::read(env, &mut problems);
        let service_auth = ServiceAuthSettings::read(env, &mut problems);
        let port = match env.get("AI_PORT").or_else(|| env.get("PORT")) {
            None => 8000,
            Some(value) => value.trim().parse::<u16>().unwrap_or_else(|_| {
                problems.push("AI_PORT: must be a port number".to_owned());
                8000
            }),
        };
        if !problems.is_empty() {
            return Err(problems.join("; "));
        }
        let production = is_production(env);
        Ok(Self {
            embedding,
            llm,
            ocr,
            service_auth,
            dev_endpoints_disabled: production
                || env.get("API_DISABLE_DEV_ENDPOINTS").is_some_and(|v| v.trim().eq_ignore_ascii_case("true")),
            production,
            log_level: env.get("AI_LOG_LEVEL").unwrap_or("INFO").to_uppercase(),
            host: env.get("AI_HOST").unwrap_or("127.0.0.1").to_owned(),
            port,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Env {
        Env::from_pairs(pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())))
    }

    #[test]
    fn defaults_match_the_python_service() {
        let settings = AiSettings::from_env(&env(&[])).unwrap();
        assert!(!settings.llm.enabled);
        assert_eq!(settings.embedding.model, "BAAI/bge-m3");
        assert_eq!(settings.embedding.batch_size, 8);
        assert_eq!(settings.llm.max_output_tokens, 8192);
        assert_eq!(settings.ocr.timeout_seconds, 35.0);
        assert_eq!(settings.ocr.max_image_pixels, 25_000_000);
    }

    #[test]
    fn invalid_values_are_all_reported_at_once() {
        let error = AiSettings::from_env(&env(&[
            ("AI_EMBEDDING_BATCH_SIZE", "0"),
            ("AI_LLM_DEVICE", "tpu"),
            ("AI_OCR_TIMEOUT_SECONDS", "x"),
        ]))
        .unwrap_err();
        assert!(error.contains("AI_EMBEDDING_BATCH_SIZE"), "{error}");
        assert!(error.contains("AI_LLM_DEVICE"), "{error}");
        assert!(error.contains("AI_OCR_TIMEOUT_SECONDS"), "{error}");
    }

    #[test]
    fn runtime_auth_validation_fails_closed() {
        let auth =
            |pairs: &[(&str, &str)]| AiSettings::from_env(&env(pairs)).unwrap().service_auth.validate_for_runtime();
        assert!(auth(&[]).is_err());
        assert!(auth(&[("AI_ALLOW_UNAUTHENTICATED", "true")]).is_ok());
        assert!(auth(&[("NODE_ENV", "production"), ("AI_ALLOW_UNAUTHENTICATED", "true")]).is_err());
        assert!(auth(&[("AI_SERVICE_API_KEY", "short")]).is_err());
        assert!(auth(&[("AI_SERVICE_API_KEY", &"k".repeat(32))]).is_ok());
    }

    #[test]
    fn model_cache_dir_resolution_order() {
        let dir = |pairs: &[(&str, &str)]| AiSettings::from_env(&env(pairs)).unwrap().llm.model_cache_dir;
        assert_eq!(dir(&[]), PathBuf::from(".cache/huggingface"));
        assert_eq!(dir(&[("HF_HOME", "/hf")]), PathBuf::from("/hf"));
        assert_eq!(dir(&[("HF_HOME", "/hf"), ("AI_MODEL_CACHE_DIR", "/shared")]), PathBuf::from("/shared"));
        assert_eq!(
            dir(&[("AI_MODEL_CACHE_DIR", "/shared"), ("AI_LLM_MODEL_CACHE_DIR", "/llm")]),
            PathBuf::from("/llm")
        );
        assert_eq!(dir(&[("AI_MODEL_CACHE_DIR", "")]), PathBuf::from(".cache/huggingface"));
    }

    #[test]
    fn environment_names_are_case_insensitive() {
        let settings = AiSettings::from_env(&env(&[("ai_llm_enabled", "yes")])).unwrap();
        assert!(settings.llm.enabled);
    }
}
