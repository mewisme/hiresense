use axum::{Json, extract::State};

use super::AppState;
use crate::schemas::{LocalLimitsResponse, LocalLlmLimits, LocalOcrLimits};

/// Budgets of the local runtimes, owned by this service and consumed by the backend.
pub async fn get_limits(State(services): State<AppState>) -> Json<LocalLimitsResponse> {
    let (max_new_tokens, temperature, timeout_ms) = services.llm.default_limits();
    Json(LocalLimitsResponse {
        llm: LocalLlmLimits { max_new_tokens, temperature, timeout_ms },
        ocr: LocalOcrLimits { timeout_ms: services.ocr.settings().timeout_seconds * 1000.0 },
    })
}
