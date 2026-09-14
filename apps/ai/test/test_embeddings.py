import hashlib
import math
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import MagicMock, patch

from app.api.embeddings import create_embeddings, get_embedding_profile
from app.api.embeddings import router as embeddings_router
from app.core.metrics import AiMetrics
from app.core.settings import EmbeddingSettings
from app.embeddings.base import EmbeddingProviderResult
from app.embeddings.profiles import EmbeddingProfileError, resolve_embedding_profile
from app.embeddings.runtime import (
    EmbeddingRuntime,
    EmbeddingRuntimeError,
    EmbeddingRuntimeState,
)
from app.embeddings.sentence_transformers_provider import (
    SentenceTransformersEmbeddingProvider,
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

    def test_jina_requires_explicit_license_acknowledgement(self):
        with self.assertRaisesRegex(EmbeddingProfileError, "license acknowledgement"):
            resolve_embedding_profile(
                EmbeddingSettings(
                    enabled=True,
                    provider="fake",
                    model="jinaai/jina-embeddings-v3",
                )
            )

    def test_jina_maps_retrieval_prompts_when_license_is_acknowledged(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="fake",
                model="jinaai/jina-embeddings-v3",
                output_dimension=512,
                allow_restricted_license=True,
            )
        )
        self.assertEqual(profile.output_dimension, 512)
        self.assertEqual(profile.query_prompt_name, "retrieval.query")
        self.assertEqual(profile.document_prompt_name, "retrieval.passage")
        self.assertTrue(profile.trust_remote_code)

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

    async def test_runtime_metrics_distinguish_lazy_ready_from_warm_model(self):
        metrics = AiMetrics()
        runtime = EmbeddingRuntime(fake_settings(), metrics=metrics)

        initial = metrics.render().decode("utf-8")
        self.assertIn("hiresense_ai_embedding_runtime_ready 1.0", initial)
        self.assertIn("hiresense_ai_embedding_model_loaded 0.0", initial)

        await runtime.initialize()

        warm = metrics.render().decode("utf-8")
        self.assertIn("hiresense_ai_embedding_runtime_ready 1.0", warm)
        self.assertIn("hiresense_ai_embedding_model_loaded 1.0", warm)
        self.assertIn(
            'hiresense_ai_embedding_model_load_duration_seconds_count{result="success"} 1.0',
            warm,
        )

    async def test_failed_model_load_can_recover_on_a_later_retry(self):
        metrics = AiMetrics()
        runtime = EmbeddingRuntime(fake_settings(), metrics=metrics)
        failed_provider = MagicMock()
        failed_provider.load.side_effect = RuntimeError("cache read failed")
        recovered_provider = MagicMock()

        with patch.object(
            runtime,
            "_create_provider",
            side_effect=[failed_provider, recovered_provider],
        ):
            with self.assertRaisesRegex(
                EmbeddingRuntimeError, "Embedding model failed to load"
            ):
                await runtime.initialize()
            self.assertEqual(runtime.state, EmbeddingRuntimeState.FAILED)
            self.assertFalse(runtime.is_ready())

            await runtime.initialize()

        self.assertEqual(runtime.state, EmbeddingRuntimeState.READY)
        self.assertIs(runtime.provider, recovered_provider)
        output = metrics.render().decode("utf-8")
        self.assertIn(
            'hiresense_ai_embedding_model_load_duration_seconds_count{result="failure"} 1.0',
            output,
        )
        self.assertIn(
            'hiresense_ai_embedding_model_load_duration_seconds_count{result="success"} 1.0',
            output,
        )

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

    async def test_profile_endpoint_resolves_identity_without_loading_model(self):
        runtime = EmbeddingRuntime(fake_settings())

        response = await get_embedding_profile(runtime)
        serialized = response.model_dump(by_alias=True)

        self.assertEqual(runtime.state, EmbeddingRuntimeState.UNINITIALIZED)
        self.assertIsNone(runtime.provider)
        self.assertEqual(serialized["model"], "test/fake-embeddings")
        self.assertEqual(serialized["outputDimension"], 8)
        self.assertEqual(len(serialized["configHash"]), 64)
        self.assertTrue(
            any(
                getattr(route, "path", None) == "/embeddings/profile"
                for route in embeddings_router.routes
            )
        )


