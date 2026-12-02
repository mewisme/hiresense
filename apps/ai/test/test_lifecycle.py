"""Ownership: isolation between applications, shutdown draining real work, and the
embedding admission that keeps waiters off worker threads."""

import asyncio
import threading
import unittest
from unittest.mock import patch

from app.core.services import AiServices
from app.core.settings import EmbeddingSettings, LlmSettings
from app.embeddings.base import EmbeddingProviderResult
from app.embeddings.fake import FakeEmbeddingProvider
from app.embeddings.runtime import (
    EmbeddingRuntime,
    EmbeddingRuntimeError,
    EmbeddingRuntimeState,
)
from app.llm.fake import FakeLlmProvider
from app.llm.profiles import resolve_llm_profile
from app.llm.runtime import LlmRuntime, LlmRuntimeError, LlmRuntimeState
from app.schemas.inference import InferenceMessage, LocalGenerationRequest
from support import (
    TEST_KEY,
    AppTestCase,
    client_for,
    make_settings,
    running_app,
    services_of,
)

FAKE_EMBEDDINGS = {
    "enabled": True,
    "provider": "fake",
    "model": "test/fake-embeddings",
    "revision": "unit-test-revision",
    "output_dimension": 8,
    "max_length": 128,
    "device": "cpu",
}
FAKE_LLM = {"enabled": True, "provider": "fake", "warmup": False}


def generation_request(text="hi", timeout_ms=2000):
    return LocalGenerationRequest(
        messages=[InferenceMessage(role="user", content=text)],
        max_new_tokens=16,
        temperature=0,
        timeout_ms=timeout_ms,
    )


class GatedLlmProvider(FakeLlmProvider):
    def __init__(self, profile):
        super().__init__(profile)
        self.load_started = threading.Event()
        self.load_gate = threading.Event()
        self.generate_started = threading.Event()
        self.generate_gate = threading.Event()
        self.closed = False
        self.load_gated = False
        self.generate_gated = False

    def load(self):
        self.load_started.set()
        if self.load_gated and not self.load_gate.wait(5):
            raise RuntimeError("test load gate expired")
        super().load()

    def close(self):
        self.closed = True
        super().close()

    def generate(self, prompt, **kwargs):
        self.generate_started.set()
        if self.generate_gated and not self.generate_gate.wait(5):
            raise RuntimeError("test generate gate expired")
        return super().generate(prompt, **kwargs)


class ApplicationIsolationTests(AppTestCase):
    async def test_two_applications_share_no_key_registry_or_runtime(self):
        other_key = "other-service-key-32-bytes-minimum-length-requirement"
        first = await self.start_app(llm=FAKE_LLM, api_key=TEST_KEY)
        second = await self.start_app(llm=FAKE_LLM, api_key=other_key)
        one, two = services_of(first), services_of(second)
        self.assertIsNot(one.metrics, two.metrics)
        self.assertIsNot(one.llm, two.llm)

        async with client_for(first) as a, client_for(second) as b:
            profile = "/v2/inference/profile"
            self.assertEqual(
                (
                    await a.get(
                        profile, headers={"Authorization": f"Bearer {TEST_KEY}"}
                    )
                ).status_code,
                200,
            )
            self.assertEqual(
                (
                    await a.get(
                        profile, headers={"Authorization": f"Bearer {other_key}"}
                    )
                ).status_code,
                401,
            )
            # Loading A's model leaves B untouched.
            loaded = await a.get(
                profile,
                params={"initialize": "true"},
                headers={"Authorization": f"Bearer {TEST_KEY}"},
            )
            self.assertEqual(loaded.json()["state"], "READY")
            untouched = await b.get(
                profile, headers={"Authorization": f"Bearer {other_key}"}
            )
            self.assertEqual(untouched.json()["state"], "UNINITIALIZED")
            # Each registry counts its own app only.
            self.assertIn(
                "hiresense_ai_llm_runtime_ready 1.0", one.metrics.render().decode()
            )
            self.assertIn(
                "hiresense_ai_llm_runtime_ready 0.0", two.metrics.render().decode()
            )

    async def test_closing_one_application_does_not_unload_the_other(self):
        async with running_app(make_settings(llm=FAKE_LLM)) as survivor:
            await services_of(survivor).llm.initialize()
            async with running_app(make_settings(llm=FAKE_LLM)) as doomed:
                await services_of(doomed).llm.initialize()
                doomed_runtime = services_of(doomed).llm
            self.assertIsNone(doomed_runtime.provider)
            kept = services_of(survivor).llm
            self.assertIsNotNone(kept.provider)
            self.assertEqual(
                (await kept.generate(generation_request())).result.finish_reason, "stop"
            )


