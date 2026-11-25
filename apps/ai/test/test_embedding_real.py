import math
import os
from unittest import IsolatedAsyncioTestCase, skipUnless

from app.core.settings import EmbeddingSettings
from app.embeddings.runtime import EmbeddingRuntime


@skipUnless(
    os.getenv("AI_TEST_REAL_MODELS") == "1",
    "set AI_TEST_REAL_MODELS=1 to run real embedding integration tests",
)
class RealEmbeddingIntegrationTests(IsolatedAsyncioTestCase):
    async def test_configured_model_returns_normalized_multilingual_vectors(self):
        runtime = EmbeddingRuntime(EmbeddingSettings(enabled=True, eager_load=False))
        try:
            result = await runtime.embed(
                [
                    "Backend engineer experienced with PostgreSQL and distributed systems.",
                    "Kỹ sư backend có kinh nghiệm PostgreSQL và hệ thống phân tán.",
                ],
                "retrieval_document",
            )
        finally:
            await runtime.aclose()

        self.assertEqual(len(result.vectors), 2)
        self.assertEqual(len(result.vectors[0]), result.profile.output_dimension)
        self.assertEqual(len(result.vectors[1]), result.profile.output_dimension)
        self.assertTrue(result.profile.revision)
        if result.profile.normalize:
            for vector in result.vectors:
                norm = math.sqrt(sum(value * value for value in vector))
                self.assertAlmostEqual(norm, 1.0, places=4)
