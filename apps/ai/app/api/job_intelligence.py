from fastapi import APIRouter

from app.core.metrics import ai_metrics
from app.parsers.job_intelligence import extract_job_intelligence
from app.parsers.skill_dictionary import SkillAliasEntry, SkillDictionaryEntry
from app.schemas.job_intelligence import (
    JobEducationRequirement,
    JobExperienceRequirement,
    JobIntelligenceRequest,
    JobIntelligenceResponse,
    JobRequirementEvidence,
    JobSkillRequirement,
    JobTextRequirement,
)

router = APIRouter(prefix="/job", tags=["job-v2"])


@router.post("/intelligence", response_model=JobIntelligenceResponse)
def extract_intelligence(payload: JobIntelligenceRequest) -> JobIntelligenceResponse:
    with ai_metrics.measure_parser("job_intelligence"):
        result = extract_job_intelligence(
            payload.title,
            payload.summary,
            payload.description,
            payload.requirements,
            payload.responsibilities,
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
    return JobIntelligenceResponse(
        detected_language=result.detected_language,
        skills=[
            JobSkillRequirement(
                skill_id=item.skill_id,
                matched_text=item.matched_text,
                priority=item.priority,
                evidence=JobRequirementEvidence(
                    source_field=item.evidence.source_field,
                    text=item.evidence.text,
                ),
                confidence=item.confidence,
            )
            for item in result.skills
        ],
        experience=JobExperienceRequirement(
            min_months=result.experience.min_months,
            max_months=result.experience.max_months,
            priority=result.experience.priority,
            evidence=JobRequirementEvidence(
                source_field=result.experience.evidence.source_field,
                text=result.experience.evidence.text,
            ),
            confidence=result.experience.confidence,
        )
        if result.experience
        else None,
        education=JobEducationRequirement(
            minimum_degree=result.education.minimum_degree,
            raw_degree=result.education.raw_degree,
            priority=result.education.priority,
            evidence=JobRequirementEvidence(
                source_field=result.education.evidence.source_field,
                text=result.education.evidence.text,
            ),
            confidence=result.education.confidence,
        )
        if result.education
        else None,
        text_requirements=[
            JobTextRequirement(
                kind=item.kind,
                text=item.text,
                priority=item.priority,
                evidence=JobRequirementEvidence(
                    source_field=item.evidence.source_field,
                    text=item.evidence.text,
                ),
                confidence=item.confidence,
            )
            for item in result.text_requirements
        ],
        warnings=result.warnings,
    )
