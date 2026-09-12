from dataclasses import replace
from unittest import IsolatedAsyncioTestCase

from app.core.settings import EmbeddingSettings
from app.embeddings.profiles import resolve_embedding_profile
from app.embeddings.runtime import EmbeddingRuntimeResult
from app.matching.semantic import match_semantic_evidence
from app.schemas.semantic_matching import SemanticMatchRequest
from pydantic import ValidationError


class StubRuntime:
    def __init__(
        self, query_vectors: list[list[float]], document_vectors: list[list[float]]
    ):
        dimension = len(query_vectors[0])
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="fake",
                model="test/semantic",
                revision="rev-1",
                device="cpu",
                dtype="float32",
                output_dimension=dimension,
                max_length=128,
            )
        )
        self.profile = replace(profile, normalize=True)
        self.query_vectors = query_vectors
        self.document_vectors = document_vectors
        self.calls: list[tuple[list[str], str]] = []

    async def embed(self, texts: list[str], task: str) -> EmbeddingRuntimeResult:
        self.calls.append((texts, task))
        vectors = (
            self.query_vectors if task == "retrieval_query" else self.document_vectors
        )
        return EmbeddingRuntimeResult(
            profile=self.profile,
            config_hash="a" * 64,
            input_hashes=[str(index).zfill(64) for index in range(len(texts))],
            vectors=vectors,
        )


class SemanticMatchingTests(IsolatedAsyncioTestCase):
    async def test_maps_best_evidence_to_match_partial_and_missing(self):
        runtime = StubRuntime(
            query_vectors=[[1, 0, 0], [0, 1, 0], [0, 0, 1]],
            document_vectors=[[1, 0, 0], [0, 0.7, -0.7], [-1, 0, 0]],
        )
        payload = SemanticMatchRequest.model_validate(
            {
                "requirements": [
                    {"id": "python", "text": "Python", "kind": "SKILL"},
                    {"id": "analysis", "text": "Financial analysis", "kind": "SKILL"},
                    {"id": "nursing", "text": "Nursing", "kind": "SKILL"},
                ],
                "evidence": [
                    {"id": "e-python", "text": "Python", "kind": "SKILL"},
                    {
                        "id": "e-analysis",
                        "text": "Phân tích tài chính",
                        "kind": "EXPERIENCE",
                    },
                    {
                        "id": "e-other",
                        "text": "Warehouse operations",
                        "kind": "RESPONSIBILITY",
                    },
                ],
                "matchedThreshold": 0.9,
                "partialThreshold": 0.65,
            }
        )

        response = await match_semantic_evidence(payload, runtime)  # type: ignore[arg-type]

        self.assertEqual(
            [item.status for item in response.results],
            ["MATCHED", "PARTIAL", "MISSING"],
        )
        self.assertAlmostEqual(response.results[0].similarity or 0, 1.0)
        self.assertEqual(response.results[0].normalized_score, 100)
        self.assertEqual(response.results[1].evidence.id, "e-analysis")
        self.assertEqual(runtime.calls[0][1], "retrieval_query")
        self.assertEqual(runtime.calls[1][1], "retrieval_document")

    async def test_skill_requirement_ignores_broad_section_evidence(self):
        runtime = StubRuntime(query_vectors=[[1, 0]], document_vectors=[])
        payload = SemanticMatchRequest.model_validate(
            {
                "requirements": [{"id": "go", "text": "Go", "kind": "SKILL"}],
                "evidence": [
                    {
                        "id": "summary",
                        "text": "Experienced software developer",
                        "kind": "SUMMARY",
                    }
                ],
                "matchedThreshold": 0.7,
                "partialThreshold": 0.6,
            }
        )

        response = await match_semantic_evidence(payload, runtime)  # type: ignore[arg-type]

        self.assertEqual(response.results[0].status, "UNKNOWN")
        self.assertIsNone(response.results[0].similarity)
        self.assertEqual(len(runtime.calls), 1)

    async def test_empty_compatible_evidence_is_unknown_not_missing(self):
        runtime = StubRuntime(query_vectors=[[1, 0]], document_vectors=[])
        payload = SemanticMatchRequest.model_validate(
            {
                "requirements": [
                    {"id": "accounting", "text": "Accounting", "kind": "SKILL"}
                ],
                "evidence": [],
                "matchedThreshold": 0.7,
                "partialThreshold": 0.6,
            }
        )

        response = await match_semantic_evidence(payload, runtime)  # type: ignore[arg-type]

        self.assertEqual(response.results[0].status, "UNKNOWN")
        self.assertIsNone(response.results[0].evidence)

    async def test_returns_model_and_threshold_identity(self):
        runtime = StubRuntime(query_vectors=[[1, 0]], document_vectors=[[1, 0]])
        payload = SemanticMatchRequest.model_validate(
            {
                "requirements": [{"id": "r", "text": "Kế toán", "kind": "DOMAIN"}],
                "evidence": [{"id": "e", "text": "Accounting", "kind": "EXPERIENCE"}],
                "matchedThreshold": 0.85,
                "partialThreshold": 0.7,
            }
        )

        response = await match_semantic_evidence(payload, runtime)  # type: ignore[arg-type]
        serialized = response.model_dump(by_alias=True)

        self.assertEqual(serialized["profile"]["model"], "test/semantic")
        self.assertEqual(serialized["profile"]["configHash"], "a" * 64)
        self.assertEqual(serialized["thresholds"], {"matched": 0.85, "partial": 0.7})

    async def test_rejects_duplicate_ids(self):
        with self.assertRaises(ValidationError):
            SemanticMatchRequest.model_validate(
                {
                    "requirements": [
                        {"id": "same", "text": "Python", "kind": "SKILL"},
                        {"id": "same", "text": "Go", "kind": "SKILL"},
                    ],
                    "evidence": [],
                    "matchedThreshold": 0.7,
                    "partialThreshold": 0.6,
                }
            )
