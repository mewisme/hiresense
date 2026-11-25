import asyncio
import threading
from contextlib import suppress
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.api.dependencies import get_llm_runtime
from app.llm.runtime import LlmRuntime, LlmRuntimeError
from app.schemas.inference import (
    LocalGenerationRequest,
    LocalGenerationResponse,
    LocalModelProfileResponse,
    LocalTokenCountRequest,
    LocalTokenCountResponse,
)

router = APIRouter(prefix="/inference", tags=["inference-v2"])

_REQUEST_ERROR_CODES = frozenset(
    {
        "LLM_REQUEST_INVALID",
        "LLM_REQUEST_LIMIT_EXCEEDED",
        "LLM_CONTEXT_TOO_LARGE",
        "LLM_SCHEMA_INVALID",
        "LLM_CONFIG_INVALID",
    }
)
_DISCONNECT_POLL_SECONDS = 0.1


def _http_error(error: LlmRuntimeError) -> HTTPException:
    status_code = (
        status.HTTP_422_UNPROCESSABLE_CONTENT
        if error.code in _REQUEST_ERROR_CODES
        else status.HTTP_503_SERVICE_UNAVAILABLE
    )
    return HTTPException(
        status_code=status_code, detail={"code": error.code, "message": error.message}
    )


async def _cancel_on_disconnect(
    request: Request, cancel_event: threading.Event
) -> None:
    # Cancelling only the awaiting handler would free the GPU slot while the model
    # thread still runs, so a closed connection asks the thread itself to stop.
    while not cancel_event.is_set():
        if await request.is_disconnected():
            cancel_event.set()
            return
        await asyncio.sleep(_DISCONNECT_POLL_SECONDS)


@router.get(
    "/profile", response_model=LocalModelProfileResponse, response_model_by_alias=True
)
async def get_inference_profile(
    runtime: Annotated[LlmRuntime, Depends(get_llm_runtime)],
    initialize: bool = False,
) -> LocalModelProfileResponse:
    try:
        if initialize:
            await runtime.initialize()
    except LlmRuntimeError as error:
        raise _http_error(error) from error
    return runtime.describe_profile()


@router.post(
    "/token-count", response_model=LocalTokenCountResponse, response_model_by_alias=True
)
async def count_tokens(
    payload: LocalTokenCountRequest,
    runtime: Annotated[LlmRuntime, Depends(get_llm_runtime)],
) -> LocalTokenCountResponse:
    try:
        tokens, identity = await runtime.count_tokens(
            payload.messages, payload.assistant_prefix
        )
    except LlmRuntimeError as error:
        raise _http_error(error) from error
    return LocalTokenCountResponse(tokens=tokens, identity=identity)


@router.post(
    "/generate", response_model=LocalGenerationResponse, response_model_by_alias=True
)
async def generate(
    payload: LocalGenerationRequest,
    request: Request,
    runtime: Annotated[LlmRuntime, Depends(get_llm_runtime)],
) -> LocalGenerationResponse:
    cancel_event = threading.Event()
    watcher = asyncio.create_task(_cancel_on_disconnect(request, cancel_event))
    try:
        generation = await runtime.generate(payload, cancel_event=cancel_event)
    except LlmRuntimeError as error:
        raise _http_error(error) from error
    finally:
        watcher.cancel()
        with suppress(asyncio.CancelledError):
            await watcher
    return LocalGenerationResponse(
        text=generation.result.text,
        tokens_generated=generation.result.tokens_generated,
        finish_reason=generation.result.finish_reason,
        identity=generation.identity,
    )
