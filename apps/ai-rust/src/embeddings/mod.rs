//! Local embeddings: profile resolution, an owned BERT/XLM-R encoder on candle (CUDA
//! with CPU fallback) and the runtime that admits, times and validates requests.

pub mod candle_provider;
pub mod encoder;
pub mod fake;
pub mod profiles;
pub mod runtime;

use std::sync::atomic::AtomicBool;

use crate::schemas::EmbeddingTask;

#[derive(Debug, Clone, thiserror::Error)]
#[error("{message}")]
pub struct EmbeddingRuntimeError {
    pub code: String,
    pub message: String,
}

impl EmbeddingRuntimeError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_owned(), message: message.into() }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderIdentity {
    pub device: String,
    pub dtype: String,
}

pub struct ProviderResult {
    pub vectors: Vec<Vec<f32>>,
    /// Device/dtype that really produced the vectors; `None` means the runtime profile
    /// already describes it.
    pub identity: Option<ProviderIdentity>,
}

#[derive(Debug, Clone)]
pub struct EncodeParams {
    pub task: EmbeddingTask,
    pub batch_size: usize,
    pub max_length: usize,
    pub output_dimension: usize,
    pub normalize: bool,
}

#[derive(Debug)]
pub enum EncodeFailure {
    Cancelled,
    Failed(String),
}

pub trait EmbeddingProvider: Send + Sync {
    /// Effective device/dtype after load (a CUDA load failure may have fallen back).
    fn identity(&self) -> Option<ProviderIdentity>;

    fn encode(
        &self,
        texts: &[String],
        params: &EncodeParams,
        cancel: &AtomicBool,
    ) -> Result<ProviderResult, EncodeFailure>;
}
