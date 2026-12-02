use std::sync::{Arc, atomic::AtomicBool};

use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use serde::Deserialize;

use super::{AppState, health::parse_bool_query};
use crate::{
    error::{ApiError, ApiResult, HTTP_422},
    llm::runtime::LlmRuntimeError,
    schemas::{
        ApiJson, LocalGenerationRequest, LocalGenerationResponse, LocalModelProfileResponse, LocalTokenCountRequest,
        LocalTokenCountResponse,
    },
    support::CancelOnDrop,
};

const REQUEST_ERROR_CODES: [&str; 5] = [
    "LLM_REQUEST_INVALID",
    "LLM_REQUEST_LIMIT_EXCEEDED",
    "LLM_CONTEXT_TOO_LARGE",
    "LLM_SCHEMA_INVALID",
    "LLM_CONFIG_INVALID",
];

fn http_error(error: LlmRuntimeError) -> ApiError {
    let status =
        if REQUEST_ERROR_CODES.contains(&error.code.as_str()) { HTTP_422 } else { StatusCode::SERVICE_UNAVAILABLE };
    ApiError::coded(status, &error.code, error.message)
}

#[derive(Deserialize)]
pub struct ProfileQuery {
    initialize: Option<String>,
}

pub async fn profile(
    State(services): State<AppState>,
    Query(query): Query<ProfileQuery>,
) -> ApiResult<Json<LocalModelProfileResponse>> {
    if parse_bool_query("initialize", query.initialize.as_deref())? {
        services.llm.initialize(None).await.map_err(http_error)?;
    }
    Ok(Json(services.llm.describe_profile()))
}

pub async fn count_tokens(
    State(services): State<AppState>,
    ApiJson(payload): ApiJson<LocalTokenCountRequest>,
) -> ApiResult<Json<LocalTokenCountResponse>> {
    let (tokens, identity) =
        services.llm.count_tokens(payload.messages, payload.assistant_prefix).await.map_err(http_error)?;
    Ok(Json(LocalTokenCountResponse { tokens, identity }))
}

pub async fn generate(
    State(services): State<AppState>,
    ApiJson(payload): ApiJson<LocalGenerationRequest>,
) -> ApiResult<Json<LocalGenerationResponse>> {
    // Cancelling only the awaiting handler would free the GPU slot while the model
    // thread still runs, so a closed connection (this future being dropped) asks the
    // blocking work itself to stop.
    let cancel = Arc::new(AtomicBool::new(false));
    let mut watcher = CancelOnDrop::new(cancel.clone());
    let outcome = services.llm.generate(payload, cancel).await;
    watcher.disarm();
    let generation = outcome.map_err(http_error)?;
    Ok(Json(LocalGenerationResponse {
        text: generation.result.text,
        tokens_generated: Some(generation.result.tokens_generated),
        finish_reason: generation.result.finish_reason,
        identity: generation.identity,
    }))
}
