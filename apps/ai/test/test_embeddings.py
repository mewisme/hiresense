import hashlib
import math
from unittest import IsolatedAsyncioTestCase, TestCase

from app.api.embeddings import create_embeddings
from app.api.embeddings import router as embeddings_router
from app.core.settings import EmbeddingSettings
from app.embeddings.base import EmbeddingProviderResult
from app.embeddings.profiles import EmbeddingProfileError, resolve_embedding_profile
from app.embeddings.runtime import (
    EmbeddingRuntime,
    EmbeddingRuntimeError,
    EmbeddingRuntimeState,
)
from app.schemas.embedding import EmbeddingRequest
from pydantic import ValidationError


def fake_settings(**overrides: object) -> EmbeddingSettings:
    values = {
        "enabled": True,
        "provider": "fake",
        "model": "test/fake-embeddings",
        "revision": "test-revision-1",
        "device": "cpu",
        "dtype": "float32",
        "batch_size": 4,
        "max_length": 128,
        "output_dimension": 8,
        "normalize": True,
    }
    values.update(overrides)
    return EmbeddingSettings(**values)


class EmbeddingProfileTests(TestCase):
    def test_bge_profile_uses_pinned_revision_and_dense_dimension(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(enabled=True, provider="fake")
        )

        self.assertEqual(profile.model, "BAAI/bge-m3")
        self.assertEqual(profile.revision, "e1f456861c4ba62db1cf7fc31093d04e66b5040f")
        self.assertEqual(profile.output_dimension, 1024)
        self.assertEqual(profile.max_length, 8192)
        self.assertEqual(profile.license_name, "MIT")
        self.assertFalse(profile.trust_remote_code)

    def test_bge_rejects_unsupported_dimension(self):
        with self.assertRaisesRegex(EmbeddingProfileError, "not supported"):
            resolve_embedding_profile(
                EmbeddingSettings(
                    enabled=True,
                    provider="fake",
                    output_dimension=768,
                )
            )

    def test_jina_requires_explicit_pinned_revision(self):
        with self.assertRaisesRegex(EmbeddingProfileError, "pinned revision"):
            resolve_embedding_profile(
                EmbeddingSettings(
                    enabled=True,
                    provider="fake",
                    model="jinaai/jina-embeddings-v3",
                )
            )

    def test_custom_model_requires_explicit_identity_and_limits(self):
        with self.assertRaisesRegex(EmbeddingProfileError, "pinned revision"):
            resolve_embedding_profile(
                EmbeddingSettings(
                    enabled=True,
                    provider="fake",
                    model="acme/custom-model",
                )
            )

    def test_embedding_request_rejects_empty_text(self):
        with self.assertRaises(ValidationError):
            EmbeddingRequest(texts=[""])


class EmbeddingRuntimeTests(IsolatedAsyncioTestCase):
    async def test_fake_runtime_is_deterministic_normalized_and_attributable(self):
        runtime = EmbeddingRuntime(fake_settings())
        texts = ["Python developer", "Kế toán tổng hợp"]

        first = await runtime.embed(texts, "retrieval_document")
        second = await runtime.embed(texts, "retrieval_document")

        self.assertEqual(runtime.state, EmbeddingRuntimeState.READY)
        self.assertEqual(first.vectors, second.vectors)
        self.assertEqual(first.config_hash, second.config_hash)
        self.assertEqual(
            first.input_hashes,
            [hashlib.sha256(text.encode("utf-8")).hexdigest() for text in texts],
        )
        self.assertTrue(all(len(vector) == 8 for vector in first.vectors))
        for vector in first.vectors:
            self.assertAlmostEqual(
                math.sqrt(sum(value * value for value in vector)), 1.0, places=6
            )

    async def test_task_identity_changes_fake_vector(self):
        runtime = EmbeddingRuntime(fake_settings())
        query = await runtime.embed(["backend engineer"], "retrieval_query")
        document = await runtime.embed(["backend engineer"], "retrieval_document")
        self.assertNotEqual(query.vectors[0], document.vectors[0])

    async def test_disabled_runtime_rejects_embedding_requests(self):
        runtime = EmbeddingRuntime(EmbeddingSettings(enabled=False))
        with self.assertRaisesRegex(EmbeddingRuntimeError, "disabled"):
            await runtime.embed(["text"], "generic")
        self.assertEqual(runtime.state, EmbeddingRuntimeState.DISABLED)
        self.assertTrue(runtime.is_ready())

    async def test_eager_uninitialized_runtime_is_not_ready(self):
        runtime = EmbeddingRuntime(fake_settings(eager_load=True))
        self.assertFalse(runtime.is_ready())
        self.assertEqual(
            runtime.readiness_error(),
            ("EMBEDDING_RUNTIME_LOADING", "Embedding runtime is loading"),
        )
        await runtime.initialize()
        self.assertTrue(runtime.is_ready())

    async def test_provider_dimension_mismatch_is_rejected(self):
        class BrokenProvider:
            def load(self) -> None:
                return None

            def encode(self, texts: list[str], **_: object) -> EmbeddingProviderResult:
                return EmbeddingProviderResult(vectors=[[0.1, 0.2] for _ in texts])

        runtime = EmbeddingRuntime(fake_settings())
        await runtime.initialize()
        runtime.provider = BrokenProvider()

        with self.assertRaisesRegex(EmbeddingRuntimeError, "dimension 2"):
            await runtime.embed(["text"], "generic")

    async def test_v2_endpoint_uses_camel_case_identity_contract(self):
        self.assertTrue(
            any(
                getattr(route, "path", None) == "/embeddings"
                for route in embeddings_router.routes
            )
        )
        runtime = EmbeddingRuntime(fake_settings())
        response = await create_embeddings(
            EmbeddingRequest(texts=["Financial analyst"], task="retrieval_document"),
            runtime,
        )
        serialized = response.model_dump(by_alias=True)

        self.assertEqual(serialized["profile"]["outputDimension"], 8)
        self.assertEqual(serialized["profile"]["model"], "test/fake-embeddings")
        self.assertEqual(serialized["task"], "retrieval_document")
        self.assertEqual(len(serialized["embeddings"][0]["inputHash"]), 64)
        self.assertEqual(len(serialized["embeddings"][0]["vector"]), 8)
