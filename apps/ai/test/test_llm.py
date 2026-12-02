import asyncio
import copy
import json
import string
import threading
import time
import unittest
from types import SimpleNamespace
from typing import ClassVar
from unittest.mock import Mock, patch

from app.core.generation import GenerationStop, stopping_criteria_class
from app.core.settings import LlmSettings
from app.llm.base import LlmGenerationResult
from app.llm.decoding import JsonSchemaDecoder
from app.llm.fake import FakeLlmProvider
from app.llm.huggingface_provider import (
    HuggingFaceLlmProvider,
    supported_context_length,
)
from app.llm.profiles import LlmProfileError, local_config_hash, resolve_llm_profile
from app.llm.runtime import LlmRuntime, LlmRuntimeError, LlmRuntimeState
from app.schemas.inference import InferenceMessage, LocalGenerationRequest


def request(text="{}", *, max_new_tokens=16, timeout_ms=1000, schema=None, prefix=None):
    return LocalGenerationRequest(
        messages=[InferenceMessage(role="user", content=text)],
        assistant_prefix=prefix,
        json_schema=schema,
        max_new_tokens=max_new_tokens,
        temperature=0,
        timeout_ms=timeout_ms,
    )


class ControlledProvider(FakeLlmProvider):
    def __init__(
        self,
        profile,
        *,
        block_load=False,
        block_generation=False,
        failure=None,
        cooperative=False,
    ):
        super().__init__(profile)
        self.load_started = threading.Event()
        self.load_release = threading.Event()
        self.generation_started = threading.Event()
        self.generation_release = threading.Event()
        self.block_load = block_load
        self.block_generation = block_generation
        self.cooperative = cooperative
        self.failure = failure
        self.active = 0
        self.maximum_active = 0
        self.deadlines = []
        self.cancel_events = []
        self.prompts = []
        self.generation_exited = threading.Event()

    def load(self):
        self.load_started.set()
        if self.block_load and not self.load_release.wait(5):
            raise RuntimeError("Test load gate expired")
        super().load()

    def generate(
        self,
        prompt,
        *,
        max_new_tokens,
        temperature,
        deadline_monotonic,
        cancel_event,
        json_schema=None,
    ):
        self.prompts.append(prompt)
        self.deadlines.append(deadline_monotonic)
        self.cancel_events.append(cancel_event)
        self.active += 1
        self.maximum_active = max(self.active, self.maximum_active)
        self.generation_started.set()
        try:
            if self.cooperative:
                if not cancel_event.wait(5):
                    raise RuntimeError("Test cancellation gate expired")
                return LlmGenerationResult(
                    text='{"complete":true}', finish_reason="cancelled"
                )
            if self.block_generation and not self.generation_release.wait(5):
                raise RuntimeError("Test generation gate expired")
            if self.failure:
                raise RuntimeError(self.failure)
            return LlmGenerationResult(text='{"complete":true}', finish_reason="stop")
        finally:
            self.active -= 1
            self.generation_exited.set()


def torch_ids():
    import torch

    return torch.tensor([[1, 2, 3, 4]])


def make_mock_hf_provider():
    class Inputs(dict):
        input_ids = SimpleNamespace(shape=(1, 2))

        def to(self, device):
            return self

    provider = HuggingFaceLlmProvider(resolve_llm_profile(LlmSettings()))
    provider.tokenizer = Mock(return_value=Inputs())
    provider.tokenizer.encode.return_value = [1, 2, 3]
    provider.tokenizer.eos_token_id = 4
    provider.tokenizer.pad_token_id = 0
    provider.tokenizer.decode.return_value = "{}"
    provider.device = "cpu"
    provider.model = SimpleNamespace(
        generate=Mock(), generation_config=SimpleNamespace(eos_token_id=[4])
    )
    provider.decoder = JsonSchemaDecoder(provider.tokenizer, provider.model)
    return provider