class ShutdownTests(unittest.IsolatedAsyncioTestCase):
    async def test_close_waits_for_a_running_generation_then_releases_the_model(self):
        runtime = LlmRuntime(LlmSettings(**FAKE_LLM))
        provider = GatedLlmProvider(resolve_llm_profile(runtime.settings))
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        provider.generate_gated = True
        request = asyncio.create_task(
            runtime.generate(generation_request(timeout_ms=5000))
        )
        self.assertTrue(await asyncio.to_thread(provider.generate_started.wait, 2))

        closing = asyncio.create_task(runtime.aclose())
        await asyncio.sleep(0.05)
        self.assertFalse(closing.done())
        self.assertFalse(provider.closed)  # the thread still uses the model
        provider.generate_gate.set()
        await closing
        self.assertTrue(provider.closed)
        await runtime.aclose()  # a second close is safe
        # Closing asks the running generation to stop; the caller still gets its outcome.
        self.assertEqual((await request).result.finish_reason, "cancelled")
        with self.assertRaises(RuntimeError):
            await runtime.generate(generation_request())

    async def test_a_load_finishing_after_teardown_never_publishes_ready(self):
        runtime = LlmRuntime(LlmSettings(**FAKE_LLM))
        provider = GatedLlmProvider(resolve_llm_profile(runtime.settings))
        provider.load_gated = True
        with patch.object(runtime, "_create_provider", return_value=provider):
            waiter = asyncio.create_task(runtime.initialize())
            self.assertTrue(await asyncio.to_thread(provider.load_started.wait, 2))
            closing = asyncio.create_task(runtime.aclose())
            await asyncio.sleep(0.05)
            self.assertFalse(closing.done())
            provider.load_gate.set()
            await closing
            await waiter
        self.assertIsNot(runtime.state, LlmRuntimeState.READY)
        self.assertIsNone(runtime.provider)
        self.assertTrue(provider.closed)

    async def test_container_closes_cleanly_after_a_partial_start(self):
        settings = make_settings(
            llm={**FAKE_LLM, "eager_load": True}, embedding=FAKE_EMBEDDINGS
        )
        services = AiServices.build(settings)
        gate = threading.Event()

        class Held(FakeLlmProvider):
            def load(self):
                if not gate.wait(5):
                    raise RuntimeError("test gate expired")
                super().load()

        with patch.object(
            LlmRuntime, "_create_provider", lambda self, profile: Held(profile)
        ):
            await services.start()
            await asyncio.sleep(0.05)
            closing = asyncio.create_task(services.aclose())
            await asyncio.sleep(0.05)
            self.assertFalse(closing.done())
            gate.set()
            await closing
        await services.aclose()
        self.assertIsNot(services.llm.state, LlmRuntimeState.READY)

    async def test_token_count_timeout_does_not_cancel_the_shared_model(self):
        runtime = LlmRuntime(LlmSettings(**FAKE_LLM))
        self.addAsyncCleanup(runtime.aclose)
        await runtime.initialize()
        gate = threading.Event()
        provider = runtime.provider

        def slow_count(prompt):
            gate.wait(2)
            return 1

        runtime.settings.max_request_timeout_seconds = 0.1
        with patch.object(provider, "count_tokens", side_effect=slow_count):
            with self.assertRaises(LlmRuntimeError) as raised:
                await runtime.count_tokens(
                    [InferenceMessage(role="user", content="x")], None
                )
            self.assertEqual(raised.exception.code, "LLM_TIMEOUT")
            gate.set()
        self.assertEqual(runtime.state, LlmRuntimeState.READY)
        self.assertIs(runtime.provider, provider)
        tokens, _ = await runtime.count_tokens(
            [InferenceMessage(role="user", content="x")], None
        )
        self.assertGreater(tokens, 0)


