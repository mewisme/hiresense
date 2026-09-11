import re
import unicodedata
from dataclasses import dataclass
from datetime import date

from app.parsers.resume_education import ParsedEducation, extract_resume_educations
from app.parsers.resume_experience import ParsedExperience, extract_resume_experiences
from app.parsers.skill_dictionary import (
    SkillAliasEntry,
    SkillDictionaryEntry,
    SkillDictionaryMatch,
    extract_skill_dictionary_matches,
)

SECTION_HEADINGS = {
    "summary": "summary",
    "professional summary": "summary",
    "profile": "summary",
    "objective": "summary",
    "career objective": "summary",
    "mục tiêu nghề nghiệp": "summary",
    "giới thiệu": "summary",
    "experience": "experience",
    "work experience": "experience",
    "professional experience": "experience",
    "employment history": "experience",
    "work history": "experience",
    "kinh nghiệm": "experience",
    "kinh nghiệm làm việc": "experience",
    "quá trình công tác": "experience",
    "education": "education",
    "academic background": "education",
    "academic history": "education",
    "học vấn": "education",
    "giáo dục": "education",
    "trình độ học vấn": "education",
    "skills": "skills",
    "technical skills": "skills",
    "core skills": "skills",
    "kỹ năng": "skills",
    "projects": "projects",
    "personal projects": "projects",
    "dự án": "projects",
    "certifications": "certifications",
    "certificates": "certifications",
    "chứng chỉ": "certifications",
    "languages": "languages",
    "language": "languages",
    "ngôn ngữ": "languages",
    "awards": "awards",
    "achievements": "awards",
    "thành tích": "awards",
}
VIETNAMESE_MARKERS = (
    "kinh nghiệm",
    "học vấn",
    "kỹ năng",
    "công ty",
    "dự án",
    "chứng chỉ",
    "hiện tại",
    "tháng",
    "tốt nghiệp",
    "yêu cầu",
    "bắt buộc",
    "ưu tiên",
    "trách nhiệm",
    "mô tả công việc",
    "tối thiểu",
)
ENGLISH_MARKERS = (
    "experience",
    "education",
    "skills",
    "company",
    "projects",
    "certifications",
    "present",
    "graduation",
    "developer",
    "engineer",
    "requirements",
    "required",
    "preferred",
    "responsibilities",
    "job description",
    "minimum",
)
VIETNAMESE_CHARS = frozenset(
    "ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ"
)


@dataclass(frozen=True, slots=True)
class ResumeSection:
    code: str
    title: str | None
    text: str
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class ResumeIntelligenceResult:
    detected_language: str | None
    sections: list[ResumeSection]
    skills: list[SkillDictionaryMatch]
    experiences: list[ParsedExperience]
    educations: list[ParsedEducation]
    summed_experience_months: int
    unique_experience_months: int
    warnings: list[str]


def extract_resume_intelligence(
    text: str,
    reference_date: date,
    skills: list[SkillDictionaryEntry],
    aliases: list[SkillAliasEntry],
) -> ResumeIntelligenceResult:
    sections = segment_resume_sections(text)
    experiences = extract_resume_experiences(text, reference_date)
    educations = extract_resume_educations(text)
    skill_matches = extract_skill_dictionary_matches(text, skills, aliases)
    detected_language = detect_resume_language(text)
    warnings = [*experiences.warnings, *educations.warnings]
    if not sections:
        warnings.append("SECTIONS_NOT_FOUND")
    if detected_language is None:
        warnings.append("LANGUAGE_UNDETERMINED")

    return ResumeIntelligenceResult(
        detected_language=detected_language,
        sections=sections,
        skills=skill_matches,
        experiences=experiences.experiences,
        educations=educations.educations,
        summed_experience_months=sum(
            item.experience_months for item in experiences.experiences
        ),
        unique_experience_months=calculate_unique_experience_months(
            experiences.experiences, reference_date
        ),
        warnings=list(dict.fromkeys(warnings)),
    )


def segment_resume_sections(text: str) -> list[ResumeSection]:
    headings: list[tuple[int, int, str, str]] = []
    offset = 0

    for raw_line in text.splitlines(keepends=True):
        line = raw_line.rstrip("\r\n")
        code = SECTION_HEADINGS.get(normalize_heading(line))
        if code:
            headings.append((offset, len(raw_line), line.strip(), code))
        offset += len(raw_line)

    if not headings:
        stripped = text.strip()
        if not stripped:
            return []
        start = text.find(stripped)
        return [
            ResumeSection(
                code="other",
                title=None,
                text=stripped,
                start=start,
                end=start + len(stripped),
            )
        ]

    sections: list[ResumeSection] = []
    prefix = text[: headings[0][0]]
    if prefix.strip():
        start, end, value = trim_span(text, 0, headings[0][0])
        sections.append(
            ResumeSection(code="header", title=None, text=value, start=start, end=end)
        )

    for index, (heading_start, heading_length, title, code) in enumerate(headings):
        body_start = heading_start + heading_length
        body_end = headings[index + 1][0] if index + 1 < len(headings) else len(text)
        start, end, value = trim_span(text, body_start, body_end)
        sections.append(
            ResumeSection(code=code, title=title, text=value, start=start, end=end)
        )

    return sections


def calculate_unique_experience_months(
    experiences: list[ParsedExperience], reference_date: date
) -> int:
    intervals: list[tuple[int, int]] = []

    for item in experiences:
        end = reference_date if item.is_current else item.end_date
        if end is None or end < item.start_date:
            continue
        intervals.append((month_index(item.start_date), month_index(end)))

    if not intervals:
        return 0

    intervals.sort()
    total = 0
    current_start, current_end = intervals[0]

    for start, end in intervals[1:]:
        if start <= current_end + 1:
            current_end = max(current_end, end)
            continue
        total += current_end - current_start + 1
        current_start, current_end = start, end

    return total + current_end - current_start + 1


def detect_resume_language(text: str) -> str | None:
    normalized = normalize_text(text)
    vi_score = sum(marker in normalized for marker in VIETNAMESE_MARKERS)
    en_score = sum(marker in normalized for marker in ENGLISH_MARKERS)
    if any(char in VIETNAMESE_CHARS for char in normalized):
        vi_score += 2

    if vi_score >= 2 and en_score >= 2:
        return "mixed"
    if vi_score >= 2:
        return "vi"
    if en_score >= 2:
        return "en"
    return None


def trim_span(text: str, start: int, end: int) -> tuple[int, int, str]:
    raw = text[start:end]
    left = len(raw) - len(raw.lstrip())
    right = len(raw.rstrip())
    trimmed_start = start + left
    trimmed_end = start + right
    return trimmed_start, trimmed_end, text[trimmed_start:trimmed_end]


def month_index(value: date) -> int:
    return value.year * 12 + value.month - 1


def normalize_heading(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value).strip().lower()
    return re.sub(r"[_\W]+", " ", normalized, flags=re.UNICODE).strip()


def normalize_text(value: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value).strip().lower())
