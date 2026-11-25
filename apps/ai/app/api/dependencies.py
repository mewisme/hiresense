"""FastAPI dependencies. Every one reads the container the lifespan attached to this
application, so there is no process-wide state and no lazily created fallback."""

from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials

from app.core.metrics import AiMetrics
from app.core.service_auth import authorize_service_call, service_bearer
from app.core.services import AiServices
from app.core.settings import ServiceAuthSettings
from app.embeddings.runtime import EmbeddingRuntime
from app.llm.runtime import LlmRuntime
from app.ocr.runtime import OcrRuntime
from app.pdf.service import PdfToolService


def get_services(request: Request) -> AiServices:
    return request.app.state.services


def get_llm_runtime(request: Request) -> LlmRuntime:
    return get_services(request).llm


def get_ocr_runtime(request: Request) -> OcrRuntime:
    return get_services(request).ocr


def get_embedding_runtime(request: Request) -> EmbeddingRuntime:
    return get_services(request).embeddings


def get_pdf_tools(request: Request) -> PdfToolService:
    return get_services(request).pdf


def get_metrics(request: Request) -> AiMetrics:
    return get_services(request).metrics


def get_service_auth_settings(request: Request) -> ServiceAuthSettings:
    return get_services(request).settings.service_auth


async def require_service_auth(
    settings: Annotated[ServiceAuthSettings, Depends(get_service_auth_settings)],
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(service_bearer)
    ],
) -> None:
    authorize_service_call(settings, credentials)