class LlmSettingsTests(unittest.TestCase):
    def test_scoped_environment_configures_llm_runtime(self):
        with patch.dict(
            "os.environ",
            {
                "AI_LLM_ENABLED": "true",
                "AI_LLM_PROVIDER": "fake",
                "AI_LLM_DEVICE": "cpu",
                "AI_LLM_REVISION": "configured-revision",
                "AI_LLM_MAX_OUTPUT_TOKENS": "4096",
                "AI_LLM_MAX_REQUEST_TIMEOUT_SECONDS": "90",
            },
            clear=True,
        ):
            runtime = LlmRuntime(LlmSettings())
        profile = resolve_llm_profile(runtime.settings)
        self.assertEqual(runtime.state, LlmRuntimeState.UNINITIALIZED)
        self.assertEqual(profile.provider, "fake")
        self.assertEqual(profile.device, "cpu")
        self.assertEqual(profile.revision, "configured-revision")
        self.assertEqual(profile.model, "Qwen/Qwen2.5-1.5B-Instruct")
        self.assertEqual(runtime.settings.max_output_tokens, 4096)
        self.assertEqual(runtime.settings.max_request_timeout_seconds, 90)

    def test_defaults_are_the_documented_local_ceilings_and_legacy_env_is_ignored(self):
        with patch.dict(
            "os.environ",
            {
                "LLM_ENABLED": "true",
                "LLM_DEVICE": "cpu",
                # Business budgets moved to the backend (BACKEND_AI_LLM_*).
                "AI_LLM_MAX_NEW_TOKENS": "64",
                "AI_LLM_RECOMMENDATION_TIMEOUT_SECONDS": "5",
                "AI_LLM_API_BASE_URL": "https://remote.example",
            },
            clear=True,
        ):
            settings = LlmSettings()
        self.assertFalse(settings.enabled)
        self.assertEqual(settings.device, "cuda")
        self.assertEqual(settings.max_output_tokens, 8192)
        self.assertEqual(settings.max_request_timeout_seconds, 300)
        for removed in (
            "max_new_tokens",
            "temperature",
            "timeout_seconds",
            "api_base_url",
            "api_key",
            "local_fallback",
        ):
            self.assertFalse(hasattr(settings, removed), removed)

    def test_remote_provider_names_are_not_local_providers(self):
        for value in ("openai-compatible", "anthropic"):
            with (
                patch.dict("os.environ", {"AI_LLM_PROVIDER": value}, clear=True),
                self.assertRaises(ValueError),
            ):
                LlmSettings()


