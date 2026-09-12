from fastapi import APIRouter

from app.core.metrics import ai_metrics
from app.parsers.resume_intelligence import extract_resume_intelligence
from app.parsers.skill_dictionary import SkillAliasEntry, SkillDictionaryEntry
from app.schemas.resume_education import ResumeEducationItem
from app.schemas.resume_intelligence import (
    ResumeEvidenceSpan,
    ResumeExperienceSummary,
    ResumeIntelligenceExperienceItem,
    ResumeIntelligenceRequest,
    ResumeIntelligenceResponse,
    ResumeIntelligenceSection,
)
from app.schemas.resume_skill import ResumeSkillMatch

router = APIRouter(prefix="/resume", tags=["resume-v2"])


@router.post("/intelligence", response_model=ResumeIntelligenceResponse)
def extract_intelligence(
    payload: ResumeIntelligenceRequest,
) -> ResumeIntelligenceResponse:
    with ai_metrics.measure_parser("resume_intelligence"):
        result = extract_resume_intelligence(
            payload.text,
            payload.reference_date,
            [
                SkillDictionaryEntry(
                    id=item.id, name=item.name, normalized_name=item.normalized_name
                )
                for item in payload.skills
            ],
            [
                SkillAliasEntry(skill_id=item.skill_id, alias=item.alias)
                for item in payload.aliases
            ],
        )

    return ResumeIntelligenceResponse(
        detected_language=result.detected_language,
        sections=[
            ResumeIntelligenceSection(
                code=item.code,
                title=item.title,
                text=item.text,
                evidence=[
                    ResumeEvidenceSpan(text=item.text, start=item.start, end=item.end)
                ]
                if item.text
                else [],
            )
            for item in result.sections
        ],
        skills=[
            ResumeSkillMatch(
                skill_id=item.skill_id,
                matched_text=item.matched_text,
                evidence_text=item.evidence_text,
                confidence=item.confidence,
            )
            for item in result.skills
        ],
        experiences=[
            ResumeIntelligenceExperienceItem(
                company_name=item.company_name,
                job_title=item.job_title,
                start_date=item.start_date,
                end_date=item.end_date,
                is_current=item.is_current,
                description=item.description,
                responsibilities=item.responsibilities,
                raw_date_range=item.raw_date_range,
                experience_months=item.experience_months,
                ordinal=item.ordinal,
                confidence=item.confidence,
            )
            for item in result.experiences
        ],
        educations=[
            ResumeEducationItem(
                institution_name=item.institution_name,
                degree=item.degree,
                field_of_study=item.field_of_study,
                start_date=item.start_date,
                end_date=item.end_date,
                description=item.description,
                ordinal=item.ordinal,
                confidence=item.confidence,
            )
            for item in result.educations
        ],
        experience_summary=ResumeExperienceSummary(
            summed_months=result.summed_experience_months,
            unique_months=result.unique_experience_months,
        ),
        warnings=result.warnings,
    )
