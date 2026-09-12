from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.metrics import ai_metrics
from app.embeddings.runtime import (
    EmbeddingRuntime,
    EmbeddingRuntimeError,
    get_embedding_runtime,
)
from app.matching.semantic import match_semantic_evidence
from app.schemas.semantic_matching import SemanticMatchRequest, SemanticMatchResponse

router = APIRouter(prefix="/matching", tags=["matching-v2"])


@router.post("/semantic", response_model=SemanticMatchResponse)
async def semantic_match(
    payload: SemanticMatchRequest,
    runtime: Annotated[EmbeddingRuntime, Depends(get_embedding_runtime)],
) -> SemanticMatchResponse:
    try:
        with ai_metrics.measure_match("semantic_match"):
            return await match_semantic_evidence(payload, runtime)
    except EmbeddingRuntimeError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": error.code, "message": error.message},
        ) from error
    except RuntimeError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "SEMANTIC_MATCH_INVALID_INPUT", "message": str(error)},
        ) from error
