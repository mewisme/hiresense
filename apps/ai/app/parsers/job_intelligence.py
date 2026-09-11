import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

from app.parsers.resume_intelligence import detect_resume_language
from app.parsers.skill_dictionary import (
    SkillAliasEntry,
    SkillDictionaryEntry,
    extract_skill_dictionary_matches,
)

JobPriority = Literal["REQUIRED", "PREFERRED", "UNSPECIFIED"]
JobSourceField = Literal[
    "TITLE",
    "SUMMARY",
    "DESCRIPTION",
    "REQUIREMENTS",
    "RESPONSIBILITIES",
]
JobDegree = Literal["HIGH_SCHOOL", "ASSOCIATE", "BACHELOR", "MASTER", "DOCTORATE"]
JobTextKind = Literal["RESPONSIBILITY", "DOMAIN", "UNMAPPED"]

REQUIRED_MARKERS = (
    "must",
    "required",
    "requirement",
    "mandatory",
    "essential",
    "minimum",
    "at least",
    "yêu cầu",
    "bắt buộc",
    "cần có",
    "tối thiểu",
    "ít nhất",
)
PREFERRED_MARKERS = (
    "preferred",
    "nice to have",
    "plus",
    "bonus",
    "desirable",
    "advantage",
    "ưu tiên",
    "lợi thế",
    "điểm cộng",
    "khuyến khích",
)
DOMAIN_MARKERS = (
    "domain knowledge",
    "industry experience",
    "industry knowledge",
    "business domain",
    "lĩnh vực",
    "ngành nghề",
    "fintech",
    "banking",
    "e-commerce",
    "ecommerce",
    "healthcare",
)
RESPONSIBILITY_HEADERS = {
    "responsibilities",
    "key responsibilities",
    "what you will do",
    "your responsibilities",
    "trách nhiệm",
    "trách nhiệm công việc",
    "mô tả công việc",
    "công việc chính",
}
RESPONSIBILITY_STOP_HEADERS = {
    "requirements",
    "qualifications",
    "skills",
    "required skills",
    "preferred qualifications",
    "benefits",
    "what we offer",
    "yêu cầu",
    "yêu cầu công việc",
    "kỹ năng",
    "quyền lợi",
}
EXPERIENCE_RANGE_PATTERN = re.compile(
    r"(?P<min>\d{1,2})\s*(?:-|–|—|to|đến)\s*(?P<max>\d{1,2})\s*\+?\s*(?P<unit>years?|yrs?|năm|months?|mos?|tháng)",
    re.IGNORECASE,
)
EXPERIENCE_SINGLE_PATTERN = re.compile(
    r"(?P<min>\d{1,2})\s*\+?\s*(?P<unit>years?|yrs?|năm|months?|mos?|tháng)(?:\s+(?:of\s+)?(?:experience|kinh nghiệm))?",
    re.IGNORECASE,
)
EDUCATION_LEVELS: tuple[tuple[JobDegree, tuple[str, ...]], ...] = (
    ("DOCTORATE", ("doctorate", "doctoral", "phd", "ph.d", "tiến sĩ")),
    ("MASTER", ("master", "m.sc", "msc", "mba", "thạc sĩ")),
    ("BACHELOR", ("bachelor", "b.sc", "bsc", "b.s.", "cử nhân", "kỹ sư", "đại học")),
    ("ASSOCIATE", ("associate", "cao đẳng")),
    (
        "HIGH_SCHOOL",
        ("high school", "secondary school", "trung học phổ thông", "trung học"),
    ),
)


@dataclass(frozen=True, slots=True)
class JobEvidence:
    source_field: JobSourceField
    text: str


@dataclass(frozen=True, slots=True)
class JobSkillRequirement:
    skill_id: str
    matched_text: str
    priority: JobPriority
    evidence: JobEvidence
    confidence: float


@dataclass(frozen=True, slots=True)
class JobExperienceRequirement:
    min_months: int
    max_months: int | None
    priority: JobPriority
    evidence: JobEvidence
    confidence: float


@dataclass(frozen=True, slots=True)
class JobEducationRequirement:
    minimum_degree: JobDegree
    raw_degree: str
    priority: JobPriority
    evidence: JobEvidence
    confidence: float


@dataclass(frozen=True, slots=True)
class JobTextRequirement:
    kind: JobTextKind
    text: str
    priority: JobPriority
    evidence: JobEvidence
    confidence: float


