"""Admission for `/v2`: service authentication and body-size caps, decided before the
framework reads or parses any body.

A pure ASGI middleware, not a router dependency: a dependency only runs after
FastAPI has already parsed the multipart/JSON body, so an unauthenticated or
oversized upload would be spooled first. Here the credential is checked before
`receive` is ever called, a declared `Content-Length` over the cap is refused
without reading, and the real bytes are counted on the way in (so chunked bodies
without a length are capped too). Nothing from a body or a credential is logged.
"""

import json
from collections.abc import Awaitable, Callable, MutableMapping
from typing import Any

from app.core.service_auth import authorize_service_call
from app.core.settings import ServiceAuthSettings
from app.pdf.document import MAX_PDF_UPLOAD_BYTES
from fastapi import HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.security.utils import get_authorization_scheme_param
from starlette.formparsers import MultiPartException

Scope = MutableMapping[str, Any]
Message = MutableMapping[str, Any]
Receive = Callable[[], Awaitable[Message]]
Send = Callable[[Message], Awaitable[None]]

PDF_REQUEST_LIMIT_BYTES = MAX_PDF_UPLOAD_BYTES + 64 * 1024  # multipart framing
JSON_REQUEST_LIMIT_BYTES = 8 * 1024 * 1024

_PDF_TOO_LARGE = {"code": "PDF_TOO_LARGE", "message": "Uploaded PDF exceeds 15 MB"}
_REQUEST_TOO_LARGE = {
    "code": "REQUEST_TOO_LARGE",
    "message": "Request body exceeds the 8 MB limit",
}


def _is_v2(path: str) -> bool:
    return path == "/v2" or path.startswith("/v2/")


def _json_response(
    status_code: int, detail: Any, headers: dict[str, str] | None = None
) -> tuple[Message, Message]:
    body = json.dumps({"detail": detail}).encode("utf-8")
    raw_headers = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode("ascii")),
    ]
    for name, value in (headers or {}).items():
        raw_headers.append((name.lower().encode("latin-1"), value.encode("latin-1")))
    return (
        {"type": "http.response.start", "status": status_code, "headers": raw_headers},
        {"type": "http.response.body", "body": body},
    )


class V2AdmissionMiddleware:
    def __init__(self, app: Any, *, service_auth: ServiceAuthSettings) -> None:
        self.app = app
        self.service_auth = service_auth

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not _is_v2(scope["path"]):
            await self.app(scope, receive, send)
            return

        headers = {name: value for name, value in scope["headers"]}
        try:
            authorize_service_call(self.service_auth, _credentials(headers))
        except HTTPException as error:
            await self._reject(
                send, error.status_code, error.detail, dict(error.headers or {})
            )
            return

        multipart = (
            headers.get(b"content-type", b"").lower().startswith(b"multipart/form-data")
        )
        limit = PDF_REQUEST_LIMIT_BYTES if multipart else JSON_REQUEST_LIMIT_BYTES
        too_large = _PDF_TOO_LARGE if multipart else _REQUEST_TOO_LARGE
        declared = headers.get(b"content-length")
        if declared is not None and declared.isdigit() and int(declared) > limit:
            await self._reject(send, status.HTTP_413_CONTENT_TOO_LARGE, too_large)
            return

        exceeded = False
        received = 0

        async def capped_receive() -> Message:
            nonlocal exceeded, received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    exceeded = True
                    if multipart:
                        # Starlette closes its spooled files on this exception; the
                        # route then answers 400 and `capped_send` turns it into 413.
                        raise MultiPartException(too_large["message"])
                    raise HTTPException(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=too_large
                    )
            return message

        async def capped_send(message: Message) -> None:
            if exceeded and multipart:
                if message["type"] == "http.response.start":
                    start, body = _json_response(
                        status.HTTP_413_CONTENT_TOO_LARGE, too_large
                    )
                    await send(start)
                    await send(body)
                return  # the original error body (and anything after) is dropped
            await send(message)

        await self.app(scope, capped_receive, capped_send)

    @staticmethod
    async def _reject(
        send: Send, status_code: int, detail: Any, headers: dict[str, str] | None = None
    ) -> None:
        start, body = _json_response(status_code, detail, headers)
        await send(start)
        await send(body)


def _credentials(headers: dict[bytes, bytes]) -> HTTPAuthorizationCredentials | None:
    scheme, credentials = get_authorization_scheme_param(
        headers.get(b"authorization", b"").decode("latin-1")
    )
    if not scheme or not credentials:
        return None
    return HTTPAuthorizationCredentials(scheme=scheme, credentials=credentials)
