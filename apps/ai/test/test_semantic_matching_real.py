import os
from unittest import IsolatedAsyncioTestCase, skipUnless

from app.core.settings import EmbeddingSettings
from app.embeddings.runtime import EmbeddingRuntime
from app.matching.semantic import match_semantic_evidence
from app.schemas.semantic_matching import SemanticMatchRequest


@skipUnless(
    os.getenv("HIRESENSE_REAL_MODEL_TESTS") == "1",
    "set HIRESENSE_REAL_MODEL_TESTS=1 to run real semantic matching integration tests",
)
class RealSemanticMatchingIntegrationTests(IsolatedAsyncioTestCase):
    async def test_bge_m3_multilingual_matches_and_generic_false_positive_guard(self):
        runtime = EmbeddingRuntime(
            EmbeddingSettings(enabled=True, device="cpu", eager_load=False)
        )
        positive = await match_semantic_evidence(
            SemanticMatchRequest.model_validate(
                {
                    "requirements": [
                        {
                            "id": "finance",
                            "text": "Financial analysis",
                            "kind": "SKILL",
                        },
                        {
                            "id": "kubernetes",
                            "text": "Kubernetes cluster administration",
                            "kind": "SKILL",
                        },
                        {
                            "id": "postgres",
                            "text": "PostgreSQL query optimization",
                            "kind": "SKILL",
                        },
                    ],
                    "evidence": [
                        {
                            "id": "finance-vi",
                            "text": "Phân tích báo cáo tài chính và đánh giá hiệu quả kinh doanh hàng tháng.",
                            "kind": "EXPERIENCE",
                        },
                        {
                            "id": "kubernetes-vi",
                            "text": "Vận hành cụm Kubernetes trong môi trường production.",
                            "kind": "RESPONSIBILITY",
                        },
                        {
                            "id": "postgres-en",
                            "text": "Optimized PostgreSQL queries, indexes, and execution plans.",
                            "kind": "EXPERIENCE",
                        },
                        {
                            "id": "generic",
                            "text": "General software development and collaboration across engineering teams.",
                            "kind": "EXPERIENCE",
                        },
                        {
                            "id": "unrelated",
                            "text": "Managed retail inventory and customer service operations.",
                            "kind": "EXPERIENCE",
                        },
                    ],
                    "matchedThreshold": 0.7,
                    "partialThreshold": 0.6,
                }
            ),
            runtime,
        )
        by_id = {item.requirement_id: item for item in positive.results}

        self.assertEqual(by_id["finance"].status, "MATCHED")
        self.assertEqual(by_id["finance"].evidence.id, "finance-vi")
        self.assertGreaterEqual(by_id["finance"].similarity or 0, 0.7)
        self.assertEqual(by_id["kubernetes"].status, "MATCHED")
        self.assertEqual(by_id["kubernetes"].evidence.id, "kubernetes-vi")
        self.assertGreaterEqual(by_id["kubernetes"].similarity or 0, 0.7)
        self.assertEqual(by_id["postgres"].status, "MATCHED")
        self.assertEqual(by_id["postgres"].evidence.id, "postgres-en")
        self.assertGreaterEqual(by_id["postgres"].similarity or 0, 0.8)

        negative = await match_semantic_evidence(
            SemanticMatchRequest.model_validate(
                {
                    "requirements": [
                        {
                            "id": "postgres",
                            "text": "PostgreSQL query optimization",
                            "kind": "SKILL",
                        }
                    ],
                    "evidence": [
                        {
                            "id": "generic",
                            "text": "General software development and collaboration across engineering teams.",
                            "kind": "EXPERIENCE",
                        },
                        {
                            "id": "unrelated",
                            "text": "Managed retail inventory and customer service operations.",
                            "kind": "EXPERIENCE",
                        },
                    ],
                    "matchedThreshold": 0.7,
                    "partialThreshold": 0.6,
                }
            ),
            runtime,
        )
        negative_result = negative.results[0]

        self.assertEqual(negative_result.status, "MISSING")
        self.assertLess(negative_result.similarity or 1, 0.6)
        self.assertGreater(
            (by_id["postgres"].similarity or 0) - (negative_result.similarity or 0),
            0.25,
        )

        paraphrase = await match_semantic_evidence(
            SemanticMatchRequest.model_validate(
                {
                    "requirements": [
                        {
                            "id": "rest-api",
                            "text": "REST API development",
                            "kind": "SKILL",
                        }
                    ],
                    "evidence": [
                        {
                            "id": "restful-services",
                            "text": "Built RESTful web services for partner integrations.",
                            "kind": "EXPERIENCE",
                        }
                    ],
                    "matchedThreshold": 0.7,
                    "partialThreshold": 0.6,
                }
            ),
            runtime,
        )
        paraphrase_result = paraphrase.results[0]

        self.assertEqual(paraphrase_result.status, "PARTIAL")
        self.assertEqual(paraphrase_result.evidence.id, "restful-services")
        self.assertGreaterEqual(paraphrase_result.similarity or 0, 0.6)
        self.assertLess(paraphrase_result.similarity or 1, 0.7)
