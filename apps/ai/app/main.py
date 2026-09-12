import asyncio
import logging
import time
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, HTTPException, Request, Response, status

from app.api.router import router, v2_router
from app.core.logging import configure_logging, log_event
from app.core.metrics import ai_metrics, metrics_content_type
from app.core.request_context import resolve_request_id
from app.embeddings.runtime import (
    EmbeddingRuntimeError,
    embedding_runtime,
)

configure_logging()
logger = logging.getLogger("hiresense.ai.http")


async def _initialize_embeddings() -> None:
    try:
        await embedding_runtime.initialize()
    except EmbeddingRuntimeError:
        return


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task: asyncio.Task[None] | None = None
    if embedding_runtime.settings.enabled and embedding_runtime.settings.eager_load:
        task = asyncio.create_task(_initialize_embeddings())
    yield
    if task is not None and not task.done():
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="HireSense AI", version="0.1.0", lifespan=lifespan)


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


app.include_router(router)
app.include_router(v2_router)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
async def ready() -> dict[str, str]:
    error = embedding_runtime.readiness_error()
    if error is not None:
        code, message = error
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": code, "message": message},
        )
    return {"status": "ready"}


@app.get("/metrics", include_in_schema=False)
async def metrics() -> Response:
    return Response(
        content=ai_metrics.render(), headers={"Content-Type": metrics_content_type}
    )
