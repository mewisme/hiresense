//! HTTP surface: the `/v2` API (inference, PDF/OCR tools, limits, embeddings), `/health`,
//! `/ready` and `/metrics`. Admission (authentication and body caps) runs before any
//! body is parsed; every response carries `x-request-id`.

pub mod auth;
pub mod embeddings;
pub mod health;
pub mod inference;
pub mod limits;
pub mod tools;

use std::{sync::Arc, time::Instant};

use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderName, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use regex::Regex;
use serde_json::json;

use crate::{
    error::ApiError,
    logging::{self, Level},
    pdf::MAX_PDF_UPLOAD_BYTES,
    services::AiServices,
};

pub type AppState = Arc<AiServices>;

pub const PDF_REQUEST_LIMIT_BYTES: usize = MAX_PDF_UPLOAD_BYTES + 64 * 1024; // multipart framing
pub const JSON_REQUEST_LIMIT_BYTES: usize = 8 * 1024 * 1024;

pub fn router(services: AppState) -> Router {
    let v2 = Router::new()
        .route("/inference/profile", get(inference::profile))
        .route("/inference/token-count", post(inference::count_tokens))
        .route("/inference/generate", post(inference::generate))
        .route("/tools/pdf/extract-native", post(tools::extract_native))
        .route("/tools/pdf/image-manifest", post(tools::image_manifest))
        .route("/tools/pdf/image", post(tools::pdf_image))
        .route("/tools/ocr/pdf", post(tools::ocr_pdf))
        .route("/limits", get(limits::get_limits))
        .route("/embeddings/profile", get(embeddings::profile))
        .route("/embeddings", post(embeddings::create));
    Router::new()
        .nest("/v2", v2)
        .route("/health", get(health::health))
        .route("/ready", get(health::ready))
        .route("/metrics", get(health::metrics))
        // Admission caps the body itself; the extractors' own default cap would be wrong.
        .layer(DefaultBodyLimit::disable())
        // Added before the request-id layer so it runs inside it: its 401/413 answers
        // still carry the request id and are logged.
        .layer(middleware::from_fn_with_state(services.clone(), admission))
        .layer(middleware::from_fn(request_id))
        .with_state(services)
}

fn is_v2(path: &str) -> bool {
    path == "/v2" || path.starts_with("/v2/")
}

fn too_large(multipart: bool) -> ApiError {
    if multipart {
        ApiError::coded(StatusCode::PAYLOAD_TOO_LARGE, "PDF_TOO_LARGE", "Uploaded PDF exceeds 15 MB")
    } else {
        ApiError::coded(StatusCode::PAYLOAD_TOO_LARGE, "REQUEST_TOO_LARGE", "Request body exceeds the 8 MB limit")
    }
}

/// Authentication and body-size caps for `/v2`, decided before any body is parsed: the
/// credential is checked before the body is read, a declared `Content-Length` over the
/// cap is refused without reading, and the real bytes are counted on the way in (so
/// chunked bodies without a length are capped too).
async fn admission(State(services): State<AppState>, request: Request, next: Next) -> Response {
    if !is_v2(request.uri().path()) {
        return next.run(request).await;
    }
    if let Err(error) = auth::authorize(&services.settings.service_auth, request.headers()) {
        return error.into_response();
    }
    let multipart = request
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().starts_with("multipart/form-data"));
    let limit = if multipart { PDF_REQUEST_LIMIT_BYTES } else { JSON_REQUEST_LIMIT_BYTES };
    let declared = request
        .headers()
        .get(axum::http::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok());
    if declared.is_some_and(|length| length > limit) {
        return too_large(multipart).into_response();
    }
    let (parts, body) = request.into_parts();
    match to_bytes(body, limit).await {
        Ok(bytes) => next.run(Request::from_parts(parts, Body::from(bytes))).await,
        Err(_) => too_large(multipart).into_response(),
    }
}

fn resolve_request_id(request: &Request) -> String {
    static PATTERN: std::sync::LazyLock<Regex> =
        std::sync::LazyLock::new(|| Regex::new(r"^[A-Za-z0-9._:-]{1,128}$").expect("static pattern"));
    request
        .headers()
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .filter(|v| PATTERN.is_match(v))
        .map_or_else(|| uuid::Uuid::new_v4().to_string(), str::to_owned)
}

async fn request_id(request: Request, next: Next) -> Response {
    let id = resolve_request_id(&request);
    let method = request.method().to_string();
    let path = request.uri().path().to_owned();
    let started = Instant::now();
    let mut response = next.run(request).await;
    if let Ok(value) = HeaderValue::from_str(&id) {
        response.headers_mut().insert(HeaderName::from_static("x-request-id"), value);
    }
    let status = response.status().as_u16();
    let level = if status >= 500 { Level::Error } else { Level::Info };
    logging::log(
        level,
        "hiresense.ai.http",
        "http_request",
        json!({
            "event": "http_request",
            "requestId": id,
            "method": method,
            "path": path,
            "statusCode": status,
            "durationMs": (started.elapsed().as_secs_f64() * 100_000.0).round() / 100.0,
        }),
    );
    response
}
