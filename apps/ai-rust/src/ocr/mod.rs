//! OCR over the images of a scanned PDF. The primary provider is a vision-language
//! model; Tesseract is the fallback (and the only provider in `lightweight` mode).

pub mod fake;
pub mod runtime;
pub mod tesseract;
pub mod vlm;

use crate::llm::GenerationStop;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OcrPageText {
    pub page: u32,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OcrResult {
    pub text: String,
    pub provider: String,
    pub warnings: Vec<String>,
    pub pages: Vec<OcrPageText>,
}

#[derive(Debug, Clone, thiserror::Error)]
#[error("{code}: {message}")]
pub struct OcrRuntimeError {
    pub code: String,
    pub message: String,
}

impl OcrRuntimeError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_owned(), message: message.into() }
    }
}

#[derive(Debug)]
pub enum OcrFailure {
    /// Cancelled or past the deadline: never a provider failure, no fallback runs.
    Interrupted,
    /// `kind` plays the role of the exception type name in the failure warning.
    Failed { kind: &'static str },
}

pub trait OcrProvider: Send + Sync {
    /// `images` are lossless PNG documents, one per image; the result has exactly one
    /// page entry per image (1-based, blank images included).
    fn extract_text(&self, images: &[Vec<u8>], stop: &GenerationStop) -> Result<OcrResult, OcrFailure>;
}
