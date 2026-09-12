import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, HTTPException, Request, status

from app.api.router import router, v2_router
from app.core.request_context import resolve_request_id
from app.embeddings.runtime import (
    EmbeddingRuntimeError,
    embedding_runtime,
)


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
    response = await call_next(request)
    response.headers["x-request-id"] = request_id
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
