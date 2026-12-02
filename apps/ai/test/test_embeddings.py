import asyncio
import hashlib
import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import AsyncMock, MagicMock, patch

from app.api.embeddings import create_embeddings, get_embedding_profile
from app.api.embeddings import router as embeddings_router
from app.core.metrics import AiMetrics
from app.core.settings import EmbeddingSettings
from app.embeddings.base import EmbeddingProviderResult
from app.embeddings.fake import FakeEmbeddingProvider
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
from fastapi import HTTPException
from pydantic import ValidationError

_AMBIENT_ENV = None


def setUpModule():
    # Tests must not inherit the operator's AI_EMBEDDING_* configuration.
    global _AMBIENT_ENV
    _AMBIENT_ENV = patch.dict(
        "os.environ",
        {
            k: v
            for k, v in os.environ.items()
            if not k.upper().startswith("AI_EMBEDDING_")
        },
        clear=True,
    )
    _AMBIENT_ENV.start()


def tearDownModule():
    _AMBIENT_ENV.stop()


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
    def test_scoped_environment_configures_embedding_runtime(self):
        with patch.dict(
            "os.environ",
            {
                "AI_EMBEDDING_ENABLED": "true",
                "AI_EMBEDDING_PROVIDER": "fake",
                "AI_EMBEDDING_DEVICE": "cpu",
                "AI_EMBEDDING_BATCH_SIZE": "3",
                "AI_EMBEDDING_REVISION": "configured-revision",
            },
            clear=True,
        ):
            runtime = EmbeddingRuntime(EmbeddingSettings())
        profile, _ = runtime.describe_profile()
        self.assertEqual(runtime.state, EmbeddingRuntimeState.UNINITIALIZED)
        self.assertEqual(profile.provider, "fake")
        self.assertEqual(profile.device, "cpu")
        self.assertEqual(profile.batch_size, 3)
        self.assertEqual(profile.revision, "configured-revision")
        self.assertEqual(profile.model, "BAAI/bge-m3")

    def test_legacy_environment_does_not_configure_embeddings(self):
        with patch.dict(
            "os.environ",
            {"EMBEDDING_ENABLED": "true", "EMBEDDING_DEVICE": "cpu"},
            clear=True,
        ):
            settings = EmbeddingSettings()
        self.assertFalse(settings.enabled)
        self.assertEqual(settings.device, "cuda")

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

    def test_default_device_is_cuda(self):
        settings = EmbeddingSettings()
        self.assertEqual(settings.device, "cuda")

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

    async def test_loaded_profile_records_actual_dtype_and_cpu_fallback_before_hashing(
        self,
    ):
        class LoadedProvider(FakeEmbeddingProvider):
            device = "cpu"
            dtype = "float32"

        runtime = EmbeddingRuntime(fake_settings(device="cuda", dtype="auto"))
        _, configured_hash = runtime.describe_profile()
        with patch.object(runtime, "_create_provider", return_value=LoadedProvider()):
            await runtime.initialize()
        profile, actual_hash = runtime.describe_profile()
        self.assertEqual((profile.device, profile.dtype), ("cpu", "float32"))
        self.assertNotEqual(configured_hash, actual_hash)
        result = await runtime.embed(["source-backed context"], "retrieval_query")
        self.assertEqual(result.config_hash, actual_hash)
        self.assertEqual(
            (result.profile.device, result.profile.dtype), ("cpu", "float32")
        )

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
        request = SimpleNamespace(is_disconnected=AsyncMock(return_value=False))
        response = await create_embeddings(
            EmbeddingRequest(texts=["Financial analyst"], task="retrieval_document"),
            request,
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

    async def test_profile_endpoint_opt_in_initializes_before_identity(self):
        runtime = EmbeddingRuntime(fake_settings())
        response = await get_embedding_profile(runtime, initialize=True)
        self.assertEqual(runtime.state, EmbeddingRuntimeState.READY)
        self.assertIsNotNone(runtime.provider)
        self.assertEqual(response, await get_embedding_profile(runtime))

    async def test_profile_initialization_failure_uses_safe_endpoint_error(self):
        runtime = EmbeddingRuntime(fake_settings())
        provider = MagicMock()
        provider.load.side_effect = RuntimeError("private model cache detail")
        with (
            patch.object(runtime, "_create_provider", return_value=provider),
            self.assertRaises(HTTPException) as caught,
        ):
            await get_embedding_profile(runtime, initialize=True)
        self.assertEqual(caught.exception.status_code, 503)
        self.assertEqual(caught.exception.detail["code"], "EMBEDDING_MODEL_LOAD_FAILED")
        self.assertNotIn("private model cache detail", str(caught.exception.detail))

    async def test_cancelled_initializer_leaves_one_owned_load_shared_by_next_waiter(
        self,
    ):
        started, release = threading.Event(), threading.Event()
        loads: list[int] = []

        class GatedProvider(FakeEmbeddingProvider):
            def load(self) -> None:
                loads.append(1)
                started.set()
                if not release.wait(5):
                    raise RuntimeError("test load gate expired")

        metrics = AiMetrics()
        runtime = EmbeddingRuntime(fake_settings(), metrics=metrics)
        with patch.object(
            runtime, "_create_provider", side_effect=lambda _profile: GatedProvider()
        ) as create:
            first = asyncio.create_task(runtime.initialize())
            second = None
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 3))
                owned = runtime._initialization_task
                first.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await first
                self.assertEqual(runtime.state, EmbeddingRuntimeState.LOADING)
                self.assertFalse(owned.done())
                second = asyncio.create_task(runtime.initialize())
                await asyncio.sleep(0.02)
                self.assertFalse(second.done())
                self.assertIs(runtime._initialization_task, owned)
            finally:
                release.set()
            await second

        self.assertEqual(loads, [1])
        self.assertEqual(create.call_count, 1)
        self.assertEqual(runtime.state, EmbeddingRuntimeState.READY)
        self.assertIsNotNone(runtime.provider)
        output = metrics.render().decode("utf-8")
        self.assertIn(
            'hiresense_ai_embedding_model_load_duration_seconds_count{result="success"} 1.0',
            output,
        )
        self.assertNotIn('result="failure"} 1.0', output)

    async def test_failing_owned_load_reports_failure_to_every_waiter(self):
        started, release = threading.Event(), threading.Event()
        loads: list[int] = []

        class FailingProvider(FakeEmbeddingProvider):
            def load(self) -> None:
                loads.append(1)
                started.set()
                release.wait(5)
                raise RuntimeError("PRIVATE CV TEXT in model error")

        metrics = AiMetrics()
        runtime = EmbeddingRuntime(fake_settings(), metrics=metrics)
        with patch.object(
            runtime, "_create_provider", side_effect=lambda _profile: FailingProvider()
        ):
            waiters = [asyncio.create_task(runtime.initialize()) for _ in range(2)]
            self.assertTrue(await asyncio.to_thread(started.wait, 3))
            release.set()
            results = await asyncio.gather(*waiters, return_exceptions=True)

        self.assertEqual(loads, [1])
        for result in results:
            self.assertIsInstance(result, EmbeddingRuntimeError)
            self.assertEqual(result.code, "EMBEDDING_MODEL_LOAD_FAILED")
            self.assertEqual(result.message, "Embedding model failed to load")
        self.assertEqual(runtime.state, EmbeddingRuntimeState.FAILED)
        self.assertFalse(runtime.is_ready())
        self.assertIsNone(runtime.provider)
        self.assertNotIn("PRIVATE", runtime.failure)
        self.assertNotIn("PRIVATE", runtime.readiness_error()[1])
        output = metrics.render().decode("utf-8")
        self.assertIn(
            'hiresense_ai_embedding_model_load_duration_seconds_count{result="failure"} 1.0',
            output,
        )
        self.assertNotIn('result="success"} 1.0', output)

    async def test_inference_failure_message_never_echoes_provider_error(self):
        class LeakyProvider:
            def load(self) -> None:
                return None

            def encode(self, texts, **_):
                raise RuntimeError("PRIVATE CV TEXT in inference error")

        runtime = EmbeddingRuntime(fake_settings())
        await runtime.initialize()
        runtime.provider = LeakyProvider()
        with self.assertRaises(EmbeddingRuntimeError) as caught:
            await runtime.embed(["text"], "generic")
        self.assertEqual(caught.exception.code, "EMBEDDING_INFERENCE_FAILED")
        self.assertNotIn("PRIVATE", caught.exception.message)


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

    def test_cuda_device_falls_back_to_cpu_when_cuda_is_unavailable(self):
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
        model = MagicMock()

        with (
            patch("torch.cuda.is_available", return_value=False),
            patch("huggingface_hub.snapshot_download", return_value="snapshot-path"),
            patch(
                "sentence_transformers.SentenceTransformer", return_value=model
            ) as factory,
        ):
            provider.load()

        self.assertEqual(provider.device, "cpu")
        self.assertEqual(factory.call_args.kwargs["device"], "cpu")

    def test_cuda_device_falls_back_to_cpu_when_cuda_load_fails(self):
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
        model = MagicMock()

        def mock_factory(*args, **kwargs):
            if kwargs.get("device") == "cuda":
                raise RuntimeError("CUDA out of memory")
            return model

        with (
            patch("torch.cuda.is_available", return_value=True),
            patch("torch.cuda.empty_cache") as empty_cache,
            patch("huggingface_hub.snapshot_download", return_value="snapshot-path"),
            patch(
                "sentence_transformers.SentenceTransformer", side_effect=mock_factory
            ) as factory,
        ):
            provider.load()

        self.assertEqual(provider.device, "cpu")
        self.assertEqual(factory.call_count, 2)
        empty_cache.assert_called_once()

    def test_cuda_device_uses_cuda_when_available(self):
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
        model = MagicMock()

        with (
            patch("torch.cuda.is_available", return_value=True),
            patch("huggingface_hub.snapshot_download", return_value="snapshot-path"),
            patch(
                "sentence_transformers.SentenceTransformer", return_value=model
            ) as factory,
        ):
            provider.load()

        self.assertEqual(provider.device, "cuda")
        self.assertEqual(factory.call_args.kwargs["device"], "cuda")

    def test_cuda_inference_falls_back_to_cpu_on_cuda_error(self):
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
        provider.device = "cuda"
        cpu_model = MagicMock()
        cpu_model.encode.return_value = [[0.5, 0.6, 0.7, 0.8]]
        cuda_model = MagicMock()
        cuda_model.encode.side_effect = RuntimeError("CUDA error: out of memory")
        cuda_model.to.return_value = cpu_model
        provider.model = cuda_model

        with (
            patch("torch.cuda.is_available", return_value=True),
            patch("torch.cuda.empty_cache") as empty_cache,
        ):
            result = provider.encode(
                ["test text"],
                task="generic",
                batch_size=1,
                max_length=128,
                output_dimension=4,
                normalize=True,
            )

        self.assertEqual(provider.device, "cpu")
        cuda_model.to.assert_called_once_with("cpu")
        empty_cache.assert_called_once()
        self.assertEqual(result.vectors, [[0.5, 0.6, 0.7, 0.8]])

    def test_cuda_fallback_applies_the_cold_load_cpu_dtype_policy(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="sentence-transformers",
                model="acme/custom-model",
                revision="rev-123",
                device="cuda",
                dtype="float16",
                max_length=128,
                output_dimension=4,
            )
        )
        provider = SentenceTransformersEmbeddingProvider(profile)
        provider.device = "cuda"
        provider.dtype = "float16"
        float32_model = MagicMock()
        float32_model.dtype = "torch.float32"
        float32_model.encode.return_value = [[0.5, 0.6, 0.7, 0.8]]
        cpu_model = MagicMock()
        cpu_model.to.return_value = float32_model
        cuda_model = MagicMock()
        cuda_model.encode.side_effect = RuntimeError("CUDA error: out of memory")
        cuda_model.to.return_value = cpu_model
        provider.model = cuda_model

        import torch

        with (
            patch("torch.cuda.is_available", return_value=False),
        ):
            result = provider.encode(
                ["test text"],
                task="generic",
                batch_size=1,
                max_length=128,
                output_dimension=4,
                normalize=True,
            )

        cuda_model.to.assert_called_once_with("cpu")
        cpu_model.to.assert_called_once_with(torch.float32)
        # The response declares the dtype that really encoded it.
        self.assertEqual(
            (result.identity["device"], result.identity["dtype"]), ("cpu", "float32")
        )

    def test_concurrent_encodes_never_interleave_model_mutation(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="sentence-transformers",
                model="acme/custom-model",
                revision="rev-123",
                device="cpu",
                max_length=256,
                output_dimension=2,
            )
        )

        class RecordingModel:
            dtype = "torch.float32"

            def __init__(self) -> None:
                self.max_seq_length = None
                self.active = 0
                self.overlapped = False
                self.seen: list[tuple[int, int]] = []
                self.entered = threading.Event()
                self.release = threading.Event()
                self._guard = threading.Lock()

            def encode(self, texts, **_):
                with self._guard:
                    self.active += 1
                    self.overlapped = self.overlapped or self.active > 1
                before = self.max_seq_length
                self.entered.set()
                self.release.wait(2)
                self.seen.append((before, self.max_seq_length))
                with self._guard:
                    self.active -= 1
                return [[0.1, 0.2] for _ in texts]

        provider = SentenceTransformersEmbeddingProvider(profile)
        model = RecordingModel()
        provider.model = model

        def encode(max_length: int):
            return provider.encode(
                ["text"],
                task="generic",
                batch_size=1,
                max_length=max_length,
                output_dimension=2,
                normalize=True,
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(encode, 64)
            self.assertTrue(model.entered.wait(2))
            second = pool.submit(encode, 128)
            time.sleep(0.1)  # the second call must be blocked on the provider lock
            self.assertEqual(model.max_seq_length, 64)
            model.release.set()
            first.result(5)
            second.result(5)

        self.assertFalse(model.overlapped)
        self.assertEqual(sorted(model.seen), [(64, 64), (128, 128)])

    def test_cuda_to_cpu_swap_is_atomic_for_concurrent_encodes(self):
        profile = resolve_embedding_profile(
            EmbeddingSettings(
                enabled=True,
                provider="sentence-transformers",
                model="acme/custom-model",
                revision="rev-123",
                device="cuda",
                max_length=128,
                output_dimension=2,
            )
        )

        class CpuModel:
            dtype = "torch.float32"

            def __init__(self) -> None:
                self.max_seq_length = None
                self.calls = 0

            def encode(self, texts, **_):
                self.calls += 1
                return [[0.5, 0.6] for _ in texts]

        cpu_model = CpuModel()

        class CudaModel:
            dtype = "torch.float16"

            def __init__(self) -> None:
                self.max_seq_length = None
                self.calls = 0
                self.moved_to: list[str] = []
                self.entered = threading.Event()
                self.release = threading.Event()

            def encode(self, texts, **_):
                self.calls += 1
                self.entered.set()
                self.release.wait(2)
                raise RuntimeError("CUDA error: out of memory")

            def to(self, device):
                self.moved_to.append(device)
                return cpu_model

        provider = SentenceTransformersEmbeddingProvider(profile)
        cuda_model = CudaModel()
        provider.model = cuda_model
        provider.device = "cuda"

        def encode():
            return provider.encode(
                ["text"],
                task="generic",
                batch_size=1,
                max_length=128,
                output_dimension=2,
                normalize=True,
            )

        with (
            patch("torch.cuda.is_available", return_value=False),
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            first = pool.submit(encode)
            self.assertTrue(cuda_model.entered.wait(2))
            second = pool.submit(encode)
            time.sleep(0.1)  # blocked until the fallback finishes
            cuda_model.release.set()
            results = [first.result(5), second.result(5)]

        self.assertEqual(
            cuda_model.calls, 1
        )  # the second call never saw the CUDA model
        self.assertEqual(cuda_model.moved_to, ["cpu"])
        self.assertEqual(cpu_model.calls, 2)
        self.assertEqual(provider.device, "cpu")
        self.assertIs(provider.model, cpu_model)
        for result in results:
            self.assertEqual(result.vectors, [[0.5, 0.6]])
