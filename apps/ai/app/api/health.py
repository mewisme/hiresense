from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status

from app.api.dependencies import get_metrics, get_services, require_service_auth
from app.core.metrics import AiMetrics, metrics_content_type
from app.core.services import AiServices

router = APIRouter()

READY_CAPABILITIES = ("pdf", "llm", "ocr", "embeddings")


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


async def _capability_error(
    services: AiServices, capability: str
) -> tuple[str, str] | None:
    """Why a capability the caller asked for cannot serve, or None when it can."""
    if capability == "pdf":
        # No model to load: ready unless the worker pool is closing, being recycled
        # or failed (a failed one gets a chance to start a fresh worker here).
        return await services.pdf.check_ready()
    runtime, disabled_code, label = {
        "llm": (services.llm, "LLM_DISABLED", "Local LLM"),
        "ocr": (services.ocr, "OCR_DISABLED", "Local OCR"),
        "embeddings": (services.embeddings, "EMBEDDINGS_DISABLED", "Local embeddings"),
    }[capability]
    if not runtime.settings.enabled:
        return (disabled_code, f"{label} is disabled")
    return runtime.readiness_error()


@router.get("/ready", dependencies=[Depends(require_service_auth)])
async def ready(
    services: Annotated[AiServices, Depends(get_services)],
    capabilities: str | None = None,
) -> dict[str, str]:
    """Without `capabilities`: every enabled local runtime. With it: only the listed
    ones (`pdf,llm,ocr,embeddings`), so a remote-only deployment is not blocked by
    a dormant local model."""
    if capabilities is None:
        error = (
            services.embeddings.readiness_error()
            or services.llm.readiness_error()
            or services.ocr.readiness_error()
            or await services.pdf.check_ready()
        )
    else:
        requested = [item.strip() for item in capabilities.split(",") if item.strip()]
        unknown = [item for item in requested if item not in READY_CAPABILITIES]
        if unknown:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={
                    "code": "READY_CAPABILITY_INVALID",
                    "message": f"Capabilities must be among: {', '.join(READY_CAPABILITIES)}",
                },
            )
        error = None
        for item in requested:
            error = await _capability_error(services, item)
            if error is not None:
                break
    if error is not None:
        code, message = error
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": code, "message": message},
        )
    return {"status": "ready"}


@router.get(
    "/metrics",
    include_in_schema=False,
    dependencies=[Depends(require_service_auth)],
)
async def metrics(app_metrics: Annotated[AiMetrics, Depends(get_metrics)]) -> Response:
    return Response(
        content=app_metrics.render(), headers={"Content-Type": metrics_content_type}
    )