@dataclass(frozen=True, slots=True)
class JobIntelligenceResult:
    detected_language: str | None
    skills: list[JobSkillRequirement]
    experience: JobExperienceRequirement | None
    education: JobEducationRequirement | None
    text_requirements: list[JobTextRequirement]
    warnings: list[str]


def extract_job_intelligence(
    title: str,
    summary: str | None,
    description: str,
    requirements: str | None,
    responsibilities: str | None,
    skills: list[SkillDictionaryEntry],
    aliases: list[SkillAliasEntry],
) -> JobIntelligenceResult:
    sources = [
        ("TITLE", title),
        ("SUMMARY", summary or ""),
        ("DESCRIPTION", description),
        ("REQUIREMENTS", requirements or ""),
        ("RESPONSIBILITIES", responsibilities or ""),
    ]
    combined_text = "\n".join(value for _, value in sources if value.strip())
    skill_requirements = extract_skill_requirements(sources, skills, aliases)
    experience = extract_experience_requirement(sources)
    education = extract_education_requirement(sources)
    text_requirements = extract_text_requirements(sources, skills, aliases)
    detected_language = detect_resume_language(combined_text)
    warnings: list[str] = []
    if detected_language is None:
        warnings.append("LANGUAGE_UNDETERMINED")
    if (
        not skill_requirements
        and not experience
        and not education
        and not text_requirements
    ):
        warnings.append("REQUIREMENTS_NOT_FOUND")
    return JobIntelligenceResult(
        detected_language=detected_language,
        skills=skill_requirements,
        experience=experience,
        education=education,
        text_requirements=text_requirements,
        warnings=warnings,
    )


def extract_skill_requirements(
    sources: list[tuple[JobSourceField, str]],
    skills: list[SkillDictionaryEntry],
    aliases: list[SkillAliasEntry],
) -> list[JobSkillRequirement]:
    best: dict[str, JobSkillRequirement] = {}
    for source_field, value in sources:
        for raw_line in value.splitlines():
            line = clean_line(raw_line)
            if not line:
                continue
            priority = detect_priority(line)
            for match in extract_skill_dictionary_matches(line, skills, aliases):
                candidate = JobSkillRequirement(
                    skill_id=match.skill_id,
                    matched_text=match.matched_text,
                    priority=priority,
                    evidence=JobEvidence(source_field=source_field, text=line),
                    confidence=match.confidence,
                )
                current = best.get(match.skill_id)
                if current is None or requirement_rank(candidate) > requirement_rank(
                    current
                ):
                    best[match.skill_id] = candidate
    return list(best.values())


def extract_experience_requirement(
    sources: list[tuple[JobSourceField, str]],
) -> JobExperienceRequirement | None:
    candidates: list[JobExperienceRequirement] = []
    for source_field, value in sources:
        for raw_line in value.splitlines():
            line = clean_line(raw_line)
            if not line:
                continue
            match = EXPERIENCE_RANGE_PATTERN.search(line)
            if match:
                minimum = duration_to_months(
                    int(match.group("min")), match.group("unit")
                )
                maximum = duration_to_months(
                    int(match.group("max")), match.group("unit")
                )
            else:
                match = EXPERIENCE_SINGLE_PATTERN.search(line)
                if not match:
                    continue
                minimum = duration_to_months(
                    int(match.group("min")), match.group("unit")
                )
                maximum = None
            candidates.append(
                JobExperienceRequirement(
                    min_months=minimum,
                    max_months=maximum,
                    priority=detect_priority(line),
                    evidence=JobEvidence(source_field=source_field, text=line),
                    confidence=0.95
                    if "experience" in normalize_text(line)
                    or "kinh nghiệm" in normalize_text(line)
                    else 0.85,
                )
            )
    if not candidates:
        return None
    return max(
        candidates,
        key=lambda item: (
            priority_rank(item.priority),
            item.min_months,
            item.max_months or item.min_months,
        ),
    )


