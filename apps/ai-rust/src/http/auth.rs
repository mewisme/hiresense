//! Service-to-service authentication: one shared bearer key, compared in constant time.

use axum::http::{HeaderMap, header::AUTHORIZATION};
use subtle::ConstantTimeEq;

use crate::{config::ServiceAuthSettings, error::ApiError};

/// `Bearer <token>` -> token. The scheme is case-insensitive; an empty token is no token.
fn bearer_token(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(AUTHORIZATION)?.to_str().ok()?;
    let (scheme, credentials) = value.trim().split_once(char::is_whitespace)?;
    let credentials = credentials.trim();
    (scheme.eq_ignore_ascii_case("bearer") && !credentials.is_empty()).then(|| credentials.to_owned())
}

pub fn authorize(settings: &ServiceAuthSettings, headers: &HeaderMap) -> Result<(), ApiError> {
    let Some(expected) = settings.api_key.as_deref() else {
        // Bypass only when explicitly allowed; otherwise fail closed.
        return if settings.allow_unauthenticated { Ok(()) } else { Err(ApiError::unauthorized()) };
    };
    let Some(provided) = bearer_token(headers) else {
        return Err(ApiError::unauthorized());
    };
    if bool::from(provided.as_bytes().ct_eq(expected.as_bytes())) { Ok(()) } else { Err(ApiError::unauthorized()) }
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    fn settings(key: Option<&str>, allow: bool) -> ServiceAuthSettings {
        ServiceAuthSettings { api_key: key.map(str::to_owned), allow_unauthenticated: allow, production: false }
    }

    fn headers(value: Option<&str>) -> HeaderMap {
        let mut map = HeaderMap::new();
        if let Some(value) = value {
            map.insert(AUTHORIZATION, HeaderValue::from_str(value).unwrap());
        }
        map
    }

    #[test]
    fn matching_bearer_key_is_accepted_case_insensitively() {
        let s = settings(Some("secret-key"), false);
        assert!(authorize(&s, &headers(Some("Bearer secret-key"))).is_ok());
        assert!(authorize(&s, &headers(Some("bearer  secret-key "))).is_ok());
    }

    #[test]
    fn wrong_missing_or_non_bearer_credentials_are_rejected_with_a_challenge() {
        let s = settings(Some("secret-key"), false);
        for value in [
            None,
            Some("Bearer nope"),
            Some("Basic secret-key"),
            Some("Bearer"),
            Some("secret-key"),
            Some("Bearer secret-key-longer"),
        ] {
            let error = authorize(&s, &headers(value)).unwrap_err();
            assert_eq!(error.status_u16(), 401, "{value:?}");
            assert!(error.bearer_challenge);
        }
    }

    #[test]
    fn without_a_key_only_the_explicit_opt_out_passes() {
        assert!(authorize(&settings(None, true), &headers(None)).is_ok());
        assert!(authorize(&settings(None, false), &headers(None)).is_err());
    }
}
