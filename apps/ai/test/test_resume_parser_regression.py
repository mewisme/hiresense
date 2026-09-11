from datetime import date
from io import BytesIO
from unittest import TestCase

from app.parsers.pdf_text import PdfTextExtractionError, extract_pdf_text
from app.parsers.resume_education import extract_resume_educations
from app.parsers.resume_experience import extract_resume_experiences
from app.parsers.resume_intelligence import (
    calculate_unique_experience_months,
    detect_resume_language,
    extract_resume_intelligence,
    segment_resume_sections,
)
from app.parsers.skill_dictionary import (
    SkillAliasEntry,
    SkillDictionaryEntry,
    extract_skill_dictionary_matches,
)

SKILLS = [
    SkillDictionaryEntry(
        id="typescript", name="TypeScript", normalized_name="typescript"
    ),
    SkillDictionaryEntry(id="nestjs", name="NestJS", normalized_name="nestjs"),
    SkillDictionaryEntry(
        id="postgresql", name="PostgreSQL", normalized_name="postgresql"
    ),
    SkillDictionaryEntry(id="docker", name="Docker", normalized_name="docker"),
]
ALIASES = [
    SkillAliasEntry(skill_id="typescript", alias="ts"),
    SkillAliasEntry(skill_id="nestjs", alias="nest js"),
    SkillAliasEntry(skill_id="postgresql", alias="postgres"),
]

CASES = [
    (
        "english-full",
        "WORK EXPERIENCE\nBackend Developer\nABC Corp\nJan 2023 - Present\n- Built APIs with NestJS and TypeScript.\n\nEDUCATION\nExample University\nBachelor of Science in Computer Science\n2018 - 2022",
        1,
        1,
        {"typescript", "nestjs"},
    ),
    (
        "vietnamese-full",
        "KINH NGHIỆM LÀM VIỆC\nLập trình viên Backend\nCông ty ABC\nTháng 1/2023 - Hiện tại\n- Sử dụng Postgres và Docker.\n\nHỌC VẤN\nĐại học Bách Khoa\nKỹ sư - Chuyên ngành Công nghệ thông tin\n2018 - 2023",
        1,
        1,
        {"postgresql", "docker"},
    ),
    (
        "multiple-jobs",
        "EXPERIENCE\nSoftware Engineer\nCompany A\nJan 2020 - Dec 2021\nBackend Developer\nCompany B\nJan 2022 - Present\nEDUCATION\nUniversity A\n2016 - 2020",
        2,
        1,
        set(),
    ),
    (
        "inline-job",
        "EXPERIENCE\nSoftware Engineer | Example Corp | Jun 2021 - Dec 2022\nEDUCATION\nExample University\n2017 - 2021",
        1,
        1,
        set(),
    ),
    (
        "year-only",
        "EXPERIENCE\nBackend Developer\nABC Corp\n2022 - 2024\nEDUCATION\nUniversity A\n2018 - 2022",
        1,
        1,
        set(),
    ),
    (
        "month-year",
        "EXPERIENCE\nBackend Developer\nABC Corp\n01/2022 - 08/2024\nEDUCATION\nUniversity A\n2018 - 2022",
        1,
        1,
        set(),
    ),
    (
        "no-experience",
        "EDUCATION\nExample University\nBachelor of Science in Computer Science\n2018 - 2022",
        0,
        1,
        set(),
    ),
    (
        "no-education",
        "EXPERIENCE\nBackend Developer\nABC Corp\n2022 - Present",
        1,
        0,
        set(),
    ),
    (
        "project-dates-ignored",
        "PROJECTS\nHireSense\n2024 - 2025\nBuilt with TypeScript.\nEDUCATION\nExample University\n2018 - 2022",
        0,
        1,
        {"typescript"},
    ),
    (
        "graduation-only",
        "EDUCATION\nExample University\nBachelor of Computer Science\nExpected Graduation: Jun 2027",
        0,
        1,
        set(),
    ),
    (
        "skill-aliases",
        "SKILLS\nTS, Nest JS, Postgres, Docker",
        0,
        0,
        {"typescript", "nestjs", "postgresql", "docker"},
    ),
    (
        "empty-structured-sections",
        "SUMMARY\nBackend engineer focused on distributed systems.",
        0,
        0,
        set(),
    ),
]


