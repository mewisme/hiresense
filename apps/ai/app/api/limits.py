from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import get_services
from app.core.services import AiServices
from app.schemas.inference import LocalLimitsResponse, LocalLlmLimits, LocalOcrLimits

router = APIRouter(prefix="/limits", tags=["limits-v2"])


@router.get("", response_model=LocalLimitsResponse, response_model_by_alias=True)
async def get_limits(
    services: Annotated[AiServices, Depends(get_services)],
) -> LocalLimitsResponse:
    """Budgets of the local runtimes, owned by this service and consumed by the backend."""
    llm = services.llm.settings
    ocr = services.ocr.settings
    return LocalLimitsResponse(
        llm=LocalLlmLimits(
            max_new_tokens=min(llm.default_max_new_tokens, llm.max_output_tokens),
            temperature=llm.default_temperature,
            timeout_ms=min(llm.default_timeout_seconds, llm.max_request_timeout_seconds)
            * 1000,
        ),
        ocr=LocalOcrLimits(timeout_ms=ocr.timeout_seconds * 1000),
    )
