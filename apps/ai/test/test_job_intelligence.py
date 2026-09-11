from unittest import TestCase

from app.api.job_intelligence import extract_intelligence
from app.api.job_intelligence import router as job_intelligence_router
from app.parsers.job_intelligence import extract_job_intelligence
from app.parsers.skill_dictionary import SkillAliasEntry, SkillDictionaryEntry
from app.schemas.job_intelligence import JobIntelligenceRequest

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
ALIASES = [SkillAliasEntry(skill_id="nestjs", alias="nest js")]


class JobIntelligenceTests(TestCase):
    def test_english_required_preferred_and_unknown_requirements(self):
        result = extract_job_intelligence(
            "Backend Engineer",
            "Build reliable APIs for our product.",
            """Requirements
- Must have TypeScript and PostgreSQL
- Nice to have Docker
- 3+ years of experience
- Bachelor's degree in Computer Science
- Must understand QuantumFoobar orchestration
Responsibilities
- Build and operate backend APIs
- Review production incidents
""",
            None,
            None,
            SKILLS,
            ALIASES,
        )

        priorities = {item.skill_id: item.priority for item in result.skills}
        self.assertEqual(priorities["typescript"], "REQUIRED")
        self.assertEqual(priorities["postgresql"], "REQUIRED")
        self.assertEqual(priorities["docker"], "PREFERRED")
        self.assertEqual(
            result.experience.min_months if result.experience else None, 36
        )
        self.assertEqual(
            result.education.minimum_degree if result.education else None, "BACHELOR"
        )
        self.assertEqual(result.detected_language, "en")
        self.assertTrue(
            any(
                item.kind == "UNMAPPED" and "QuantumFoobar" in item.text
                for item in result.text_requirements
            )
        )
        self.assertEqual(
            [
                item.text
                for item in result.text_requirements
                if item.kind == "RESPONSIBILITY"
            ],
            ["Build and operate backend APIs", "Review production incidents"],
        )

    def test_vietnamese_alias_experience_and_education(self):
        result = extract_job_intelligence(
            "Lập trình viên Backend",
            None,
            """YÊU CẦU
- Bắt buộc: Nest JS
- Ưu tiên Docker
- Tối thiểu 2 năm kinh nghiệm
- Tốt nghiệp Đại học chuyên ngành Công nghệ thông tin
TRÁCH NHIỆM
- Xây dựng API và xử lý sự cố sản xuất
""",
            None,
            None,
            SKILLS,
            ALIASES,
        )

        priorities = {item.skill_id: item.priority for item in result.skills}
        self.assertEqual(priorities["nestjs"], "REQUIRED")
        self.assertEqual(priorities["docker"], "PREFERRED")
        self.assertEqual(
            result.experience.min_months if result.experience else None, 24
        )
        self.assertEqual(
            result.education.minimum_degree if result.education else None, "BACHELOR"
        )
        self.assertEqual(result.detected_language, "vi")

    def test_mixed_language_detection(self):
        result = extract_job_intelligence(
            "Backend Engineer",
            None,
            "Requirements\n- Must have TypeScript\n- Ưu tiên Docker\nTrách nhiệm\n- Xây dựng backend services",
            None,
            None,
            SKILLS,
            ALIASES,
        )
        self.assertEqual(result.detected_language, "mixed")

    def test_dedicated_requirements_source_preserves_unmapped_evidence(self):
        result = extract_job_intelligence(
            "Backend Engineer",
            None,
            "Build backend systems.",
            "TypeScript\nQuantumFoobar orchestration",
            None,
            SKILLS,
            ALIASES,
        )

        skill = next(item for item in result.skills if item.skill_id == "typescript")
        self.assertEqual(skill.evidence.source_field, "REQUIREMENTS")
        self.assertEqual(skill.priority, "UNSPECIFIED")
        self.assertTrue(
            any(
                item.kind == "UNMAPPED"
                and item.text == "QuantumFoobar orchestration"
                and item.evidence.source_field == "REQUIREMENTS"
                for item in result.text_requirements
            )
        )

    def test_v2_endpoint_uses_camel_case_contract(self):
        self.assertTrue(
            any(
                getattr(route, "path", None) == "/job/intelligence"
                for route in job_intelligence_router.routes
            )
        )
        payload = extract_intelligence(
            JobIntelligenceRequest.model_validate(
                {
                    "title": "Backend Engineer",
                    "description": "Must have TypeScript. 2+ years of experience.",
                    "requirements": "TypeScript",
                    "skills": [
                        {
                            "id": "typescript",
                            "name": "TypeScript",
                            "normalizedName": "typescript",
                        }
                    ],
                    "aliases": [],
                }
            )
        )

        serialized = payload.model_dump(by_alias=True)
        self.assertEqual(serialized["version"], "1")
        self.assertEqual(serialized["skills"][0]["skillId"], "typescript")
        self.assertEqual(serialized["experience"]["minMonths"], 24)
        self.assertEqual(
            serialized["skills"][0]["evidence"]["sourceField"], "DESCRIPTION"
        )
