//! Wire contract of the `/v2` API (see `packages/types/src/ai-inference.ts`): camelCase
//! JSON, snake_case accepted on input (`populate_by_name`), unknown request fields
//! rejected on the inference routes.

use axum::{
    body::Bytes,
    extract::{FromRequest, Request},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

use crate::error::{ApiError, FieldProblem};

pub const MAX_MESSAGES: usize = 128;
pub const MAX_MESSAGE_CHARS: usize = 4_000_000;
pub const MAX_EMBEDDING_TEXTS: usize = 128;
pub const MAX_EMBEDDING_TEXT_CHARS: usize = 100_000;

pub trait Validate {
    fn problems(&self) -> Vec<FieldProblem>;
}

/// JSON body extractor answering FastAPI-shaped 422 problems. The admission layer
/// already buffered (and capped) the body.
pub struct ApiJson<T>(pub T);

impl<S, T> FromRequest<S> for ApiJson<T>
where
    S: Send + Sync,
    T: DeserializeOwned + Validate,
{
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        let bytes = Bytes::from_request(req, state).await.map_err(|_| {
            ApiError::validation(vec![FieldProblem {
                kind: "missing",
                loc: vec![json!("body")],
                msg: "Field required".into(),
            }])
        })?;
        let value: T = serde_json::from_slice(&bytes).map_err(|error| {
            let kind = if error.is_syntax() || error.is_eof() { "json_invalid" } else { "value_error" };
            ApiError::validation(vec![FieldProblem { kind, loc: vec![json!("body")], msg: error.to_string() }])
        })?;
        let problems = value.problems();
        if problems.is_empty() { Ok(Self(value)) } else { Err(ApiError::validation(problems)) }
    }
}

fn char_len(text: &str) -> usize {
    text.chars().count()
}

