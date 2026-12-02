//! Local text generation: profile resolution, a candle Qwen runtime with grammar-
//! constrained JSON decoding (llguidance) and the runtime that admits, times and
//! reports requests. It knows nothing about recruitment prompts or schemas.

pub mod candle_provider;
pub mod fake;
pub mod json_schema;
pub mod profiles;
pub mod qwen2;
pub mod runtime;
pub mod sampling;
pub mod template;

use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Instant,
};

use serde_json::Value;

use crate::schemas::{FinishReason, InferenceMessage, LocalModelIdentity};

/// Cooperative stop shared by every blocking model call: client cancel or deadline.
pub struct GenerationStop {
    cancel: Arc<AtomicBool>,
    deadline: Instant,
}

impl GenerationStop {
    pub fn new(cancel: Arc<AtomicBool>, deadline: Instant) -> Self {
        Self { cancel, deadline }
    }

    pub fn check(&self) -> Option<FinishReason> {
        if self.cancel.load(Ordering::Relaxed) {
            Some(FinishReason::Cancelled)
        } else if Instant::now() >= self.deadline {
            Some(FinishReason::Timeout)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone)]
pub struct GenParams {
    pub max_new_tokens: usize,
    pub temperature: f32,
    pub json_schema: Option<Value>,
}

#[derive(Debug, Clone)]
pub struct GenerationResult {
    pub text: String,
    pub tokens_generated: u64,
    pub finish_reason: FinishReason,
}

/// Provider failures never carry input text.
#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    #[error("{0}")]
    Profile(String),
    #[error("provider failed")]
    Failed,
}

pub trait LlmProvider: Send + Sync {
    fn describe_identity(&self) -> LocalModelIdentity;

    /// The exact prompt `generate` consumes; token counting uses the same string.
    fn render_prompt(
        &self,
        messages: &[InferenceMessage],
        assistant_prefix: Option<&str>,
    ) -> Result<String, ProviderError>;

    fn count_tokens(&self, prompt: &str) -> Result<u64, ProviderError>;

    fn generate(
        &self,
        prompt: &str,
        params: &GenParams,
        stop: &GenerationStop,
    ) -> Result<GenerationResult, ProviderError>;
}