class LlmRuntimeTests(unittest.IsolatedAsyncioTestCase):
    def make_runtime(self, **kwargs):
        options = {
            "enabled": True,
            "provider": "fake",
            "warmup": False,
            "eager_load": False,
        }
        options.update(kwargs)
        runtime = LlmRuntime(LlmSettings(**options))
        self.addAsyncCleanup(runtime.aclose)
        return runtime

    async def assert_code(self, code, coroutine):
        with self.assertRaises(LlmRuntimeError) as caught:
            await coroutine
        self.assertEqual(caught.exception.code, code)
        return caught.exception

    async def test_disabled_and_lazy_readiness_metadata_does_not_load(self):
        disabled = LlmRuntime(LlmSettings(enabled=False))
        self.assertEqual(disabled.state, LlmRuntimeState.DISABLED)
        self.assertIsNone(disabled.readiness_error())
        await self.assert_code("LLM_DISABLED", disabled.generate(request()))
        runtime = self.make_runtime()
        with patch.object(runtime, "_create_provider") as create:
            metadata = runtime.describe_profile()
            self.assertEqual(metadata.state, "UNINITIALIZED")
            self.assertIsNone(metadata.profile)
            self.assertEqual(len(metadata.configured_fingerprint), 64)
            self.assertIsNone(runtime.readiness_error())
            create.assert_not_called()
        eager = self.make_runtime(eager_load=True)
        self.assertEqual(eager.readiness_error()[0], "LLM_RUNTIME_LOADING")
        await self.assert_code("LLM_RUNTIME_LOADING", eager.ensure_available())

    async def test_lazy_initialization_and_resolved_identity(self):
        runtime = self.make_runtime()
        generation = await runtime.generate(request("Occupational source"))
        self.assertEqual(generation.result.finish_reason, "stop")
        self.assertEqual(runtime.state, LlmRuntimeState.READY)
        metadata = runtime.describe_profile()
        self.assertIsNone(runtime.readiness_error())
        self.assertEqual(metadata.profile.device, "cpu")
        self.assertEqual(metadata.profile.dtype, "float32")
        self.assertRegex(metadata.profile.revision, r"^[a-f0-9]{64}$")
        self.assertEqual(generation.identity, metadata.profile)
        metadata.profile.model = "caller mutation"
        self.assertNotEqual(runtime.describe_profile().profile.model, "caller mutation")
        changed = self.make_runtime(device="cpu")
        self.assertNotEqual(
            metadata.configured_fingerprint,
            changed.describe_profile().configured_fingerprint,
        )

    async def test_warmup_uses_the_provider_render_path(self):
        runtime = self.make_runtime(warmup=True)
        provider = ControlledProvider(resolve_llm_profile(runtime.settings))
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        self.assertEqual(
            provider.prompts,
            [
                provider.render_prompt(
                    [InferenceMessage(role="user", content="Hi")], None
                )
            ],
        )

    async def test_simultaneous_lazy_requests_do_not_queue(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), block_load=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            first = asyncio.create_task(runtime.generate(request()))
            try:
                self.assertTrue(await asyncio.to_thread(provider.load_started.wait, 1))
                for _ in range(5):
                    await self.assert_code(
                        "LLM_RUNTIME_LOADING", runtime.generate(request())
                    )
            finally:
                provider.load_release.set()
                await first
        self.assertEqual(provider.maximum_active, 1)

    async def test_cancelled_lazy_request_does_not_abandon_loading_thread(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), block_load=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            first = asyncio.create_task(runtime.ensure_available())
            try:
                self.assertTrue(await asyncio.to_thread(provider.load_started.wait, 1))
                first.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await first
                self.assertEqual(runtime.state, LlmRuntimeState.LOADING)
                await self.assert_code(
                    "LLM_RUNTIME_LOADING", runtime.ensure_available()
                )
            finally:
                provider.load_release.set()
                await asyncio.shield(runtime._initialization_task)
        self.assertEqual(runtime.state, LlmRuntimeState.READY)

    async def test_concurrent_generations_wait_instead_of_overlapping_and_queue_is_bounded(
        self,
    ):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), block_generation=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        first = asyncio.create_task(runtime.generate(request("first", timeout_ms=2000)))
        second = None
        try:
            self.assertTrue(
                await asyncio.to_thread(provider.generation_started.wait, 1)
            )
            second = asyncio.create_task(
                runtime.generate(request("second", timeout_ms=2000))
            )
            await asyncio.sleep(0)
            self.assertFalse(second.done())
            await self.assert_code("LLM_BUSY", runtime.generate(request("overflow")))
        finally:
            provider.generation_release.set()
            self.assertEqual((await first).result.text, '{"complete":true}')
            if second:
                self.assertEqual((await second).result.text, '{"complete":true}')
        self.assertEqual(provider.maximum_active, 1)

    async def test_cancelled_waiter_never_generates_and_does_not_block_replacement(
        self,
    ):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), block_generation=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        first = asyncio.create_task(runtime.generate(request("first", timeout_ms=2000)))
        replacement = None
        try:
            self.assertTrue(
                await asyncio.to_thread(provider.generation_started.wait, 1)
            )
            queued = asyncio.create_task(
                runtime.generate(request("cancelled", timeout_ms=2000))
            )
            await asyncio.sleep(0)
            queued.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await queued
            replacement = asyncio.create_task(
                runtime.generate(request("replacement", timeout_ms=2000))
            )
            await asyncio.sleep(0)
            self.assertFalse(replacement.done())
        finally:
            provider.generation_release.set()
            await first
            if replacement:
                await replacement
        self.assertEqual(len(provider.prompts), 2)
        self.assertIn("first", provider.prompts[0])
        self.assertIn("replacement", provider.prompts[1])
        self.assertEqual(provider.maximum_active, 1)

    async def test_context_rejection_does_not_leak_inference_slot(self):
        runtime = self.make_runtime()
        await runtime.initialize()
        context = runtime.describe_profile().profile.max_context_length
        # The fake counts UTF-8 bytes of the rendered prompt.
        await self.assert_code(
            "LLM_CONTEXT_TOO_LARGE", runtime.generate(request("x" * context))
        )
        self.assertEqual(
            (await runtime.generate(request("valid"))).result.finish_reason, "stop"
        )

    async def test_timeout_keeps_slot_until_thread_finishes_and_bounds_queue_wait(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), block_generation=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        try:
            await self.assert_code(
                "LLM_TIMEOUT",
                runtime.generate(request(timeout_ms=20, schema={"type": "object"})),
            )
            self.assertEqual(provider.active, 1)
            await self.assert_code(
                "LLM_BUSY", runtime.generate(request("waiting", timeout_ms=20))
            )
        finally:
            provider.generation_release.set()
        await runtime.generate(request())
        self.assertEqual(provider.maximum_active, 1)

    async def test_provider_receives_budget_deadline_and_private_cancel_event(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(resolve_llm_profile(runtime.settings))
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        before = time.monotonic()
        await runtime.generate(request("one", timeout_ms=2000))
        await runtime.generate(request("two", timeout_ms=2000))
        after = time.monotonic()
        self.assertEqual(len(provider.deadlines), 2)
        for deadline in provider.deadlines:
            self.assertGreater(deadline, before)
            self.assertLessEqual(deadline, after + 2)
        self.assertIsNot(provider.cancel_events[0], provider.cancel_events[1])
        self.assertFalse(any(event.is_set() for event in provider.cancel_events))

    async def test_external_cancel_event_is_the_one_the_provider_receives(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), cooperative=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        external = threading.Event()
        task = asyncio.create_task(
            runtime.generate(request(timeout_ms=5000), cancel_event=external)
        )
        self.assertTrue(await asyncio.to_thread(provider.generation_started.wait, 1))
        self.assertIs(provider.cancel_events[0], external)
        external.set()  # an HTTP disconnect
        generation = await task
        self.assertEqual(generation.result.finish_reason, "cancelled")

    async def test_timeout_signals_stop_but_noncooperative_provider_keeps_slot(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), block_generation=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        try:
            await self.assert_code(
                "LLM_TIMEOUT", runtime.generate(request(timeout_ms=20))
            )
            self.assertTrue(provider.cancel_events[0].is_set())
            self.assertEqual(provider.active, 1)
            await self.assert_code(
                "LLM_BUSY", runtime.generate(request("waiting", timeout_ms=20))
            )
            self.assertEqual(
                len(provider.cancel_events), 1
            )  # the waiter never generated
        finally:
            provider.generation_release.set()
        self.assertEqual(
            (await runtime.generate(request())).result.finish_reason, "stop"
        )
        self.assertEqual(provider.maximum_active, 1)

    async def test_cooperative_timeout_frees_slot_without_publishing(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), cooperative=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        await self.assert_code("LLM_TIMEOUT", runtime.generate(request(timeout_ms=50)))
        self.assertTrue(provider.cancel_events[0].is_set())
        # The owned thread ends on the event; nobody is left to receive its result.
        provider.cooperative = False
        self.assertEqual(
            (await runtime.generate(request())).result.finish_reason, "stop"
        )
        self.assertEqual(provider.maximum_active, 1)

    async def test_cancelled_waiter_signals_stop_without_leaking_waiters(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), cooperative=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        first = asyncio.create_task(runtime.generate(request(timeout_ms=5000)))
        self.assertTrue(await asyncio.to_thread(provider.generation_started.wait, 1))
        first.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await first
        self.assertTrue(provider.cancel_events[0].is_set())
        provider.cooperative = False
        self.assertEqual(
            (await runtime.generate(request())).result.finish_reason, "stop"
        )

    async def test_finish_reasons_are_reported_and_provider_timeout_is_an_error(self):
        runtime = self.make_runtime()
        await runtime.initialize()
        for reason in ("stop", "length", "cancelled", "unknown"):
            with patch.object(
                runtime.provider,
                "generate",
                return_value=LlmGenerationResult('{"v":1}', 3, reason),
            ):
                generation = await runtime.generate(request())
            self.assertEqual(
                (generation.result.finish_reason, generation.result.tokens_generated),
                (reason, 3),
            )
        with patch.object(
            runtime.provider,
            "generate",
            return_value=LlmGenerationResult("", 0, "timeout"),
        ):
            await self.assert_code("LLM_TIMEOUT", runtime.generate(request()))

    async def test_ensure_available_waiter_timeout_keeps_one_owned_load(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings), block_load=True
        )
        with patch.object(runtime, "_create_provider", return_value=provider) as create:
            task = None
            try:
                await self.assert_code(
                    "LLM_TIMEOUT", runtime.generate(request(timeout_ms=50))
                )
                task = runtime._initialization_task
                self.assertEqual(runtime.state, LlmRuntimeState.LOADING)
                self.assertFalse(task.done())
                self.assertFalse(task.cancelled())
                loop = asyncio.get_running_loop()
                # A later caller joins the same load instead of starting another.
                await self.assert_code(
                    "LLM_RUNTIME_LOADING",
                    runtime.ensure_available(deadline=loop.time() + 0.05),
                )
                await self.assert_code(
                    "LLM_TIMEOUT", runtime.initialize(deadline=loop.time() + 0.05)
                )
                self.assertIs(runtime._initialization_task, task)
            finally:
                provider.load_release.set()
            await runtime.initialize()
            self.assertEqual(create.call_count, 1)
        self.assertEqual(runtime.state, LlmRuntimeState.READY)

    async def test_http_cancellation_keeps_shared_slot_and_late_exception_is_safe(self):
        runtime = self.make_runtime()
        private_text = "PRIVATE DOCUMENT EXCEPTION"
        provider = ControlledProvider(
            resolve_llm_profile(runtime.settings),
            block_generation=True,
            failure=private_text,
        )
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        loop = asyncio.get_running_loop()
        previous_handler = loop.get_exception_handler()
        unhandled = []
        loop.set_exception_handler(lambda _loop, context: unhandled.append(context))
        try:
            first = asyncio.create_task(
                runtime.generate(request(schema={"type": "object"}))
            )
            try:
                self.assertTrue(
                    await asyncio.to_thread(provider.generation_started.wait, 1)
                )
                first.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await first
                await self.assert_code(
                    "LLM_BUSY", runtime.generate(request(timeout_ms=20))
                )
            finally:
                provider.generation_release.set()
                await asyncio.to_thread(provider.generation_exited.wait, 2)
            provider.failure = None
            await runtime.generate(request())
            await asyncio.sleep(
                0
            )  # Drain completion callbacks before restoring the handler.
            self.assertEqual(unhandled, [])
        finally:
            loop.set_exception_handler(previous_handler)

    async def test_failed_initialization_has_stable_safe_code(self):
        for exception, code in (
            (RuntimeError("PRIVATE SOURCE"), "LLM_MODEL_LOAD_FAILED"),
            (LlmProfileError("PRIVATE SOURCE"), "LLM_CONFIG_INVALID"),
        ):
            runtime = self.make_runtime()
            with patch.object(runtime, "_create_provider", side_effect=exception):
                error = await self.assert_code(code, runtime.ensure_available())
                self.assertNotIn("PRIVATE SOURCE", error.message)
                self.assertEqual(runtime.state, LlmRuntimeState.FAILED)
                await self.assert_code(code, runtime.ensure_available())
                self.assertIsNone(runtime.describe_profile().profile)
                self.assertNotIn("PRIVATE SOURCE", runtime.readiness_error()[1])


