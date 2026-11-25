import threading
from dataclasses import dataclass
from typing import Any, Protocol

from app.schemas.inference import FinishReason, InferenceMessage, LocalModelIdentity


@dataclass(frozen=True, slots=True)
class LlmGenerationResult:
    text: str
    tokens_generated: int | None = None
    finish_reason: FinishReason = "unknown"


class LlmProvider(Protocol):
    def load(self) -> None: ...

    def close(self) -> None:
        """Release model references. Called only after the last use has finished."""
        ...

    def describe_identity(self) -> LocalModelIdentity: ...

    def render_prompt(
        self, messages: list[InferenceMessage], assistant_prefix: str | None
    ) -> str:
        """The single render path shared by token counting and generation."""
        ...

    def count_tokens(self, prompt: str) -> int: ...

    def generate(
        self,
        prompt: str,
        *,
        max_new_tokens: int,
        temperature: float,
        deadline_monotonic: float,
        cancel_event: threading.Event,
        json_schema: dict[str, Any] | None = None,
    ) -> LlmGenerationResult: ...
