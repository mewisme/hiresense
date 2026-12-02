"""Shared fixtures: isolated settings and independent running applications."""

import os
import unittest
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from typing import Any
from unittest.mock import patch

import httpx
from app.application import create_app
from app.core.services import AiServices
from app.core.settings import (
    AiSettings,
    EmbeddingSettings,
    LlmSettings,
    OcrSettings,
    ServiceAuthSettings,
)
from fastapi import FastAPI

TEST_KEY = "test-service-key-32-bytes-minimum-length-requirement"


@contextmanager
def clean_ai_env() -> Iterator[None]:
    """Settings classes read AI_* from the process environment; tests must not
    inherit the developer's."""
    scrubbed = {
        key: value for key, value in os.environ.items() if not key.startswith("AI_")
    }
    with patch.dict(os.environ, scrubbed, clear=True):
        yield


def _build(kind: type, value: Any) -> Any:
    if isinstance(value, kind):
        return value
    return kind(**(value or {}))


def make_settings(
    *,
    embedding: EmbeddingSettings | dict[str, Any] | None = None,
    llm: LlmSettings | dict[str, Any] | None = None,
    ocr: OcrSettings | dict[str, Any] | None = None,
    api_key: str | None = None,
    allow_unauthenticated: bool | None = None,
    dev_endpoints_disabled: bool = False,
) -> AiSettings:
    """Everything disabled unless asked for, whatever the environment says."""
    with clean_ai_env():
        return AiSettings(
            embedding=_build(EmbeddingSettings, embedding),
            llm=_build(LlmSettings, llm),
            ocr=_build(OcrSettings, ocr),
            service_auth=ServiceAuthSettings(
                api_key=api_key,
                allow_unauthenticated=(
                    api_key is None
                    if allow_unauthenticated is None
                    else allow_unauthenticated
                ),
            ),
            dev_endpoints_disabled=dev_endpoints_disabled,
        )


@asynccontextmanager
async def running_app(
    settings: AiSettings | None = None, **options: Any
) -> AsyncIterator[FastAPI]:
    """An independent application with its lifespan really running; ASGITransport
    does not run lifespans by itself."""
    app = create_app(settings if settings is not None else make_settings(**options))
    async with app.router.lifespan_context(app):
        yield app


def services_of(app: FastAPI) -> AiServices:
    return app.state.services


def client_for(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    )


class AppTestCase(unittest.IsolatedAsyncioTestCase):
    async def start_app(self, **options: Any) -> FastAPI:
        """Start an app that is torn down (drained, closed) when the test ends."""
        return await self.enterAsyncContext(running_app(**options))