class LlmRequestValidationTests(unittest.IsolatedAsyncioTestCase):
    """Requests above the service ceilings or with bad schemas never reach the model."""

    def make_runtime(self, **kwargs):
        options = {"enabled": True, "provider": "fake", "warmup": False}
        options.update(kwargs)
        return LlmRuntime(LlmSettings(**options))

    async def assert_rejected(self, runtime, code, payload):
        with patch.object(runtime, "_create_provider") as create:
            with self.assertRaises(LlmRuntimeError) as caught:
                await runtime.generate(payload)
            create.assert_not_called()  # not even loaded
        self.assertEqual(caught.exception.code, code)
        self.assertEqual(runtime.state, LlmRuntimeState.UNINITIALIZED)

    async def test_ceilings_are_rejected_not_clamped(self):
        runtime = self.make_runtime(
            max_output_tokens=100, max_request_timeout_seconds=2
        )
        await self.assert_rejected(
            runtime, "LLM_REQUEST_LIMIT_EXCEEDED", request(max_new_tokens=101)
        )
        await self.assert_rejected(
            runtime, "LLM_REQUEST_LIMIT_EXCEEDED", request(timeout_ms=2001)
        )
        provider = ControlledProvider(resolve_llm_profile(runtime.settings))
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.generate(request(max_new_tokens=100, timeout_ms=2000))

    async def test_last_message_cannot_be_assistant(self):
        runtime = self.make_runtime()
        payload = request()
        payload.messages.append(InferenceMessage(role="assistant", content="prefill"))
        await self.assert_rejected(runtime, "LLM_REQUEST_INVALID", payload)

    async def test_unsupported_schemas_fail_before_any_generation(self):
        runtime = self.make_runtime()
        for schema in (
            {"type": "banana"},
            {"type": "object", "properties": {"a": {"$ref": "#/$defs/missing"}}},
            {
                "type": "object",
                "properties": {
                    "a": {
                        "type": "string",
                        "pattern": "[",
                    }
                },
            },
            {
                "type": "object",
                "properties": {
                    "a": {"type": "string", "pattern": "a+", "maxLength": 3}
                },
            },
            {"type": "object", "properties": {"a": {"enum": ["x", 1]}}},
            {
                "type": "object",
                "properties": {"a": {"type": "array", "items": [{"type": "string"}]}},
            },
            {},
        ):
            with self.subTest(schema=schema):
                await self.assert_rejected(
                    runtime, "LLM_SCHEMA_INVALID", request(schema=schema)
                )

    async def test_supported_schema_shapes_are_accepted(self):
        runtime = self.make_runtime()
        provider = ControlledProvider(resolve_llm_profile(runtime.settings))
        schema = {
            "type": "object",
            "properties": {
                "tags": {"type": "array", "items": {"type": "string"}, "maxItems": 6},
                "nested": {"$ref": "#/$defs/n"},
                "choice": {
                    "anyOf": [{"type": "string", "enum": ["a", "b"]}, {"type": "null"}]
                },
            },
            "required": ["tags", "nested", "choice"],
            "$defs": {
                "n": {
                    "type": "object",
                    "properties": {"k": {"type": "integer"}},
                    "required": ["k"],
                }
            },
        }
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.generate(request(schema=schema))
        self.assertEqual(len(provider.prompts), 1)


