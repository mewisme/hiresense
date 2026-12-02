import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from app.api.health import router as health_router
from app.api.router import v2_router
from app.core.logging import configure_logging, log_event
from app.core.request_context import resolve_request_id
from app.core.services import AiServices
from app.core.settings import AiSettings
from app.core.v2_admission import V2AdmissionMiddleware

logger = logging.getLogger("hiresense.ai.http")


def create_app(settings: AiSettings | None = None) -> FastAPI:
    """Builds one independent application. `settings` defaults to the environment
    snapshot; nothing is loaded or started until the lifespan runs."""
    settings = settings if settings is not None else AiSettings.from_environment()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Invalid production configuration fails here, before any model or worker starts.
        settings.service_auth.validate_for_runtime()
        configure_logging()
        services = AiServices.build(settings)
        app.state.services = services
        try:
            await services.start()
            yield
        finally:
            # Also runs after a partial start: drain real work, then release models.
            await services.aclose()

    disabled = settings.dev_endpoints_disabled
    app = FastAPI(
        title="HireSense AI",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None if disabled else "/docs",
        redoc_url=None if disabled else "/redoc",
        openapi_url=None if disabled else "/openapi.json",
    )

    # Added before the request-id middleware so it runs inside it: its 401/413
    # answers still carry the request id and are logged.
    app.add_middleware(V2AdmissionMiddleware, service_auth=settings.service_auth)

    @app.middleware("http")
    async def request_id_middleware(request: Request, call_next):
        request_id = resolve_request_id(request)
        request.state.request_id = request_id
        started_at = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception as error:
            log_event(
                logger,
                logging.ERROR,
                "http_request_failed",
                event="http_request",
                requestId=request_id,
                method=request.method,
                path=request.url.path,
                durationMs=round((time.perf_counter() - started_at) * 1000, 2),
                errorType=type(error).__name__,
            )
            raise
        response.headers["x-request-id"] = request_id
        level = logging.ERROR if response.status_code >= 500 else logging.INFO
        log_event(
            logger,
            level,
            "http_request",
            event="http_request",
            requestId=request_id,
            method=request.method,
            path=request.url.path,
            statusCode=response.status_code,
            durationMs=round((time.perf_counter() - started_at) * 1000, 2),
        )
        return response

    # `/v2` is authenticated by V2AdmissionMiddleware before any body is read.
    app.include_router(v2_router)
    app.include_router(health_router)
    return app