// ---- inference ---------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    System,
    User,
    Assistant,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::System => "system",
            Role::User => "user",
            Role::Assistant => "assistant",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InferenceMessage {
    pub role: Role,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LocalGenerationRequest {
    pub messages: Vec<InferenceMessage>,
    #[serde(default, alias = "assistant_prefix")]
    pub assistant_prefix: Option<String>,
    #[serde(default, alias = "json_schema")]
    pub json_schema: Option<Value>,
    #[serde(alias = "max_new_tokens")]
    pub max_new_tokens: u64,
    pub temperature: f64,
    #[serde(alias = "timeout_ms")]
    pub timeout_ms: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LocalTokenCountRequest {
    pub messages: Vec<InferenceMessage>,
    #[serde(default, alias = "assistant_prefix")]
    pub assistant_prefix: Option<String>,
}

fn message_problems(messages: &[InferenceMessage]) -> Vec<FieldProblem> {
    let mut problems = Vec::new();
    if messages.is_empty() || messages.len() > MAX_MESSAGES {
        problems.push(FieldProblem::body(
            "messages",
            "too_short",
            format!("List should have between 1 and {MAX_MESSAGES} items"),
        ));
    }
    if messages.iter().any(|m| char_len(&m.content) > MAX_MESSAGE_CHARS) {
        problems.push(FieldProblem::body(
            "messages",
            "string_too_long",
            format!("String should have at most {MAX_MESSAGE_CHARS} characters"),
        ));
    }
    problems
}

fn prefix_problem(prefix: &Option<String>) -> Option<FieldProblem> {
    prefix.as_ref().filter(|p| char_len(p) > MAX_MESSAGE_CHARS).map(|_| {
        FieldProblem::body(
            "assistantPrefix",
            "string_too_long",
            format!("String should have at most {MAX_MESSAGE_CHARS} characters"),
        )
    })
}

impl Validate for LocalGenerationRequest {
    fn problems(&self) -> Vec<FieldProblem> {
        let mut problems = message_problems(&self.messages);
        problems.extend(prefix_problem(&self.assistant_prefix));
        if self.max_new_tokens < 1 {
            problems.push(FieldProblem::body(
                "maxNewTokens",
                "greater_than_equal",
                "Input should be greater than or equal to 1",
            ));
        }
        if !(0.0..=2.0).contains(&self.temperature) {
            problems.push(FieldProblem::body("temperature", "less_than_equal", "Input should be between 0 and 2"));
        }
        if !self.timeout_ms.is_finite() || self.timeout_ms < 1.0 {
            problems.push(FieldProblem::body(
                "timeoutMs",
                "greater_than_equal",
                "Input should be greater than or equal to 1",
            ));
        }
        problems
    }
}

impl Validate for LocalTokenCountRequest {
    fn problems(&self) -> Vec<FieldProblem> {
        let mut problems = message_problems(&self.messages);
        problems.extend(prefix_problem(&self.assistant_prefix));
        problems
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LocalDecoderIdentity {
    pub algorithm: String,
    pub dependency: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelIdentity {
    pub provider: String,
    pub model: String,
    pub revision: String,
    pub device: String,
    pub dtype: String,
    pub config_hash: String,
    pub max_context_length: u64,
    pub decoder: LocalDecoderIdentity,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FinishReason {
    Stop,
    Length,
    Timeout,
    Cancelled,
    Unknown,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalGenerationResponse {
    pub text: String,
    pub tokens_generated: Option<u64>,
    pub finish_reason: FinishReason,
    pub identity: LocalModelIdentity,
}

#[derive(Debug, Serialize)]
pub struct LocalTokenCountResponse {
    pub tokens: u64,
    pub identity: LocalModelIdentity,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum LocalModelState {
    Disabled,
    Uninitialized,
    Loading,
    Ready,
    Failed,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelProfileResponse {
    pub state: LocalModelState,
    pub configured_fingerprint: String,
    pub profile: Option<LocalModelIdentity>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLlmLimits {
    pub max_new_tokens: u64,
    pub temperature: f64,
    pub timeout_ms: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalOcrLimits {
    pub timeout_ms: f64,
}

#[derive(Debug, Serialize)]
pub struct LocalLimitsResponse {
    pub llm: LocalLlmLimits,
    pub ocr: LocalOcrLimits,
}

// ---- embeddings -------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum EmbeddingTask {
    #[default]
    Generic,
    RetrievalQuery,
    RetrievalDocument,
}

impl EmbeddingTask {
    pub fn as_str(self) -> &'static str {
        match self {
            EmbeddingTask::Generic => "generic",
            EmbeddingTask::RetrievalQuery => "retrieval_query",
            EmbeddingTask::RetrievalDocument => "retrieval_document",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct EmbeddingRequest {
    pub texts: Vec<String>,
    #[serde(default)]
    pub task: EmbeddingTask,
}

impl Validate for EmbeddingRequest {
    fn problems(&self) -> Vec<FieldProblem> {
        let mut problems = Vec::new();
        if self.texts.is_empty() || self.texts.len() > MAX_EMBEDDING_TEXTS {
            problems.push(FieldProblem::body(
                "texts",
                "too_short",
                format!("List should have between 1 and {MAX_EMBEDDING_TEXTS} items"),
            ));
        }
        if self.texts.iter().any(|t| t.is_empty() || char_len(t) > MAX_EMBEDDING_TEXT_CHARS) {
            problems.push(FieldProblem::body(
                "texts",
                "string_too_short",
                format!("Each text must have between 1 and {MAX_EMBEDDING_TEXT_CHARS} characters"),
            ));
        }
        problems
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingProfileIdentity {
    pub provider: String,
    pub model: String,
    pub revision: String,
    pub device: String,
    pub dtype: String,
    pub output_dimension: u64,
    pub max_length: u64,
    pub normalized: bool,
    pub config_hash: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingItem {
    pub input_hash: String,
    pub vector: Vec<f32>,
}

#[derive(Debug, Serialize)]
pub struct EmbeddingResponse {
    pub profile: EmbeddingProfileIdentity,
    pub task: EmbeddingTask,
    pub embeddings: Vec<EmbeddingItem>,
}

// ---- PDF / OCR tools ---------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageSelection {
    All,
    Largest,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PdfNativePage {
    pub page: u32,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PdfNativeTextResponse {
    pub page_count: u32,
    pub warnings: Vec<String>,
    pub pages: Vec<PdfNativePage>,
    pub links: Vec<String>,
    pub has_images: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PdfImageEntry {
    pub page: u32,
    pub image_index: u32,
    pub width: u32,
    pub height: u32,
    pub largest: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PdfImageManifest {
    pub images: Vec<PdfImageEntry>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PdfOcrPage {
    pub page: u32,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PdfOcrResponse {
    pub text: String,
    pub provider: String,
    pub warnings: Vec<String>,
    pub pages: Vec<PdfOcrPage>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generation_request_accepts_camel_and_snake_names_and_rejects_extras() {
        let camel: LocalGenerationRequest = serde_json::from_value(json!({
            "messages": [{"role": "user", "content": "hi"}],
            "assistantPrefix": "{", "maxNewTokens": 5, "temperature": 0.0, "timeoutMs": 1000
        }))
        .unwrap();
        assert_eq!(camel.assistant_prefix.as_deref(), Some("{"));
        let snake: LocalGenerationRequest = serde_json::from_value(json!({
            "messages": [{"role": "user", "content": "hi"}],
            "max_new_tokens": 5, "temperature": 0.0, "timeout_ms": 1000
        }))
        .unwrap();
        assert_eq!(snake.max_new_tokens, 5);
        assert!(
            serde_json::from_value::<LocalGenerationRequest>(json!({
                "messages": [{"role": "user", "content": "hi"}],
                "maxNewTokens": 5, "temperature": 0.0, "timeoutMs": 1000, "stream": true
            }))
            .is_err()
        );
    }

    #[test]
    fn generation_request_bounds_are_reported_with_field_names() {
        let request: LocalGenerationRequest = serde_json::from_value(json!({
            "messages": [], "maxNewTokens": 0, "temperature": 3.0, "timeoutMs": 0.5
        }))
        .unwrap();
        let fields: Vec<String> =
            request.problems().into_iter().map(|p| p.loc[1].as_str().unwrap().to_owned()).collect();
        assert_eq!(fields, ["messages", "maxNewTokens", "temperature", "timeoutMs"]);
    }

    #[test]
    fn embedding_request_limits() {
        let ok: EmbeddingRequest = serde_json::from_value(json!({"texts": ["a"]})).unwrap();
        assert!(ok.problems().is_empty());
        assert_eq!(ok.task, EmbeddingTask::Generic);
        let empty_text: EmbeddingRequest = serde_json::from_value(json!({"texts": [""]})).unwrap();
        assert!(!empty_text.problems().is_empty());
        let too_many = EmbeddingRequest { texts: vec!["x".into(); 129], task: EmbeddingTask::Generic };
        assert!(!too_many.problems().is_empty());
        assert!(serde_json::from_value::<EmbeddingRequest>(json!({"texts": ["a"], "task": "bad"})).is_err());
    }

    #[test]
    fn responses_serialize_camel_case_with_null_tokens() {
        let value = serde_json::to_value(LocalModelProfileResponse {
            state: LocalModelState::Uninitialized,
            configured_fingerprint: "f".into(),
            profile: None,
        })
        .unwrap();
        assert_eq!(value, json!({"state": "UNINITIALIZED", "configuredFingerprint": "f", "profile": null}));
    }
}