class LlmProviderBoundaryTests(unittest.TestCase):
    def test_context_limit_is_loaded_and_known_model_cap_is_respected(self):
        self.assertEqual(
            supported_context_length(
                SimpleNamespace(max_position_embeddings=131072),
                SimpleNamespace(model_max_length=10**30),
                32768,
            ),
            32768,
        )
        self.assertEqual(
            supported_context_length(
                SimpleNamespace(max_position_embeddings=8192),
                SimpleNamespace(model_max_length=4096),
                None,
            ),
            4096,
        )
        with self.assertRaises(LlmProfileError):
            supported_context_length(
                SimpleNamespace(), SimpleNamespace(model_max_length=10**30), None
            )
        settings = LlmSettings(model="custom/local-model", enabled=True)
        self.assertIsNone(resolve_llm_profile(settings).max_context_length)

    def test_render_prompt_uses_the_chat_template_then_the_assistant_prefix(self):
        provider = make_mock_hf_provider()
        provider.tokenizer.apply_chat_template = Mock(return_value="<templated>")
        messages = [
            InferenceMessage(role="system", content="S"),
            InferenceMessage(role="user", content="U"),
        ]
        self.assertEqual(
            provider.render_prompt(messages, "```json\n"), "<templated>```json\n"
        )
        self.assertEqual(provider.render_prompt(messages, None), "<templated>")
        provider.tokenizer.apply_chat_template.assert_called_with(
            [{"role": "system", "content": "S"}, {"role": "user", "content": "U"}],
            tokenize=False,
            add_generation_prompt=True,
        )
        provider.tokenizer.apply_chat_template.return_value = [1, 2]
        with self.assertRaises(LlmProfileError):
            provider.render_prompt(messages, None)

    def test_token_count_and_generate_tokenize_the_same_rendered_prompt(self):
        provider = make_mock_hf_provider()
        provider.tokenizer.apply_chat_template = Mock(return_value="<templated>")
        prompt = provider.render_prompt(
            [InferenceMessage(role="user", content="Unicode: kỹ sư")], "{"
        )
        self.assertEqual(provider.count_tokens(prompt), 3)
        provider.tokenizer.encode.assert_called_once_with(
            prompt, add_special_tokens=False, truncation=False
        )
        provider.model.generate.return_value = [[1, 2, 3, 4]]
        provider.generate(
            prompt,
            max_new_tokens=2,
            temperature=0,
            deadline_monotonic=time.monotonic() + 60,
            cancel_event=threading.Event(),
        )
        provider.tokenizer.assert_called_once_with(
            prompt, return_tensors="pt", truncation=False, add_special_tokens=False
        )

    def test_actual_generation_finish_reason(self):
        provider = make_mock_hf_provider()
        for tokens, expected in (
            ([1, 2, 3, 4], "stop"),
            ([1, 2, 3, 5], "length"),
            ([1, 2, 3], "unknown"),
        ):
            provider.model.generate.return_value = [tokens]
            result = provider.generate(
                "prompt",
                max_new_tokens=2,
                temperature=0,
                deadline_monotonic=time.monotonic() + 60,
                cancel_event=threading.Event(),
            )
            self.assertEqual(result.finish_reason, expected)
            self.assertFalse(provider.model.generate.call_args.kwargs["do_sample"])
            self.assertEqual(
                len(provider.model.generate.call_args.kwargs["stopping_criteria"]), 1
            )

    def test_stopping_criterion_stops_on_cancel_event_and_deadline(self):
        import torch
        from transformers import StoppingCriteria

        ids = torch.tensor([[1, 2, 3], [4, 5, 6]])
        event = threading.Event()
        stop = GenerationStop(event, time.monotonic() + 60)
        criterion = stopping_criteria_class()(stop)
        self.assertIsInstance(criterion, StoppingCriteria)
        self.assertEqual(criterion(ids, None).tolist(), [False, False])
        self.assertIsNone(stop.reason)
        event.set()
        self.assertEqual(criterion(ids, None).tolist(), [True, True])
        self.assertEqual(stop.reason, "cancelled")
        expired = GenerationStop(threading.Event(), time.monotonic() - 1)
        self.assertEqual(
            stopping_criteria_class()(expired)(ids, None).tolist(), [True, True]
        )
        self.assertEqual(expired.reason, "timeout")
        # Transformers deep-copies criteria lists; the shared stop must survive.
        self.assertIs(copy.deepcopy(criterion), criterion)

    def test_deadline_or_cancel_stop_never_reports_completed_generation(self):
        provider = make_mock_hf_provider()
        for kind in ("cancelled", "timeout"):
            event = threading.Event()

            def interrupted_generate(*, kind=kind, event=event, **kwargs):
                if kind == "cancelled":
                    event.set()
                else:
                    time.sleep(0.06)
                kwargs["stopping_criteria"](torch_ids(), None)
                return [
                    [1, 2, 3, 4]
                ]  # ends on EOS, so it looks complete without the stop reason

            provider.model.generate = Mock(side_effect=interrupted_generate)
            result = provider.generate(
                "prompt",
                max_new_tokens=8,
                temperature=0,
                deadline_monotonic=time.monotonic() + 0.05,
                cancel_event=event,
            )
            self.assertEqual(result.finish_reason, kind)
            self.assertNotEqual(result.finish_reason, "stop")

    def test_already_stopped_generation_never_touches_the_model(self):
        provider = make_mock_hf_provider()
        event = threading.Event()
        event.set()
        result = provider.generate(
            "prompt",
            max_new_tokens=8,
            temperature=0,
            deadline_monotonic=time.monotonic() + 60,
            cancel_event=event,
        )
        self.assertEqual((result.finish_reason, result.text), ("cancelled", ""))
        provider.tokenizer.assert_not_called()
        provider.model.generate.assert_not_called()
        expired = provider.generate(
            "prompt",
            max_new_tokens=8,
            temperature=0,
            deadline_monotonic=time.monotonic() - 1,
            cancel_event=threading.Event(),
        )
        self.assertEqual(expired.finish_reason, "timeout")
        provider.model.generate.assert_not_called()

    def test_constrained_decoding_is_interrupted_from_inside_generation(self):
        provider = make_mock_hf_provider()
        event = threading.Event()

        def interrupted_generate(**kwargs):
            event.set()
            kwargs["prefix_allowed_tokens_fn"](0, SimpleNamespace(tolist=lambda: [1]))
            raise AssertionError("constrained decoding ignored the stop")

        provider.model.generate = Mock(side_effect=interrupted_generate)
        provider.decoder._tokenizer_data = SimpleNamespace(
            tokenizer_alphabet="{}"
        )  # skip vocabulary scan
        with (
            patch("app.llm.decoding.JsonSchemaParser"),
            patch("app.llm.decoding._PrivateTokenEnforcer"),
            patch("app.llm.decoding.CharacterLevelParserConfig"),
        ):
            result = provider.generate(
                "prompt",
                max_new_tokens=8,
                temperature=0,
                json_schema={"type": "object"},
                deadline_monotonic=time.monotonic() + 60,
                cancel_event=event,
            )
        self.assertEqual((result.finish_reason, result.text), ("cancelled", ""))

    def test_fake_provider_honours_cancellation(self):
        provider = FakeLlmProvider(resolve_llm_profile(LlmSettings(provider="fake")))
        provider.load()
        event = threading.Event()
        event.set()
        result = provider.generate(
            "prompt",
            max_new_tokens=1,
            temperature=0,
            deadline_monotonic=time.monotonic() + 60,
            cancel_event=event,
        )
        self.assertEqual(result.finish_reason, "cancelled")


