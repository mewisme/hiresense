import asyncio
import json
import string
import threading
import time
import unittest
from types import SimpleNamespace
from typing import ClassVar
from unittest.mock import patch

from app.api import inference as inference_api
from app.core.generation import GenerationStop
from app.llm.base import LlmGenerationResult
from app.llm.decoding import JsonSchemaDecoder
from app.llm.fake import FakeLlmProvider
from app.llm.json_schema import default_array_limit, derive_array_limit
from app.llm.profiles import resolve_llm_profile
from app.llm.runtime import LlmRuntime, LlmRuntimeState
from app.schemas.inference import InferenceMessage, LocalGenerationRequest
from support import TEST_KEY, AppTestCase, client_for, services_of

PRIVATE = "PRIVATE CANDIDATE TEXT"


class RecordingProvider(FakeLlmProvider):
    def __init__(self, profile, **options):
        super().__init__(profile)
        self.options = options
        self.generated: list[dict] = []
        self.started = threading.Event()
        self.release = threading.Event()
        self.cancel_events: list[threading.Event] = []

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
        self.generated.append(
            {"prompt": prompt, "schema": json_schema, "maxNewTokens": max_new_tokens}
        )
        self.cancel_events.append(cancel_event)
        self.started.set()
        if self.options.get("block") and not self.release.wait(5):
            raise RuntimeError("test gate expired")
        if self.options.get("cooperative"):
            if not cancel_event.wait(5):
                raise RuntimeError("test cancellation gate expired")
            return LlmGenerationResult(
                text="", tokens_generated=0, finish_reason="cancelled"
            )
        return super().generate(
            prompt,
            max_new_tokens=max_new_tokens,
            temperature=temperature,
            deadline_monotonic=deadline_monotonic,
            cancel_event=cancel_event,
            json_schema=json_schema,
        )


def body(text="Hello", **extra):
    payload = {
        "messages": [
            {"role": "system", "content": "S"},
            {"role": "user", "content": text},
        ],
        "maxNewTokens": 64,
        "temperature": 0,
        "timeoutMs": 5000,
    }
    payload.update(extra)
    return payload


