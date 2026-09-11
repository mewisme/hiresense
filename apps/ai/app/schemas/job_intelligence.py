from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.schemas.resume_skill import SkillAliasDictionaryItem, SkillDictionaryItem


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


JobRequirementPriority = Literal["REQUIRED", "PREFERRED", "UNSPECIFIED"]
JobSourceField = Literal[
    "TITLE",
    "SUMMARY",
    "DESCRIPTION",
    "REQUIREMENTS",
    "RESPONSIBILITIES",
]
JobDegree = Literal["HIGH_SCHOOL", "ASSOCIATE", "BACHELOR", "MASTER", "DOCTORATE"]
JobTextRequirementKind = Literal["RESPONSIBILITY", "DOMAIN", "UNMAPPED"]


class JobIntelligenceRequest(CamelModel):
    title: str = Field(min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=2_000)
    description: str = Field(min_length=1, max_length=100_000)
    requirements: str | None = Field(default=None, max_length=50_000)
    responsibilities: str | None = Field(default=None, max_length=50_000)
    skills: list[SkillDictionaryItem] = Field(default_factory=list, max_length=5_000)
    aliases: list[SkillAliasDictionaryItem] = Field(
        default_factory=list, max_length=10_000
    )


class JobRequirementEvidence(CamelModel):
    source_field: JobSourceField
    text: str


class JobSkillRequirement(CamelModel):
    skill_id: str
    matched_text: str
    priority: JobRequirementPriority
    evidence: JobRequirementEvidence
    confidence: float = Field(ge=0, le=1)


class JobExperienceRequirement(CamelModel):
    min_months: int = Field(ge=0)
    max_months: int | None = Field(default=None, ge=0)
    priority: JobRequirementPriority
    evidence: JobRequirementEvidence
    confidence: float = Field(ge=0, le=1)


class JobEducationRequirement(CamelModel):
    minimum_degree: JobDegree
    raw_degree: str
    priority: JobRequirementPriority
    evidence: JobRequirementEvidence
    confidence: float = Field(ge=0, le=1)


class JobTextRequirement(CamelModel):
    kind: JobTextRequirementKind
    text: str
    priority: JobRequirementPriority
    evidence: JobRequirementEvidence
    confidence: float = Field(ge=0, le=1)


class JobIntelligenceResponse(CamelModel):
    version: str = "1"
    detected_language: str | None = None
    skills: list[JobSkillRequirement]
    experience: JobExperienceRequirement | None = None
    education: JobEducationRequirement | None = None
    text_requirements: list[JobTextRequirement]
    warnings: list[str] = Field(default_factory=list)