class ConstrainedDecoderBoundaryTests(unittest.TestCase):
    def test_native_token_filter_unicode_eos_and_cached_tokenizer_data(self):
        text = json.dumps(
            {"quote": "Kỹ sư ﬁrmware"}, ensure_ascii=False, separators=(",", ":")
        )
        characters = list(dict.fromkeys(string.printable + text))

        class Tokenizer:
            eos_token_id = len(characters)
            all_special_ids: ClassVar[list[int]] = [eos_token_id]

            def __len__(self):
                return len(characters) + 1

            def encode(self, value):
                return [characters.index(character) for character in value]

            def decode(self, tokens, **kwargs):
                return "".join(
                    characters[token] for token in tokens if token < len(characters)
                )

        tokenizer = Tokenizer()
        eos = tokenizer.eos_token_id
        model = SimpleNamespace(generation_config=SimpleNamespace(eos_token_id=[eos]))
        decoder = JsonSchemaDecoder(tokenizer, model)
        schema = {
            "type": "object",
            "properties": {"quote": {"type": "string", "enum": ["Kỹ sư ﬁrmware"]}},
            "required": ["quote"],
            "additionalProperties": False,
        }
        stop = GenerationStop(threading.Event(), time.monotonic() + 60)
        with patch.object(
            decoder, "_build_tokenizer_data", wraps=decoder._build_tokenizer_data
        ) as build:
            for _ in range(2):
                allowed = decoder.prefix_allowed_tokens(schema, stop)
                tokens = [eos]
                for character in text:
                    next_tokens = allowed(
                        0, SimpleNamespace(tolist=lambda tokens=tokens: list(tokens))
                    )
                    self.assertNotIn(eos, next_tokens)
                    token = characters.index(character)
                    self.assertIn(token, next_tokens)
                    tokens.append(token)
                self.assertIn(
                    eos,
                    allowed(
                        0, SimpleNamespace(tolist=lambda tokens=tokens: list(tokens))
                    ),
                )
            self.assertEqual(build.call_count, 1)

    def test_decoder_failure_is_closed_and_does_not_log_document_prefix(self):
        from app.llm.decoding import _PrivateTokenEnforcer
        from lmformatenforcer import JsonSchemaParser, TokenEnforcerTokenizerData

        private = "PRIVATE DOCUMENT"
        data = TokenEnforcerTokenizerData(
            [(0, "x", False)], lambda _: private, 1, False, 2
        )
        enforcer = _PrivateTokenEnforcer(
            data, JsonSchemaParser({"type": "object", "properties": {}, "required": []})
        )
        with (
            patch.object(
                enforcer, "_collect_allowed_tokens", side_effect=ValueError(private)
            ),
            patch("logging.exception") as log,
        ):
            with self.assertRaises(ValueError):
                enforcer.get_allowed_tokens([1])
            log.assert_not_called()

    def test_identity_hash_covers_actual_runtime_and_decoder_version_not_request_data(
        self,
    ):
        arguments = {
            "provider": "huggingface",
            "model": "m",
            "revision": "a" * 40,
            "device": "cuda:0",
            "dtype": "bfloat16",
            "max_context_length": 32768,
        }
        with patch("app.llm.profiles.version", return_value="0.11.3"):
            first = local_config_hash(**arguments)
            self.assertEqual(first, local_config_hash(**arguments))
            # Actual loaded device/dtype (e.g. a CPU fallback) changes the identity.
            self.assertNotEqual(
                first,
                local_config_hash(**{**arguments, "device": "cpu", "dtype": "float32"}),
            )
            self.assertNotEqual(
                first, local_config_hash(**{**arguments, "revision": "b" * 40})
            )
        with patch("app.llm.profiles.version", return_value="different-version"):
            self.assertNotEqual(first, local_config_hash(**arguments))

    def test_loaded_hf_identity_reports_actual_snapshot_device_dtype_and_decoder(self):
        provider = make_mock_hf_provider()
        provider._identity = None
        revision = "c" * 40
        parameter = SimpleNamespace(device="cpu", dtype="torch.float32")
        provider.model = SimpleNamespace(
            parameters=lambda: iter([parameter]),
            config=SimpleNamespace(max_position_embeddings=4096),
        )
        provider.tokenizer = SimpleNamespace(model_max_length=4096)
        fake_torch = SimpleNamespace(
            cuda=SimpleNamespace(is_available=lambda: False),
            float32="float32",
            float16="float16",
            bfloat16="bfloat16",
        )
        with patch.dict(
            "sys.modules",
            {
                "torch": fake_torch,
                "huggingface_hub": SimpleNamespace(
                    snapshot_download=lambda **kwargs: f"/cache/snapshots/{revision}"
                ),
                "huggingface_hub.errors": SimpleNamespace(
                    LocalEntryNotFoundError=KeyError
                ),
                "transformers": SimpleNamespace(
                    AutoTokenizer=SimpleNamespace(
                        from_pretrained=lambda *a, **k: provider.tokenizer
                    ),
                    AutoModelForCausalLM=SimpleNamespace(
                        from_pretrained=lambda *a, **k: provider.model
                    ),
                ),
            },
        ):
            provider.model.eval = lambda: None
            provider.load()
        identity = provider.describe_identity()
        self.assertEqual(identity.provider, "huggingface")
        self.assertEqual(
            (identity.revision, identity.device, identity.dtype),
            (revision, "cpu", "float32"),
        )
        self.assertEqual(identity.max_context_length, 4096)
        self.assertEqual(identity.decoder.dependency, "lm-format-enforcer")
        self.assertEqual(identity.decoder.version, "0.11.3")
        self.assertRegex(identity.config_hash, r"^[a-f0-9]{64}$")
        self.assertNotIn("recommendation", identity.decoder.algorithm)


if __name__ == "__main__":
    unittest.main()
