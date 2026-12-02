import asyncio
from contextlib import suppress
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.api.dependencies import get_embedding_runtime
from app.embeddings.runtime import EmbeddingRuntime, EmbeddingRuntimeError
from app.schemas.embedding import (
    EmbeddingItem,
    EmbeddingProfileIdentity,
    EmbeddingRequest,
    EmbeddingResponse,
)

router = APIRouter(prefix="/embeddings", tags=["embeddings-v2"])

_DISCONNECT_POLL_SECONDS = 0.1
_CLIENT_CLOSED_REQUEST = 499


async def _cancel_on_disconnect(request: Request, embedding: asyncio.Task) -> None:
    # A request still queued leaves the queue when cancelled; one whose encode thread
    # already started keeps its slot until the thread ends (the runtime owns it).
    while not embedding.done():
        if await request.is_disconnected():
            embedding.cancel()
            return
        await asyncio.sleep(_DISCONNECT_POLL_SECONDS)


def _profile_identity(runtime: EmbeddingRuntime) -> EmbeddingProfileIdentity:
    profile, config_hash = runtime.describe_profile()
    return EmbeddingProfileIdentity(
        provider=profile.provider,
        model=profile.model,
        revision=profile.revision,
        device=profile.device,
        dtype=profile.dtype,
        output_dimension=profile.output_dimension,
        max_length=profile.max_length,
        normalized=profile.normalize,
        config_hash=config_hash,
    )


@router.get("/profile", response_model=EmbeddingProfileIdentity)
async def get_embedding_profile(
    runtime: Annotated[EmbeddingRuntime, Depends(get_embedding_runtime)],
    initialize: bool = False,
) -> EmbeddingProfileIdentity:
    try:
        if initialize:
            await runtime.initialize()
        return _profile_identity(runtime)
    except EmbeddingRuntimeError as error:
        raise HTTPException(
            status_code=_status_for_error(error.code),
            detail={
                "code": error.code,
                "message": (
                    "Embedding model failed to load"
                    if error.code == "EMBEDDING_MODEL_LOAD_FAILED"
                    else error.message
                ),
            },
        ) from error


@router.post("", response_model=EmbeddingResponse)
async def create_embeddings(
    payload: EmbeddingRequest,
    request: Request,
    runtime: Annotated[EmbeddingRuntime, Depends(get_embedding_runtime)],
) -> EmbeddingResponse:
    embedding = asyncio.create_task(runtime.embed(payload.texts, payload.task))
    watcher = asyncio.create_task(_cancel_on_disconnect(request, embedding))
    try:
        result = await embedding
    except EmbeddingRuntimeError as error:
        raise HTTPException(
            status_code=_status_for_error(error.code),
            detail={"code": error.code, "message": error.message},
        ) from error
    except asyncio.CancelledError:
        current = asyncio.current_task()
        if embedding.cancelled() and (current is None or not current.cancelling()):
            raise HTTPException(
                status_code=_CLIENT_CLOSED_REQUEST,
                detail={
                    "code": "CLIENT_DISCONNECTED",
                    "message": "The client closed the request",
                },
            ) from None
        embedding.cancel()
        raise
    finally:
        watcher.cancel()
        with suppress(asyncio.CancelledError):
            await watcher

    return EmbeddingResponse(
        profile=EmbeddingProfileIdentity(
            provider=result.profile.provider,
            model=result.profile.model,
            revision=result.profile.revision,
            device=result.profile.device,
            dtype=result.profile.dtype,
            output_dimension=result.profile.output_dimension,
            max_length=result.profile.max_length,
            normalized=result.profile.normalize,
            config_hash=result.config_hash,
        ),
        task=payload.task,
        embeddings=[
            EmbeddingItem(input_hash=input_hash, vector=vector)
            for input_hash, vector in zip(
                result.input_hashes, result.vectors, strict=True
            )
        ],
    )


def _status_for_error(code: str) -> int:
    if code in {
        "EMBEDDING_CONFIG_INVALID",
        "EMBEDDING_INVALID_OUTPUT",
    }:
        return status.HTTP_422_UNPROCESSABLE_CONTENT
    return status.HTTP_503_SERVICE_UNAVAILABLE