class InferenceApiTests(AppTestCase):
    async def make_runtime(self, **kwargs):
        """A running application whose LLM runtime is returned for provider injection."""
        options = {"enabled": True, "provider": "fake", "warmup": False}
        options.update(kwargs)
        self.app = await self.start_app(llm=options)
        return services_of(self.app).llm

    def client(self):
        return client_for(self.app)

    async def use_provider(self, runtime, **options):
        provider = RecordingProvider(resolve_llm_profile(runtime.settings), **options)
        with patch.object(runtime, "_create_provider", return_value=provider):
            await runtime.initialize()
        return provider

    async def test_generate_wire_contract_for_non_recruitment_schemas_keeps_six_entries(
        self,
    ):
        runtime = await self.make_runtime()
        provider = await self.use_provider(runtime)
        schemas = (
            {
                "type": "object",
                "properties": {
                    "tags": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 6,
                    }
                },
                "required": ["tags"],
                "additionalProperties": False,
            },
            {
                "type": "object",
                "properties": {
                    "outer": {
                        "type": "object",
                        "properties": {
                            "inner": {
                                "type": "object",
                                "properties": {"n": {"type": "integer"}},
                                "required": ["n"],
                            }
                        },
                        "required": ["inner"],
                    }
                },
                "required": ["outer"],
            },
        )
        async with self.client() as client:
            for schema in schemas:
                response = await client.post(
                    "/v2/inference/generate", json=body(jsonSchema=schema)
                )
                self.assertEqual(response.status_code, 200, response.text)
                data = response.json()
                self.assertEqual(
                    set(data), {"text", "tokensGenerated", "finishReason", "identity"}
                )
                self.assertEqual(data["finishReason"], "stop")
                self.assertEqual(
                    set(data["identity"]),
                    {
                        "provider",
                        "model",
                        "revision",
                        "device",
                        "dtype",
                        "configHash",
                        "maxContextLength",
                        "decoder",
                    },
                )
                self.assertEqual(
                    set(data["identity"]["decoder"]),
                    {"algorithm", "dependency", "version"},
                )
                self.assertEqual(data["identity"]["provider"], "huggingface")
                self.assertRegex(data["identity"]["configHash"], r"^[a-f0-9]{64}$")
                parsed = json.loads(data["text"])
                if "tags" in parsed:
                    self.assertEqual(len(parsed["tags"]), 6)
                else:
                    self.assertEqual(parsed, {"outer": {"inner": {"n": 0}}})
        # The request schema reached the provider untouched.
        self.assertEqual([item["schema"] for item in provider.generated], list(schemas))

    async def test_token_count_uses_the_generate_render_path(self):
        runtime = await self.make_runtime()
        provider = await self.use_provider(runtime)
        messages = [
            {"role": "system", "content": "S"},
            {"role": "user", "content": f"{PRIVATE} kỹ sư"},
        ]
        async with self.client() as client:
            for prefix in (None, "```json\n"):
                extra = {} if prefix is None else {"assistantPrefix": prefix}
                counted = await client.post(
                    "/v2/inference/token-count", json={"messages": messages, **extra}
                )
                self.assertEqual(counted.status_code, 200, counted.text)
                generated = await client.post(
                    "/v2/inference/generate",
                    json={
                        "messages": messages,
                        "maxNewTokens": 64,
                        "temperature": 0,
                        "timeoutMs": 5000,
                        **extra,
                    },
                )
                self.assertEqual(generated.status_code, 200)
                rendered = provider.generated[-1]["prompt"]
                self.assertEqual(
                    counted.json()["tokens"], provider.count_tokens(rendered)
                )
                self.assertEqual(
                    counted.json()["identity"], generated.json()["identity"]
                )
                self.assertEqual(
                    rendered,
                    provider.render_prompt(
                        [InferenceMessage(**item) for item in messages], prefix
                    ),
                )
                if prefix:
                    self.assertTrue(rendered.endswith("```json\n"))
        # Counting never generated anything, and held no slot.
        self.assertEqual(len(provider.generated), 2)

    async def test_profile_is_metadata_until_initialize_is_requested(self):
        runtime = await self.make_runtime()
        async with self.client() as client:
            with patch.object(runtime, "_create_provider") as create:
                response = await client.get("/v2/inference/profile")
                create.assert_not_called()
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["state"], "UNINITIALIZED")
            self.assertIsNone(response.json()["profile"])
            self.assertEqual(
                set(response.json()), {"state", "configuredFingerprint", "profile"}
            )
            initialized = await client.get(
                "/v2/inference/profile", params={"initialize": "true"}
            )
            self.assertEqual(initialized.json()["state"], "READY")
            self.assertEqual(initialized.json()["profile"]["provider"], "huggingface")
            other = await self.start_app(llm={"enabled": False})
            async with client_for(other) as other_client:
                response = await other_client.get(
                    "/v2/inference/profile", params={"initialize": "true"}
                )
            self.assertEqual(
                response.json(),
                {
                    "state": "DISABLED",
                    "configuredFingerprint": services_of(other)
                    .llm.describe_profile()
                    .configured_fingerprint,
                    "profile": None,
                },
            )

    async def test_ceilings_context_and_schema_errors_are_422_and_never_reach_the_model(
        self,
    ):
        runtime = await self.make_runtime(
            max_output_tokens=100, max_request_timeout_seconds=2
        )
        provider = await self.use_provider(runtime)
        context = runtime.describe_profile().profile.max_context_length
        cases = (
            (body(maxNewTokens=101), "LLM_REQUEST_LIMIT_EXCEEDED"),
            (body(timeoutMs=2001), "LLM_REQUEST_LIMIT_EXCEEDED"),
            (
                body("x" * context, maxNewTokens=100, timeoutMs=1000),
                "LLM_CONTEXT_TOO_LARGE",
            ),
            (body(timeoutMs=1000, jsonSchema={"type": "banana"}), "LLM_SCHEMA_INVALID"),
            (
                body(
                    timeoutMs=1000,
                    jsonSchema={
                        "type": "object",
                        "properties": {"a": {"$ref": "#/$defs/nope"}},
                    },
                ),
                "LLM_SCHEMA_INVALID",
            ),
            (
                {
                    **body(timeoutMs=1000),
                    "messages": [
                        {"role": "user", "content": "q"},
                        {"role": "assistant", "content": "a"},
                    ],
                },
                "LLM_REQUEST_INVALID",
            ),
        )
        async with self.client() as client:
            for payload, code in cases:
                response = await client.post("/v2/inference/generate", json=payload)
                self.assertEqual(response.status_code, 422, code)
                self.assertEqual(response.json()["detail"]["code"], code)
                self.assertNotIn("x" * 1000, response.text)
            # Malformed bodies are 422 as well (unknown field, bad role, zero budgets).
            for payload in (
                {**body(), "unexpected": True},
                {**body(), "messages": [{"role": "tool", "content": "x"}]},
                {**body(), "maxNewTokens": 0},
                {**body(), "timeoutMs": 0},
                {**body(), "temperature": 3},
                {**body(), "messages": []},
                {**body(), "jsonSchema": ["not", "an", "object"]},
            ):
                response = await client.post("/v2/inference/generate", json=payload)
                self.assertEqual(response.status_code, 422, payload)
        self.assertEqual(provider.generated, [])

    async def test_unsupported_schema_is_rejected_before_the_model_is_even_loaded(self):
        runtime = await self.make_runtime()
        async with self.client() as client:
            with patch.object(runtime, "_create_provider") as create:
                response = await client.post(
                    "/v2/inference/generate",
                    json=body(
                        jsonSchema={
                            "type": "object",
                            "properties": {"a": {"type": "mystery"}},
                        }
                    ),
                )
                create.assert_not_called()
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"]["code"], "LLM_SCHEMA_INVALID")
        self.assertEqual(runtime.state, LlmRuntimeState.UNINITIALIZED)

    async def test_busy_disabled_loading_and_timeout_are_503(self):
        runtime = await self.make_runtime()
        provider = await self.use_provider(runtime, block=True)
        async with self.client() as client:
            first = asyncio.create_task(
                client.post("/v2/inference/generate", json=body("first"))
            )
            try:
                self.assertTrue(await asyncio.to_thread(provider.started.wait, 2))
                second = asyncio.create_task(
                    client.post("/v2/inference/generate", json=body("second"))
                )
                await asyncio.sleep(0.05)
                overflow = await client.post(
                    "/v2/inference/generate", json=body("third", timeoutMs=50)
                )
                self.assertEqual(
                    (overflow.status_code, overflow.json()["detail"]["code"]),
                    (503, "LLM_BUSY"),
                )
            finally:
                provider.release.set()
            self.assertEqual((await first).status_code, 200)
            self.assertEqual((await second).status_code, 200)

            provider.options["block"] = True
            provider.release.clear()
            slow_started = len(provider.generated)
            try:
                slow = await client.post(
                    "/v2/inference/generate", json=body(timeoutMs=50)
                )
                self.assertEqual(
                    (slow.status_code, slow.json()["detail"]["code"]),
                    (503, "LLM_TIMEOUT"),
                )
                self.assertEqual(len(provider.generated), slow_started + 1)
                self.assertTrue(provider.cancel_events[-1].is_set())
                # The slot stays busy until the model thread really exits: a new
                # request queues behind it and times out as busy, never starts.
                queued = await client.post(
                    "/v2/inference/generate", json=body(timeoutMs=50)
                )
                self.assertEqual(
                    (queued.status_code, queued.json()["detail"]["code"]),
                    (503, "LLM_BUSY"),
                )
                self.assertEqual(len(provider.generated), slow_started + 1)
            finally:
                provider.release.set()
            # Once the thread exited the slot is free again.
            provider.options["block"] = False
            after = await client.post(
                "/v2/inference/generate", json=body(timeoutMs=5000)
            )
            self.assertEqual(after.status_code, 200)

        disabled = await self.start_app()
        async with client_for(disabled) as client:
            response = await client.post("/v2/inference/generate", json=body())
            self.assertEqual(
                (response.status_code, response.json()["detail"]["code"]),
                (503, "LLM_DISABLED"),
            )
            response = await client.post(
                "/v2/inference/token-count", json={"messages": body()["messages"]}
            )
            self.assertEqual(
                (response.status_code, response.json()["detail"]["code"]),
                (503, "LLM_DISABLED"),
            )

        eager = await start_loading_app(self)
        async with client_for(eager) as client:
            response = await client.post("/v2/inference/generate", json=body())
            self.assertEqual(
                (response.status_code, response.json()["detail"]["code"]),
                (503, "LLM_RUNTIME_LOADING"),
            )

    async def test_http_disconnect_cancels_the_model_thread_and_slot_is_released_after_it_exits(
        self,
    ):
        runtime = await self.make_runtime()
        provider = await self.use_provider(runtime, cooperative=True)

        class DisconnectingRequest:
            def __init__(self):
                self.polls = 0

            async def is_disconnected(self):
                self.polls += 1
                return self.polls >= 3

        payload = LocalGenerationRequest.model_validate(body(timeoutMs=5000))
        with patch.object(inference_api, "_DISCONNECT_POLL_SECONDS", 0.01):
            response = await inference_api.generate(
                payload, DisconnectingRequest(), runtime
            )
        self.assertTrue(provider.cancel_events[0].is_set())
        self.assertEqual(response.finish_reason, "cancelled")
        # The slot went back with the thread: the next generation is admitted at once.
        provider.options["cooperative"] = False
        again = await runtime.generate(LocalGenerationRequest.model_validate(body()))
        self.assertEqual(again.result.finish_reason, "stop")

    async def test_removed_business_routes_are_404(self):
        await self.make_runtime()
        removed = [
            ("POST", "/v1/resume/extract-text"),
            ("POST", "/v1/resume/extract-skills"),
            ("POST", "/v1/resume/extract-experiences"),
            ("POST", "/v1/resume/extract-educations"),
            ("POST", "/v2/resume/intelligence"),
            ("POST", "/v2/resume/profile"),
            ("POST", "/v2/job/intelligence"),
            ("GET", "/v2/recommendations/profile"),
            ("POST", "/v2/recommendations/assess-pair"),
            ("POST", "/v2/matching/semantic"),
        ]
        async with self.client() as client:
            for method, path in removed:
                response = await client.request(method, path, json={})
                self.assertEqual(response.status_code, 404, f"{method} {path}")
            for method, path in [
                ("GET", "/v2/inference/profile"),
                ("POST", "/v2/inference/token-count"),
                ("POST", "/v2/inference/generate"),
                ("POST", "/v2/tools/pdf/extract-native"),
                ("POST", "/v2/tools/pdf/image-manifest"),
                ("POST", "/v2/tools/pdf/image"),
                ("POST", "/v2/tools/ocr/pdf"),
                ("GET", "/v2/embeddings/profile"),
                ("POST", "/v2/embeddings"),
            ]:
                response = await client.request(method, path)
                self.assertNotEqual(response.status_code, 404, f"{method} {path}")
        # No recruitment schema or remote provider module is importable any more.
        import importlib.util

        for module in (
            "app.llm.prompt",
            "app.llm.recommendation_prompt",
            "app.schemas.recommendation_assessment",
            "app.schemas.resume_profile",
            "app.llm.openai_compatible_provider",
            "app.llm.anthropic_provider",
            "app.core.remote_api",
            "app.core.anthropic",
            "app.matching.semantic",
        ):
            try:
                found = importlib.util.find_spec(module)
            except ModuleNotFoundError:  # the parent package is gone too
                found = None
            self.assertIsNone(found, module)

    async def test_auth_failure_does_not_echo_the_request_body(self):
        self.app = await self.start_app(
            llm={"enabled": True, "provider": "fake", "warmup": False}, api_key=TEST_KEY
        )
        async with self.client() as client:
            for path in ("/v2/inference/generate", "/v2/inference/token-count"):
                response = await client.post(path, json=body(PRIVATE))
                self.assertEqual(response.status_code, 401)
                self.assertNotIn(PRIVATE, response.text)
                self.assertEqual(response.json()["detail"]["code"], "AI_UNAUTHORIZED")


