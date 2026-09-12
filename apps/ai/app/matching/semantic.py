import math

from app.embeddings.runtime import EmbeddingRuntime, EmbeddingRuntimeResult
from app.schemas.embedding import EmbeddingProfileIdentity
from app.schemas.semantic_matching import (
    SemanticEvidence,
    SemanticMatchedEvidence,
    SemanticMatchRequest,
    SemanticMatchResponse,
    SemanticMatchResult,
    SemanticMatchThresholds,
    SemanticRequirement,
)

SKILL_EVIDENCE_KINDS = {"SKILL", "RESPONSIBILITY", "EXPERIENCE"}


async def match_semantic_evidence(
    payload: SemanticMatchRequest, runtime: EmbeddingRuntime
) -> SemanticMatchResponse:
    compatible_by_requirement = [
        [item for item in payload.evidence if _is_compatible(requirement, item)]
        for requirement in payload.requirements
    ]
    relevant_evidence = _dedupe_evidence(compatible_by_requirement)
    requirement_embeddings = await runtime.embed(
        [item.text for item in payload.requirements], "retrieval_query"
    )
    evidence_embeddings = (
        await runtime.embed(
            [item.text for item in relevant_evidence], "retrieval_document"
        )
        if relevant_evidence
        else None
    )
    _require_same_profile(requirement_embeddings, evidence_embeddings)

    evidence_index = {item.id: index for index, item in enumerate(relevant_evidence)}
    results = [
        _match_requirement(
            requirement,
            requirement_embeddings.vectors[index],
            requirement_embeddings.input_hashes[index],
            compatible_by_requirement[index],
            evidence_index,
            evidence_embeddings,
            payload.matched_threshold,
            payload.partial_threshold,
        )
        for index, requirement in enumerate(payload.requirements)
    ]
    profile = requirement_embeddings.profile
    return SemanticMatchResponse(
        profile=EmbeddingProfileIdentity(
            provider=profile.provider,
            model=profile.model,
            revision=profile.revision,
            device=profile.device,
            dtype=profile.dtype,
            output_dimension=profile.output_dimension,
            max_length=profile.max_length,
            normalized=profile.normalize,
            config_hash=requirement_embeddings.config_hash,
        ),
        thresholds=SemanticMatchThresholds(
            matched=payload.matched_threshold, partial=payload.partial_threshold
        ),
        results=results,
    )


def _match_requirement(
    requirement: SemanticRequirement,
    requirement_vector: list[float],
    requirement_input_hash: str,
    evidence: list[SemanticEvidence],
    evidence_index: dict[str, int],
    embeddings: EmbeddingRuntimeResult | None,
    matched_threshold: float,
    partial_threshold: float,
) -> SemanticMatchResult:
    if not evidence or embeddings is None:
        return SemanticMatchResult(
            requirement_id=requirement.id,
            requirement_input_hash=requirement_input_hash,
            status="UNKNOWN",
        )

    scored = [
        (
            item,
            _cosine_similarity(
                requirement_vector, embeddings.vectors[evidence_index[item.id]]
            ),
            embeddings.input_hashes[evidence_index[item.id]],
        )
        for item in evidence
    ]
    best, similarity, input_hash = max(scored, key=lambda item: item[1])
    status = (
        "MATCHED"
        if similarity >= matched_threshold
        else "PARTIAL"
        if similarity >= partial_threshold
        else "MISSING"
    )
    return SemanticMatchResult(
        requirement_id=requirement.id,
        requirement_input_hash=requirement_input_hash,
        status=status,
        similarity=similarity,
        normalized_score=_normalized_score(similarity),
        evidence=SemanticMatchedEvidence(
            id=best.id, text=best.text, kind=best.kind, input_hash=input_hash
        ),
    )


def _is_compatible(
    requirement: SemanticRequirement, evidence: SemanticEvidence
) -> bool:
    if requirement.kind == "SKILL":
        return evidence.kind in SKILL_EVIDENCE_KINDS
    return evidence.kind != "SKILL" or requirement.kind == "OTHER"


def _dedupe_evidence(groups: list[list[SemanticEvidence]]) -> list[SemanticEvidence]:
    result: list[SemanticEvidence] = []
    seen: set[str] = set()
    for group in groups:
        for item in group:
            if item.id in seen:
                continue
            seen.add(item.id)
            result.append(item)
    return result


def _require_same_profile(
    query: EmbeddingRuntimeResult, evidence: EmbeddingRuntimeResult | None
) -> None:
    if evidence is None:
        return
    if query.config_hash != evidence.config_hash or query.profile != evidence.profile:
        raise RuntimeError("Semantic matching received incompatible embedding profiles")


def _cosine_similarity(left: list[float], right: list[float]) -> float:
    if len(left) != len(right):
        raise RuntimeError("Semantic matching received incompatible vector dimensions")
    left_norm = math.sqrt(sum(value * value for value in left))
    right_norm = math.sqrt(sum(value * value for value in right))
    if left_norm == 0 or right_norm == 0:
        raise RuntimeError("Semantic matching received a zero-length embedding vector")
    similarity = sum(a * b for a, b in zip(left, right, strict=True)) / (
        left_norm * right_norm
    )
    return max(-1.0, min(1.0, similarity))


def _normalized_score(similarity: float) -> float:
    return round(max(0.0, min(1.0, similarity)) * 100, 2)