def extract_education_requirement(
    sources: list[tuple[JobSourceField, str]],
) -> JobEducationRequirement | None:
    candidates: list[tuple[int, JobEducationRequirement]] = []
    for source_field, value in sources:
        for raw_line in value.splitlines():
            line = clean_line(raw_line)
            normalized = normalize_text(line)
            if not line:
                continue
            for level_rank, (degree, markers) in enumerate(
                EDUCATION_LEVELS[::-1], start=1
            ):
                marker = next((item for item in markers if item in normalized), None)
                if marker is None:
                    continue
                candidates.append(
                    (
                        level_rank,
                        JobEducationRequirement(
                            minimum_degree=degree,
                            raw_degree=marker,
                            priority=detect_priority(line),
                            evidence=JobEvidence(source_field=source_field, text=line),
                            confidence=0.95,
                        ),
                    )
                )
                break
    if not candidates:
        return None
    return max(candidates, key=lambda item: (priority_rank(item[1].priority), item[0]))[
        1
    ]


def extract_text_requirements(
    sources: list[tuple[JobSourceField, str]],
    skills: list[SkillDictionaryEntry],
    aliases: list[SkillAliasEntry],
) -> list[JobTextRequirement]:
    values: list[JobTextRequirement] = []
    seen: set[tuple[JobTextKind, JobSourceField, str]] = set()
    for source_field, value in sources:
        responsibility_mode = source_field == "RESPONSIBILITIES"
        for raw_line in value.splitlines():
            line = clean_line(raw_line)
            if not line:
                continue
            heading = normalize_heading(line)
            if source_field == "DESCRIPTION" and heading in RESPONSIBILITY_HEADERS:
                responsibility_mode = True
                continue
            if source_field == "DESCRIPTION" and heading in RESPONSIBILITY_STOP_HEADERS:
                responsibility_mode = False
                continue
            if responsibility_mode:
                append_text_requirement(
                    values,
                    seen,
                    "RESPONSIBILITY",
                    source_field,
                    line,
                    "UNSPECIFIED",
                    0.95,
                )
                continue
            priority = detect_priority(line)
            if priority == "UNSPECIFIED" and source_field != "REQUIREMENTS":
                continue
            if EXPERIENCE_RANGE_PATTERN.search(
                line
            ) or EXPERIENCE_SINGLE_PATTERN.search(line):
                continue
            if education_degree_for_line(line) is not None:
                continue
            matches = extract_skill_dictionary_matches(line, skills, aliases)
            if matches:
                continue
            kind: JobTextKind = (
                "DOMAIN"
                if any(marker in normalize_text(line) for marker in DOMAIN_MARKERS)
                else "UNMAPPED"
            )
            append_text_requirement(
                values, seen, kind, source_field, line, priority, 0.75
            )
    return values


def append_text_requirement(
    values: list[JobTextRequirement],
    seen: set[tuple[JobTextKind, JobSourceField, str]],
    kind: JobTextKind,
    source_field: JobSourceField,
    text: str,
    priority: JobPriority,
    confidence: float,
) -> None:
    key = (kind, source_field, text)
    if key in seen:
        return
    seen.add(key)
    values.append(
        JobTextRequirement(
            kind=kind,
            text=text,
            priority=priority,
            evidence=JobEvidence(source_field=source_field, text=text),
            confidence=confidence,
        )
    )


def education_degree_for_line(line: str) -> JobDegree | None:
    normalized = normalize_text(line)
    for degree, markers in EDUCATION_LEVELS:
        if any(marker in normalized for marker in markers):
            return degree
    return None


def detect_priority(value: str) -> JobPriority:
    normalized = normalize_text(value)
    required = any(marker in normalized for marker in REQUIRED_MARKERS)
    preferred = any(marker in normalized for marker in PREFERRED_MARKERS)
    if required and not preferred:
        return "REQUIRED"
    if preferred and not required:
        return "PREFERRED"
    return "UNSPECIFIED"


def requirement_rank(value: JobSkillRequirement) -> tuple[int, float]:
    return priority_rank(value.priority), value.confidence


def priority_rank(value: JobPriority) -> int:
    return {"UNSPECIFIED": 0, "PREFERRED": 1, "REQUIRED": 2}[value]


def duration_to_months(value: int, unit: str) -> int:
    normalized = normalize_text(unit)
    return value * 12 if normalized in {"year", "years", "yr", "yrs", "năm"} else value


def clean_line(value: str) -> str:
    return re.sub(r"^[\s•●▪◦‣\-–—*]+", "", value).strip()


def normalize_heading(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value).strip().lower()
    return re.sub(r"[_\W]+", " ", normalized, flags=re.UNICODE).strip()


def normalize_text(value: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value).strip().lower())