async def start_loading_app(test):
    """An app whose enabled eager LLM is still loading (the load is held open)."""
    gate = threading.Event()

    class HeldLoad(FakeLlmProvider):
        def load(self):
            if not gate.wait(5):
                raise RuntimeError("test gate expired")
            super().load()

    patcher = patch.object(
        LlmRuntime, "_create_provider", lambda self, profile: HeldLoad(profile)
    )
    patcher.start()
    test.addCleanup(patcher.stop)
    app = await test.start_app(
        llm={"enabled": True, "provider": "fake", "eager_load": True, "warmup": False}
    )
    # Registered after the app so it runs first: the held load ends before teardown.
    test.addCleanup(gate.set)
    return app


class ReadinessTests(AppTestCase):
    async def ready(self, app, query=""):
        async with client_for(app) as client:
            return await client.get(f"/ready{query}")

    async def test_without_capabilities_every_enabled_runtime_is_checked(self):
        self.assertEqual((await self.ready(await self.start_app())).status_code, 200)
        response = await self.ready(await start_loading_app(self))
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["code"], "LLM_RUNTIME_LOADING")

    async def test_capabilities_check_only_what_the_caller_needs(self):
        # Built first: the loading app patches the runtime class for the rest of the test.
        ready_app = await self.start_app(
            llm={"enabled": True, "provider": "fake", "warmup": False}
        )
        await services_of(ready_app).llm.initialize()
        self.assertEqual(
            (await self.ready(ready_app, "?capabilities=pdf,llm")).status_code, 200
        )
        response = await self.ready(ready_app, "?capabilities=pdf,vision")
        self.assertEqual(
            (response.status_code, response.json()["detail"]["code"]),
            (422, "READY_CAPABILITY_INVALID"),
        )
        disabled = await self.start_app()
        # Asking for a disabled local capability is an error, not a silent pass.
        for capability, code in (
            ("llm", "LLM_DISABLED"),
            ("ocr", "OCR_DISABLED"),
            ("embeddings", "EMBEDDINGS_DISABLED"),
        ):
            response = await self.ready(disabled, f"?capabilities={capability}")
            self.assertEqual(
                (response.status_code, response.json()["detail"]["code"]),
                (503, code),
                capability,
            )
        eager = await start_loading_app(self)
        # A dormant local LLM must not block a pdf-only (or remote-only) deployment.
        self.assertEqual(
            (await self.ready(eager, "?capabilities=pdf")).status_code, 200
        )
        self.assertEqual((await self.ready(eager, "?capabilities=")).status_code, 200)
        response = await self.ready(eager, "?capabilities=pdf,llm")
        self.assertEqual(
            (response.status_code, response.json()["detail"]["code"]),
            (503, "LLM_RUNTIME_LOADING"),
        )


