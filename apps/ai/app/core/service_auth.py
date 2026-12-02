import secrets

from app.core.settings import ServiceAuthSettings
from fastapi import HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

service_bearer = HTTPBearer(auto_error=False)


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"code": "AI_UNAUTHORIZED", "message": "Invalid service credentials"},
        headers={"WWW-Authenticate": "Bearer"},
    )


def authorize_service_call(
    settings: ServiceAuthSettings, credentials: HTTPAuthorizationCredentials | None
) -> None:
    configured_key = settings.api_key

    if configured_key is None:
        # Bypass only when explicitly allowed; otherwise fail closed.
        if settings.allow_unauthenticated:
            return
        raise _unauthorized()

    expected_bytes = configured_key.get_secret_value().encode("utf-8")

    if not credentials or credentials.scheme.lower() != "bearer":
        raise _unauthorized()

    provided_bytes = credentials.credentials.strip().encode("utf-8")

    if not secrets.compare_digest(provided_bytes, expected_bytes):
        raise _unauthorized()
