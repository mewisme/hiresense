"""Wire contract of the generic local-inference API (see packages/types/src/ai-inference.ts)."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

MAX_MESSAGES = 128
MAX_MESSAGE_CHARS = 4_000_000

FinishReason = Literal["stop", "length", "timeout", "cancelled", "unknown"]
LocalModelState = Literal["DISABLED", "UNINITIALIZED", "LOADING", "READY", "FAILED"]


class CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid"
    )


class InferenceMessage(CamelModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(max_length=MAX_MESSAGE_CHARS)


class LocalGenerationRequest(CamelModel):
    messages: list[InferenceMessage] = Field(min_length=1, max_length=MAX_MESSAGES)
    # The assistant turn that the model continues; the final message is never an
    # assistant message, the prefix is the already-written start of the reply.
    assistant_prefix: str | None = Field(default=None, max_length=MAX_MESSAGE_CHARS)
    json_schema: dict[str, Any] | None = None
    max_new_tokens: int = Field(ge=1)
    temperature: float = Field(ge=0.0, le=2.0)
    timeout_ms: float = Field(ge=1, allow_inf_nan=False)


class LocalTokenCountRequest(CamelModel):
    messages: list[InferenceMessage] = Field(min_length=1, max_length=MAX_MESSAGES)
    assistant_prefix: str | None = Field(default=None, max_length=MAX_MESSAGE_CHARS)


class LocalDecoderIdentity(CamelModel):
    algorithm: str
    dependency: str
    version: str


class LocalModelIdentity(CamelModel):
    provider: Literal["huggingface"]
    model: str
    revision: str
    device: str
    dtype: str
    config_hash: str = Field(min_length=64, max_length=64)
    max_context_length: int = Field(ge=1)
    decoder: LocalDecoderIdentity


class LocalGenerationResponse(CamelModel):
    text: str
    tokens_generated: int | None
    finish_reason: FinishReason
    identity: LocalModelIdentity


class LocalTokenCountResponse(CamelModel):
    tokens: int = Field(ge=0)
    identity: LocalModelIdentity


class LocalModelProfileResponse(CamelModel):
    state: LocalModelState
    configured_fingerprint: str
    profile: LocalModelIdentity | None


class LocalLlmLimits(CamelModel):
    max_new_tokens: int = Field(ge=1)
    temperature: float = Field(ge=0.0, le=2.0)
    timeout_ms: float = Field(ge=1, allow_inf_nan=False)


class LocalOcrLimits(CamelModel):
    timeout_ms: float = Field(ge=1, allow_inf_nan=False)


class LocalLimitsResponse(CamelModel):
    """Local-model budgets the service owns; the backend only consumes them."""

    llm: LocalLlmLimits
    ocr: LocalOcrLimits
