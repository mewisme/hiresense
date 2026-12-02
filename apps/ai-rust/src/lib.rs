//! HireSense local AI service: the Rust rewrite of `apps/ai`. Same `/v2` contract,
//! local models on candle, PDF through PDFium in an isolated worker process.

pub mod config;
pub mod device;
pub mod embeddings;
pub mod error;
pub mod http;
pub mod hub;
pub mod llm;
pub mod logging;
pub mod metrics;
pub mod ocr;
pub mod pdf;
pub mod schemas;
pub mod services;
pub mod support;
pub mod util;