class CountingEmbeddingProvider(FakeEmbeddingProvider):
    def __init__(self):
        self.active = 0
        self.maximum_active = 0
        self.calls = 0
        self.started = threading.Event()
        self.gate = threading.Event()
        self.gated = False
        self.device = "cuda"
        self.dtype = "float16"
        self._lock = threading.Lock()
        self.closed = False

    def close(self):
        self.closed = True

    def encode(self, texts, **kwargs):
        with self._lock:
            self.active += 1
            self.calls += 1
            self.maximum_active = max(self.maximum_active, self.active)
        self.started.set()
        try:
            if self.gated and not self.gate.wait(5):
                raise RuntimeError("test encode gate expired")
            result = super().encode(texts, **kwargs)
            # Like the real provider: the effective device is captured with the vectors.
            return EmbeddingProviderResult(
                vectors=result.vectors,
                identity={"device": self.device, "dtype": self.dtype},
            )
        finally:
            with self._lock:
                self.active -= 1


class EmbeddingAdmissionTests(unittest.IsolatedAsyncioTestCase):
    async def runtime(self):
        runtime = EmbeddingRuntime(EmbeddingSettings(**FAKE_EMBEDDINGS))
        self.addAsyncCleanup(runtime.aclose)
        provider = CountingEmbeddingProvider()
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        return runtime, provider

    async def test_one_owner_two_waiters_and_the_rest_are_busy_without_blocked_threads(
        self,
    ):
        runtime, provider = await self.runtime()
        provider.gated = True
        callers = [
            asyncio.create_task(runtime.embed([f"text {index}"], "generic"))
            for index in range(8)
        ]
        self.assertTrue(await asyncio.to_thread(provider.started.wait, 2))
        await asyncio.sleep(0.1)
        # Five callers were refused at admission; two wait as coroutines: exactly one
        # encode was ever submitted.
        self.assertEqual((provider.calls, provider.active), (1, 1))
        provider.gate.set()
        results = await asyncio.gather(*callers, return_exceptions=True)
        busy = [r for r in results if isinstance(r, EmbeddingRuntimeError)]
        done = [r for r in results if not isinstance(r, BaseException)]
        self.assertEqual(len(busy), 5)
        self.assertEqual({r.code for r in busy}, {"EMBEDDING_BUSY"})
        self.assertEqual(len(done), 3)
        self.assertEqual(provider.calls, 3)
        self.assertEqual(provider.maximum_active, 1)
        for result in done:
            self.assertEqual(len(result.vectors[0]), 8)

    async def test_waiters_that_expire_never_encode_and_the_owner_keeps_its_slot(self):
        runtime, provider = await self.runtime()
        provider.gated = True
        with patch("app.embeddings.runtime.REQUEST_BUDGET_SECONDS", 0.3):
            owner = asyncio.create_task(runtime.embed(["owner"], "generic"))
            self.assertTrue(await asyncio.to_thread(provider.started.wait, 2))
            waiter = asyncio.create_task(runtime.embed(["waiter"], "generic"))
            with self.assertRaises(EmbeddingRuntimeError) as expired:
                await waiter
            self.assertEqual(expired.exception.code, "EMBEDDING_TIMEOUT")
            with self.assertRaises(EmbeddingRuntimeError) as late_owner:
                await owner
            self.assertEqual(late_owner.exception.code, "EMBEDDING_TIMEOUT")
        # The owner's thread is still running: its slot is held and nothing else encodes.
        self.assertEqual((provider.calls, provider.active), (1, 1))
        provider.gate.set()
        provider.gated = False
        await runtime.embed(["after"], "generic")
        self.assertEqual(provider.calls, 2)
        self.assertEqual(provider.maximum_active, 1)

    async def test_expiry_during_shared_initialization_never_encodes(self):
        runtime = EmbeddingRuntime(EmbeddingSettings(**FAKE_EMBEDDINGS))
        self.addAsyncCleanup(runtime.aclose)
        provider = CountingEmbeddingProvider()
        load_started = threading.Event()
        load_gate = threading.Event()

        def slow_load():
            load_started.set()
            load_gate.wait(5)

        provider.load = slow_load
        with (
            patch.object(runtime, "_create_provider", return_value=provider),
            patch("app.embeddings.runtime.REQUEST_BUDGET_SECONDS", 0.3),
        ):
            with self.assertRaises(EmbeddingRuntimeError) as expired:
                await runtime.embed(["text"], "generic")
            self.assertEqual(expired.exception.code, "EMBEDDING_TIMEOUT")
            self.assertTrue(load_started.is_set())
            load_gate.set()
            await runtime.initialize()
        self.assertEqual(provider.calls, 0)
        await runtime.embed(["text"], "generic")
        self.assertEqual(provider.calls, 1)

    async def test_a_waiter_cancelled_before_admission_never_encodes(self):
        runtime, provider = await self.runtime()
        provider.gated = True
        first = asyncio.create_task(runtime.embed(["first"], "generic"))
        self.assertTrue(await asyncio.to_thread(provider.started.wait, 2))
        waiting = asyncio.create_task(runtime.embed(["cancelled"], "generic"))
        await asyncio.sleep(0.05)
        waiting.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await waiting
        provider.gate.set()
        await first
        await runtime.embed(["after"], "generic")
        self.assertEqual(provider.calls, 2)

    async def test_the_effective_device_belongs_to_the_response_that_used_it(self):
        runtime, provider = await self.runtime()
        on_cuda = await runtime.embed(["a"], "generic")
        provider.device, provider.dtype = (
            "cpu",
            "float32",
        )  # a CUDA->CPU fallback happened
        on_cpu = await runtime.embed(["a"], "generic")
        self.assertEqual(
            (on_cuda.profile.device, on_cuda.profile.dtype), ("cuda", "float16")
        )
        self.assertEqual(
            (on_cpu.profile.device, on_cpu.profile.dtype), ("cpu", "float32")
        )
        self.assertNotEqual(on_cuda.config_hash, on_cpu.config_hash)
        # Metadata shows the last complete successful profile, never a half-switched one.
        self.assertEqual(runtime.describe_profile()[0].device, "cpu")
        self.assertEqual(on_cuda.input_hashes, on_cpu.input_hashes)
        self.assertEqual(on_cuda.vectors, on_cpu.vectors)

    async def test_close_waits_for_the_encode_and_blocks_new_work(self):
        runtime, provider = await self.runtime()
        provider.gated = True
        encoding = asyncio.create_task(runtime.embed(["x"], "generic"))
        self.assertTrue(await asyncio.to_thread(provider.started.wait, 2))
        closing = asyncio.create_task(runtime.aclose())
        await asyncio.sleep(0.05)
        self.assertFalse(closing.done())
        self.assertFalse(provider.closed)
        provider.gate.set()
        await closing
        self.assertTrue(provider.closed)
        await encoding  # the in-flight caller still receives its result
        with self.assertRaises(RuntimeError):
            await runtime.embed(["y"], "generic")
        self.assertIs(runtime.state, EmbeddingRuntimeState.READY)


if __name__ == "__main__":
    unittest.main()