class ResumeParserRegressionTests(TestCase):
    def test_regression_cases(self):
        for (
            name,
            text,
            expected_experiences,
            expected_educations,
            expected_skills,
        ) in CASES:
            with self.subTest(name=name):
                experience = extract_resume_experiences(text, date(2026, 8, 18))
                education = extract_resume_educations(text)
                skills = extract_skill_dictionary_matches(text, SKILLS, ALIASES)

                self.assertEqual(len(experience.experiences), expected_experiences)
                self.assertEqual(len(education.educations), expected_educations)
                self.assertEqual({skill.skill_id for skill in skills}, expected_skills)

    def test_skill_boundaries(self):
        cases = [
            ("TypeScript.", {"typescript"}),
            ("Docker.", {"docker"}),
            ("NestJS, TypeScript, Docker.", {"nestjs", "typescript", "docker"}),
            ("next.js", set()),
            ("vue.js", set()),
        ]

        for text, expected in cases:
            with self.subTest(text=text):
                skills = extract_skill_dictionary_matches(text, SKILLS, ALIASES)
                self.assertEqual({skill.skill_id for skill in skills}, expected)

    def test_v2_sections_language_and_experience_evidence(self):
        text = "PROFILE\nBackend engineer\n\nKINH NGHIỆM LÀM VIỆC\nBackend Developer\nCompany A\nJan 2023 - Present\n- Built APIs.\n- Tối ưu PostgreSQL.\n\nSKILLS\nTypeScript"
        sections = segment_resume_sections(text)
        experience = extract_resume_experiences(text, date(2026, 8, 18))

        self.assertEqual(
            [section.code for section in sections], ["summary", "experience", "skills"]
        )
        self.assertEqual(detect_resume_language(text), "mixed")
        self.assertEqual(detect_resume_language(CASES[0][1]), "en")
        self.assertEqual(detect_resume_language(CASES[1][1]), "vi")
        self.assertEqual(
            experience.experiences[0].responsibilities,
            ["Built APIs.", "Tối ưu PostgreSQL."],
        )
        self.assertEqual(experience.experiences[0].raw_date_range, "Jan 2023 - Present")

    def test_unique_experience_months_merges_overlap(self):
        text = "EXPERIENCE\nSoftware Engineer\nCompany A\nJan 2020 - Dec 2021\nBackend Developer\nCompany B\nJul 2021 - Jun 2022\n"
        experience = extract_resume_experiences(text, date(2026, 8, 18))

        self.assertEqual(
            sum(item.experience_months for item in experience.experiences), 36
        )
        self.assertEqual(
            calculate_unique_experience_months(
                experience.experiences, date(2026, 8, 18)
            ),
            30,
        )

    def test_unique_experience_months_merges_concurrent_current_jobs(self):
        text = "EXPERIENCE\nBackend Engineer\nCompany A\nJan 2024 - Present\nPlatform Engineer\nCompany B\nJul 2025 - Present\n"
        reference_date = date(2026, 8, 18)
        experience = extract_resume_experiences(text, reference_date)

        self.assertEqual(len(experience.experiences), 2)
        self.assertTrue(all(item.is_current for item in experience.experiences))
        self.assertGreater(
            sum(item.experience_months for item in experience.experiences),
            calculate_unique_experience_months(experience.experiences, reference_date),
        )
        self.assertEqual(
            calculate_unique_experience_months(experience.experiences, reference_date),
            32,
        )

    def test_localized_vietnamese_degree_and_field(self):
        education = extract_resume_educations(CASES[1][1])

        self.assertEqual(len(education.educations), 1)
        self.assertEqual(education.educations[0].degree, "Kỹ sư")
        self.assertEqual(education.educations[0].field_of_study, "Công nghệ thông tin")
        self.assertEqual(education.educations[0].confidence, 0.95)

    def test_low_text_resume_returns_partial_warnings_without_inventing_structure(self):
        result = extract_resume_intelligence(
            "TypeScript", date(2026, 8, 18), SKILLS, ALIASES
        )

        self.assertEqual([section.code for section in result.sections], ["other"])
        self.assertEqual({skill.skill_id for skill in result.skills}, {"typescript"})
        self.assertEqual(result.experiences, [])
        self.assertEqual(result.educations, [])
        self.assertIsNone(result.detected_language)
        self.assertIn("EXPERIENCE_SECTION_NOT_FOUND", result.warnings)
        self.assertIn("EDUCATION_SECTION_NOT_FOUND", result.warnings)
        self.assertIn("LANGUAGE_UNDETERMINED", result.warnings)

    def test_malformed_pdf_returns_deterministic_error_category(self):
        with self.assertRaises(PdfTextExtractionError) as raised:
            extract_pdf_text(BytesIO(b"not-a-pdf"))

        self.assertEqual(raised.exception.code, "INVALID_PDF")