class LimitsApiTests(AppTestCase):
    async def test_limits_report_service_owned_budgets_clamped_to_ceilings(self):
        app = await self.start_app(
            llm={
                "default_max_new_tokens": 4000,
                "max_output_tokens": 2048,
                "default_temperature": 0.3,
                "default_timeout_seconds": 90,
                "max_request_timeout_seconds": 60,
            },
            ocr={"timeout_seconds": 12},
            api_key=TEST_KEY,
        )
        async with client_for(app) as client:
            self.assertEqual((await client.get("/v2/limits")).status_code, 401)
            response = await client.get(
                "/v2/limits", headers={"Authorization": f"Bearer {TEST_KEY}"}
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "llm": {"maxNewTokens": 2048, "temperature": 0.3, "timeoutMs": 60000.0},
                "ocr": {"timeoutMs": 12000.0},
            },
        )


class RealDecoderTests(unittest.TestCase):
    """The pinned LMFE parser and TokenEnforcer driven through `prefix_allowed_tokens`
    with a deterministic one-character-per-token tokenizer (no model, no weights)."""

    def make_provider(self, text):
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
        return JsonSchemaDecoder(tokenizer, model), characters, eos

    def walk(self, schema, instance):
        """Feed `instance` one character at a time; return the first character the
        decoder refuses (None when the whole instance and EOS are accepted)."""
        text = json.dumps(instance, ensure_ascii=False, separators=(",", ":"))
        decoder, characters, eos = self.make_provider(text)
        allowed = decoder.prefix_allowed_tokens(
            schema, GenerationStop(threading.Event(), time.monotonic() + 60)
        )
        tokens = [eos]
        for index, character in enumerate(text):
            options = allowed(0, SimpleNamespace(tolist=lambda: list(tokens)))
            token = characters.index(character)
            if token not in options:
                return index, character
            tokens.append(token)
        self.assertIn(eos, allowed(0, SimpleNamespace(tolist=lambda: list(tokens))))
        return None

    TAGS: ClassVar[dict] = {
        "type": "object",
        "properties": {"tags": {"type": "array", "items": {"type": "string"}}},
        "required": ["tags"],
        "additionalProperties": False,
    }

    def test_array_of_six_is_accepted_without_the_old_global_cap_of_four(self):
        instance = {"tags": ["a", "b", "c", "d", "e", "f"]}
        self.assertIsNone(self.walk(self.TAGS, instance))

    def test_this_test_would_catch_a_global_cap_of_four(self):
        instance = {"tags": ["a", "b", "c", "d", "e", "f"]}
        with patch("app.llm.decoding.derive_array_limit", return_value=4):
            refused = self.walk(self.TAGS, instance)
        self.assertIsNotNone(refused)
        # {"tags":["a","b","c","d" is 19 characters: the fifth element is refused.
        self.assertEqual(refused[1], ",")

    def test_declared_max_items_is_enforced_per_schema_and_sets_the_cap(self):
        bounded = {
            "type": "object",
            "properties": {
                "tags": {"type": "array", "items": {"type": "string"}, "maxItems": 25}
            },
            "required": ["tags"],
            "additionalProperties": False,
        }
        self.assertEqual(derive_array_limit(bounded), 25)
        self.assertIsNone(
            self.walk(bounded, {"tags": [str(i % 10) for i in range(25)]})
        )
        self.assertIsNotNone(
            self.walk(bounded, {"tags": [str(i % 10) for i in range(26)]})
        )

    def test_nested_arrays_follow_the_same_derived_cap(self):
        nested = {
            "type": "object",
            "properties": {
                "groups": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "values": {"type": "array", "items": {"type": "integer"}}
                        },
                        "required": ["values"],
                        "additionalProperties": False,
                    },
                }
            },
            "required": ["groups"],
            "additionalProperties": False,
        }
        instance = {"groups": [{"values": [1, 2, 3, 4, 5, 6]}, {"values": [7]}]}
        self.assertIsNone(self.walk(nested, instance))

    def test_cap_is_derived_from_the_largest_declared_max_items_else_library_default(
        self,
    ):
        self.assertEqual(derive_array_limit(self.TAGS), default_array_limit())
        schema = {
            "type": "object",
            "properties": {
                "a": {"type": "array", "maxItems": 3, "items": {"type": "string"}},
                "b": {
                    "type": "array",
                    "items": {
                        "type": "array",
                        "maxItems": 40,
                        "items": {"type": "string"},
                    },
                },
                "maxItems": {"type": "string"},  # a property that merely has this name
            },
        }
        self.assertEqual(derive_array_limit(schema), 40)
        self.assertEqual(
            derive_array_limit({"type": "string", "enum": ["maxItems"]}),
            default_array_limit(),
        )

    def test_unsupported_schema_fails_before_decoding_starts(self):
        from app.llm.json_schema import UnsupportedJsonSchema, validate_decoding_schema

        for schema in (
            {"type": "banana"},
            {"type": "object", "properties": {"x": {"$ref": "#/$defs/none"}}},
            {"type": "array", "items": [{"type": "string"}]},
        ):
            with self.assertRaises(UnsupportedJsonSchema):
                validate_decoding_schema(schema)
        validate_decoding_schema(self.TAGS)


if __name__ == "__main__":
    unittest.main()