class SentenceTransformersProviderTests(TestCase):
    def test_load_and_encode_use_resolved_runtime_configuration(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="sentence-transformers",
                model="acme/custom-model",
                revision="rev-123",
                device="cpu",
                dtype="float32",
                max_length=256,
                output_dimension=4,
                normalize=True,
            )
        )
        model = MagicMock()
        model.encode.return_value = [[0.1, 0.2, 0.3, 0.4]]

        with (
            patch(
                "huggingface_hub.snapshot_download", return_value="snapshot-path"
            ) as snapshot,
            patch(
                "sentence_transformers.SentenceTransformer", return_value=model
            ) as factory,
        ):
            provider = SentenceTransformersEmbeddingProvider(profile)
            provider.load()
            result = provider.encode(
                ["Financial analyst"],
                task="generic",
                batch_size=3,
                max_length=128,
                output_dimension=4,
                normalize=True,
            )

        snapshot.assert_called_once_with(
            repo_id="acme/custom-model",
            revision="rev-123",
            cache_dir=profile.model_cache_dir,
            local_files_only=True,
        )
        factory.assert_called_once()
        kwargs = factory.call_args.kwargs
        self.assertEqual(factory.call_args.args, ("snapshot-path",))
        self.assertEqual(kwargs["device"], "cpu")
        self.assertTrue(kwargs["local_files_only"])
        self.assertEqual(kwargs["truncate_dim"], 4)
        self.assertEqual(kwargs["model_kwargs"]["dtype"].__str__(), "torch.float32")
        self.assertEqual(model.max_seq_length, 128)
        model.encode.assert_called_once_with(
            ["Financial analyst"],
            batch_size=3,
            show_progress_bar=False,
            convert_to_numpy=True,
            convert_to_tensor=False,
            normalize_embeddings=True,
            truncate_dim=4,
        )
        self.assertEqual(result.vectors, [[0.1, 0.2, 0.3, 0.4]])

    def test_load_downloads_only_when_local_cache_is_missing(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="sentence-transformers",
                model="acme/custom-model",
                revision="rev-123",
                device="cpu",
                max_length=256,
                output_dimension=4,
            )
        )
        model = MagicMock()

        from huggingface_hub.errors import LocalEntryNotFoundError

        with (
            patch(
                "huggingface_hub.snapshot_download",
                side_effect=[
                    LocalEntryNotFoundError("model is not cached"),
                    "snapshot-path",
                ],
            ) as snapshot,
            patch(
                "sentence_transformers.SentenceTransformer", return_value=model
            ) as factory,
        ):
            provider = SentenceTransformersEmbeddingProvider(profile)
            provider.load()

        self.assertEqual(snapshot.call_count, 2)
        self.assertTrue(snapshot.call_args_list[0].kwargs["local_files_only"])
        self.assertFalse(snapshot.call_args_list[1].kwargs["local_files_only"])
        factory.assert_called_once_with(
            "snapshot-path",
            device="cpu",
            cache_folder=profile.model_cache_dir,
            trust_remote_code=False,
            local_files_only=True,
            model_kwargs=None,
            truncate_dim=4,
        )
        self.assertIs(provider.model, model)

    def test_jina_retrieval_task_uses_task_adapter_and_prompt(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="sentence-transformers",
                model="jinaai/jina-embeddings-v3",
                revision="ab036b023d30b4d1138c4c3bfa9f0c445ab455d6",
                device="cpu",
                output_dimension=512,
                allow_restricted_license=True,
            )
        )
        provider = SentenceTransformersEmbeddingProvider(profile)
        model = MagicMock()
        model.encode.return_value = [[0.1]]
        provider.model = model

        provider.encode(
            ["Ứng viên kế toán"],
            task="retrieval_query",
            batch_size=1,
            max_length=512,
            output_dimension=512,
            normalize=True,
        )

        self.assertEqual(
            model.encode.call_args.kwargs["prompt_name"], "retrieval.query"
        )
        self.assertEqual(model.encode.call_args.kwargs["task"], "retrieval.query")

    def test_explicit_cuda_device_fails_when_cuda_is_unavailable(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="sentence-transformers",
                model="acme/custom-model",
                revision="rev-123",
                device="cuda",
                max_length=128,
                output_dimension=4,
            )
        )
        provider = SentenceTransformersEmbeddingProvider(profile)

        with (
            patch("torch.cuda.is_available", return_value=False),
            self.assertRaisesRegex(RuntimeError, "CUDA is unavailable"),
        ):
            provider.load()
