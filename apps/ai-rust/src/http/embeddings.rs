use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use serde::Deserialize;

use super::{AppState, health::parse_bool_query};
use crate::{
    embeddings::{EmbeddingRuntimeError, profiles::ResolvedEmbeddingProfile},
    error::{ApiError, ApiResult, HTTP_422},
    schemas::{ApiJson, EmbeddingItem, EmbeddingProfileIdentity, EmbeddingRequest, EmbeddingResponse},
};

fn status_for(code: &str) -> StatusCode {
    match code {
        "EMBEDDING_CONFIG_INVALID" | "EMBEDDING_INVALID_OUTPUT" => HTTP_422,
        _ => StatusCode::SERVICE_UNAVAILABLE,
    }
}

fn identity(profile: &ResolvedEmbeddingProfile, config_hash: String) -> EmbeddingProfileIdentity {
    EmbeddingProfileIdentity {
        provider: profile.provider.clone(),
        model: profile.model.clone(),
        revision: profile.revision.clone(),
        device: profile.device.clone(),
        dtype: profile.dtype.clone(),
        output_dimension: profile.output_dimension,
        max_length: profile.max_length,
        normalized: profile.normalize,
        config_hash,
    }
}

#[derive(Deserialize)]
pub struct ProfileQuery {
    initialize: Option<String>,
}

pub async fn profile(
    State(services): State<AppState>,
    Query(query): Query<ProfileQuery>,
) -> ApiResult<Json<EmbeddingProfileIdentity>> {
    let failed = |error: EmbeddingRuntimeError| {
        let message = if error.code == "EMBEDDING_MODEL_LOAD_FAILED" {
            "Embedding model failed to load".to_owned()
        } else {
            error.message
        };
        ApiError::coded(status_for(&error.code), &error.code, message)
    };
    if parse_bool_query("initialize", query.initialize.as_deref())? {
        services.embeddings.initialize(None).await.map_err(failed)?;
    }
    let (profile, hash) = services.embeddings.describe_profile().map_err(failed)?;
    Ok(Json(identity(&profile, hash)))
}

pub async fn create(
    State(services): State<AppState>,
    ApiJson(payload): ApiJson<EmbeddingRequest>,
) -> ApiResult<Json<EmbeddingResponse>> {
    // Dropping this future (client gone) drops the waiter; a request still queued leaves
    // the queue, one whose encode already started keeps its slot until it ends.
    let result = services
        .embeddings
        .embed(payload.texts, payload.task)
        .await
        .map_err(|error| ApiError::coded(status_for(&error.code), &error.code, error.message))?;
    let embeddings = result
        .input_hashes
        .into_iter()
        .zip(result.vectors)
        .map(|(input_hash, vector)| EmbeddingItem { input_hash, vector })
        .collect();
    Ok(Json(EmbeddingResponse {
        profile: identity(&result.profile, result.config_hash),
        task: payload.task,
        embeddings,
    }))
}
