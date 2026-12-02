use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{AppState, auth};
use crate::{
    error::{ApiError, ApiResult, FieldProblem, HTTP_422},
    metrics,
};

pub const READY_CAPABILITIES: [&str; 4] = ["pdf", "llm", "ocr", "embeddings"];

pub async fn health() -> Json<Value> {
    Json(json!({"status": "ok"}))
}

#[derive(Deserialize)]
pub struct ReadyQuery {
    capabilities: Option<String>,
}

/// Why a capability the caller asked for cannot serve, or `None` when it can.
async fn capability_error(services: &AppState, capability: &str) -> Option<(String, String)> {
    let (enabled, disabled_code, label, readiness) = match capability {
        // No model to load: ready unless the worker is closing, being recycled or failed
        // (a failed one gets a chance to start a fresh worker here).
        "pdf" => return services.pdf.check_ready().await,
        "llm" => (services.llm.settings().enabled, "LLM_DISABLED", "Local LLM", services.llm.readiness_error()),
        "ocr" => (services.ocr.settings().enabled, "OCR_DISABLED", "Local OCR", services.ocr.readiness_error()),
        _ => (
            services.embeddings.settings().enabled,
            "EMBEDDINGS_DISABLED",
            "Local embeddings",
            services.embeddings.readiness_error(),
        ),
    };
    if !enabled {
        return Some((disabled_code.to_owned(), format!("{label} is disabled")));
    }
    readiness
}

/// Without `capabilities`: every enabled local runtime. With it: only the listed ones
/// (`pdf,llm,ocr,embeddings`), so a remote-only deployment is not blocked by a dormant
/// local model.
pub async fn ready(
    State(services): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ReadyQuery>,
) -> ApiResult<Json<Value>> {
    auth::authorize(&services.settings.service_auth, &headers)?;
    let error = match query.capabilities {
        None => match services
            .embeddings
            .readiness_error()
            .or_else(|| services.llm.readiness_error())
            .or_else(|| services.ocr.readiness_error())
        {
            Some(error) => Some(error),
            None => services.pdf.check_ready().await,
        },
        Some(raw) => {
            let requested: Vec<&str> = raw.split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
            if requested.iter().any(|item| !READY_CAPABILITIES.contains(item)) {
                return Err(ApiError {
                    status: HTTP_422,
                    detail: json!({
                        "code": "READY_CAPABILITY_INVALID",
                        "message": format!("Capabilities must be among: {}", READY_CAPABILITIES.join(", ")),
                    }),
                    bearer_challenge: false,
                });
            }
            let mut error = None;
            for item in requested {
                error = capability_error(&services, item).await;
                if error.is_some() {
                    break;
                }
            }
            error
        }
    };
    match error {
        Some((code, message)) => Err(ApiError::coded(StatusCode::SERVICE_UNAVAILABLE, &code, message)),
        None => Ok(Json(json!({"status": "ready"}))),
    }
}

pub async fn metrics(State(services): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    auth::authorize(&services.settings.service_auth, &headers)?;
    Ok(([(header::CONTENT_TYPE, metrics::CONTENT_TYPE)], services.metrics.render()).into_response())
}

/// FastAPI-compatible boolean query parsing (`true/false/1/0/yes/no/on/off`).
pub fn parse_bool_query(name: &str, value: Option<&str>) -> Result<bool, ApiError> {
    match value.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        None => Ok(false),
        Some("1" | "true" | "t" | "yes" | "y" | "on") => Ok(true),
        Some("0" | "false" | "f" | "no" | "n" | "off") => Ok(false),
        Some(_) => Err(ApiError::validation(vec![FieldProblem::query(
            name,
            "bool_parsing",
            "Input should be a valid boolean, unable to interpret input",
        )])),
    }
}
