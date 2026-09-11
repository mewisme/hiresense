from datetime import date

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.schemas.resume_education import ResumeEducationItem
from app.schemas.resume_skill import (
    ResumeSkillMatch,
    SkillAliasDictionaryItem,
    SkillDictionaryItem,
)


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ResumeIntelligenceRequest(CamelModel):
    text: str = Field(min_length=1, max_length=500_000)
    reference_date: date
    skills: list[SkillDictionaryItem] = Field(default_factory=list, max_length=5_000)
    aliases: list[SkillAliasDictionaryItem] = Field(
        default_factory=list, max_length=10_000
    )


class ResumeEvidenceSpan(CamelModel):
    text: str
    start: int | None = None
    end: int | None = None
    page: int | None = None


class ResumeIntelligenceSection(CamelModel):
    code: str
    title: str | None = None
    text: str
    evidence: list[ResumeEvidenceSpan] = Field(default_factory=list)


class ResumeIntelligenceExperienceItem(CamelModel):
    company_name: str | None = None
    job_title: str | None = None
    start_date: date
    end_date: date | None = None
    is_current: bool
    description: str | None = None
    responsibilities: list[str] = Field(default_factory=list)
    raw_date_range: str
    experience_months: int = Field(ge=0)
    ordinal: int = Field(ge=0)
    confidence: float = Field(ge=0, le=1)


class ResumeExperienceSummary(CamelModel):
    summed_months: int = Field(ge=0)
    unique_months: int = Field(ge=0)


class ResumeIntelligenceResponse(CamelModel):
    version: str = "2"
    detected_language: str | None = None
    sections: list[ResumeIntelligenceSection]
    skills: list[ResumeSkillMatch]
    experiences: list[ResumeIntelligenceExperienceItem]
    educations: list[ResumeEducationItem]
    experience_summary: ResumeExperienceSummary
    warnings: list[str] = Field(default_factory=list)
