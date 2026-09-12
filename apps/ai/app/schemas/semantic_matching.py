from typing import Literal

from pydantic import Field, model_validator

from app.schemas.embedding import CamelModel, EmbeddingProfileIdentity, EmbeddingText

SemanticRequirementKind = Literal["SKILL", "RESPONSIBILITY", "DOMAIN", "OTHER"]
SemanticEvidenceKind = Literal[
    "SKILL", "RESPONSIBILITY", "EXPERIENCE", "SECTION", "SUMMARY", "OTHER"
]
SemanticMatchStatus = Literal["MATCHED", "PARTIAL", "UNKNOWN", "MISSING"]


class SemanticRequirement(CamelModel):
    id: str = Field(min_length=1, max_length=200)
    text: EmbeddingText
    kind: SemanticRequirementKind


class SemanticEvidence(CamelModel):
    id: str = Field(min_length=1, max_length=200)
    text: EmbeddingText
    kind: SemanticEvidenceKind


class SemanticMatchRequest(CamelModel):
    requirements: list[SemanticRequirement] = Field(min_length=1, max_length=64)
    evidence: list[SemanticEvidence] = Field(max_length=256)
    matched_threshold: float = Field(default=0.80, ge=-1, le=1)
    partial_threshold: float = Field(default=0.65, ge=-1, le=1)

    @model_validator(mode="after")
    def validate_thresholds(self) -> "SemanticMatchRequest":
        if self.partial_threshold >= self.matched_threshold:
            raise ValueError("partialThreshold must be lower than matchedThreshold")
        if len({item.id for item in self.requirements}) != len(self.requirements):
            raise ValueError("requirement ids must be unique")
        if len({item.id for item in self.evidence}) != len(self.evidence):
            raise ValueError("evidence ids must be unique")
        return self


class SemanticMatchedEvidence(CamelModel):
    id: str
    text: str
    kind: SemanticEvidenceKind
    input_hash: str = Field(min_length=64, max_length=64)


class SemanticMatchResult(CamelModel):
    requirement_id: str
    requirement_input_hash: str = Field(min_length=64, max_length=64)
    status: SemanticMatchStatus
    similarity: float | None = Field(default=None, ge=-1, le=1)
    normalized_score: float | None = Field(default=None, ge=0, le=100)
    evidence: SemanticMatchedEvidence | None = None


class SemanticMatchThresholds(CamelModel):
    matched: float
    partial: float


class SemanticMatchResponse(CamelModel):
    profile: EmbeddingProfileIdentity
    thresholds: SemanticMatchThresholds
    results: list[SemanticMatchResult]
