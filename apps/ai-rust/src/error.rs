//! The one HTTP error shape of the service: `{"detail": <value>}` exactly like the
//! FastAPI service, so the NestJS client parses both the same way.

use axum::{
    Json,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};

pub const HTTP_422: StatusCode = StatusCode::UNPROCESSABLE_ENTITY;
pub const HTTP_499: u16 = 499;

#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: StatusCode,
    pub detail: Value,
    pub bearer_challenge: bool,
}

impl ApiError {
    pub fn coded(status: StatusCode, code: &str, message: impl Into<String>) -> Self {
        Self { status, detail: json!({ "code": code, "message": message.into() }), bearer_challenge: false }
    }

    pub fn unauthorized() -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            detail: json!({"code": "AI_UNAUTHORIZED", "message": "Invalid service credentials"}),
            bearer_challenge: true,
        }
    }

    /// FastAPI-style request validation failure: a list of located problems.
    pub fn validation(problems: Vec<FieldProblem>) -> Self {
        let detail: Vec<Value> =
            problems.into_iter().map(|p| json!({"type": p.kind, "loc": p.loc, "msg": p.msg})).collect();
        Self { status: HTTP_422, detail: Value::Array(detail), bearer_challenge: false }
    }

    pub fn status_u16(&self) -> u16 {
        self.status.as_u16()
    }
}

#[derive(Debug, Clone)]
pub struct FieldProblem {
    pub kind: &'static str,
    pub loc: Vec<Value>,
    pub msg: String,
}

impl FieldProblem {
    pub fn body(field: &str, kind: &'static str, msg: impl Into<String>) -> Self {
        Self { kind, loc: vec![json!("body"), json!(field)], msg: msg.into() }
    }
    pub fn query(field: &str, kind: &'static str, msg: impl Into<String>) -> Self {
        Self { kind, loc: vec![json!("query"), json!(field)], msg: msg.into() }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut response = (self.status, Json(json!({ "detail": self.detail }))).into_response();
        if self.bearer_challenge {
            response.headers_mut().insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
        }
        response
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
