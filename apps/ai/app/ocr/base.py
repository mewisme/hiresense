import threading
from dataclasses import dataclass, field
from typing import Protocol

from PIL import Image


@dataclass(frozen=True, slots=True)
class OcrPage:
    page: int
    text: str


@dataclass(frozen=True, slots=True)
class OcrResult:
    text: str
    provider: str
    warnings: list[str] = field(default_factory=list)
    pages: list[OcrPage] = field(default_factory=list)


class OcrProvider(Protocol):
    def load(self) -> None: ...

    def close(self) -> None:
        """Release model references. Called only after the last extraction has ended."""
        ...

    def extract_text(
        self,
        images: list[Image.Image],
        *,
        cancel_event: threading.Event,
        deadline_monotonic: float,
    ) -> OcrResult:
        """Raises `GenerationInterrupted` when cancelled or past the deadline. It never
        closes or mutates `images`: the runtime may reuse them for a fallback."""
        ...
