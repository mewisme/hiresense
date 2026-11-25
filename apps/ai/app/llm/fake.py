import json
import threading
import time
from typing import Any

from app.llm.base import LlmGenerationResult, LlmProvider
from app.llm.profiles import (
    DECODER_DEPENDENCY,
    ResolvedLlmProfile,
    canonical_hash,
    local_config_hash,
)
from app.schemas.inference import (
    InferenceMessage,
    LocalDecoderIdentity,
    LocalModelIdentity,
)

FAKE_CONTEXT_LENGTH = 32_768


def minimal_json_instance(
    schema: Any, definitions: dict[str, Any] | None = None
) -> Any:
    """Smallest value accepted by a JSON schema, so the fake can answer any request."""
    if not isinstance(schema, dict):
        return None
    if definitions is None:
        raw = schema.get("$defs") or schema.get("definitions")
        definitions = raw if isinstance(raw, dict) else {}
    if "const" in schema:
        return schema["const"]
    if isinstance(schema.get("enum"), list) and schema["enum"]:
        return schema["enum"][0]
    options = schema.get("anyOf") or schema.get("oneOf")
    if isinstance(options, list) and options:
        return minimal_json_instance(options[0], definitions)
    reference = schema.get("$ref")
    if isinstance(reference, str) and reference.split("/")[-1] in definitions:
        return minimal_json_instance(definitions[reference.split("/")[-1]], definitions)
    node_type = schema.get("type")
    if isinstance(node_type, list) and node_type:
        node_type = node_type[0]
    if node_type == "object":
        properties = schema.get("properties") or {}
        required = schema.get("required") or list(properties)
        return {
            name: minimal_json_instance(properties[name], definitions)
            for name in required
            if name in properties
        }
    if node_type == "array":
        count = int(schema.get("minItems") or 0)
        return [
            minimal_json_instance(schema.get("items"), definitions)
            for _ in range(count)
        ]
    if node_type == "string":
        return "x" * int(schema.get("minLength") or 0)
    if node_type in ("integer", "number"):
        return schema.get("minimum", 0)
    if node_type == "boolean":
        return False
    return None


class FakeLlmProvider(LlmProvider):
    """Deterministic test provider: never loads weights."""

    def __init__(self, profile: ResolvedLlmProfile) -> None:
        self.profile = profile
        self.is_loaded = False
        self.last_prompt: str | None = None

    def load(self) -> None:
        self.is_loaded = True

    def close(self) -> None:
        self.is_loaded = False

    def describe_identity(self) -> LocalModelIdentity:
        if not self.is_loaded:
            raise RuntimeError("Fake LLM is not loaded")
        context = self.profile.max_context_length or FAKE_CONTEXT_LENGTH
        revision = canonical_hash({"provider": "fake", "fixtureVersion": "2"})
        return LocalModelIdentity(
            provider="huggingface",
            model=self.profile.model,
            revision=revision,
            device="cpu",
            dtype="float32",
            config_hash=local_config_hash(
                provider="fake",
                model=self.profile.model,
                revision=revision,
                device="cpu",
                dtype="float32",
                max_context_length=context,
            ),
            max_context_length=context,
            decoder=LocalDecoderIdentity(
                algorithm="fake-json-schema-minimal-instance-v1",
                dependency=DECODER_DEPENDENCY,
                version="fake",
            ),
        )

    def render_prompt(
        self, messages: list[InferenceMessage], assistant_prefix: str | None
    ) -> str:
        # Deterministic ChatML rendering; production uses the tokenizer's chat template.
        rendered = "".join(
            f"<|im_start|>{message.role}\n{message.content}<|im_end|>\n"
            for message in messages
        )
        return f"{rendered}<|im_start|>assistant\n{assistant_prefix or ''}"

    def count_tokens(self, prompt: str) -> int:
        return len(prompt.encode("utf-8"))

    def generate(
        self,
        prompt: str,
        *,
        max_new_tokens: int,
        temperature: float,
        deadline_monotonic: float,
        cancel_event: threading.Event,
        json_schema: dict[str, Any] | None = None,
    ) -> LlmGenerationResult:
        self.last_prompt = prompt
        if cancel_event.is_set():
            return LlmGenerationResult(
                text="", tokens_generated=0, finish_reason="cancelled"
            )
        if time.monotonic() >= deadline_monotonic:
            return LlmGenerationResult(
                text="", tokens_generated=0, finish_reason="timeout"
            )
        if json_schema is not None:
            text = json.dumps(
                minimal_json_instance(json_schema),
                ensure_ascii=False,
                separators=(",", ":"),
            )
        else:
            text = "OK"
        tokens = len(text.encode("utf-8"))
        if tokens > max_new_tokens:
            return LlmGenerationResult(
                text=text[:max_new_tokens],
                tokens_generated=max_new_tokens,
                finish_reason="length",
            )
        return LlmGenerationResult(
            text=text, tokens_generated=tokens, finish_reason="stop"
        )
