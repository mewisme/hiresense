"""The service container: everything with a lifetime in one application instance."""

import asyncio
import logging
from dataclasses import dataclass, field

from app.core.metrics import AiMetrics
from app.core.settings import AiSettings
from app.core.tasks import OwnedTasks
from app.embeddings.runtime import EmbeddingRuntime
from app.llm.runtime import LlmRuntime
from app.ocr.runtime import OcrRuntime
from app.pdf.service import PdfToolService

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class AiServices:
    """Owns the settings snapshot, one metrics registry, the three model runtimes and
    the PDF tools. Two containers share nothing, so two applications in one process
    cannot see or unload each other's models."""

    settings: AiSettings
    metrics: AiMetrics
    embeddings: EmbeddingRuntime
    llm: LlmRuntime
    ocr: OcrRuntime
    pdf: PdfToolService
    _startup: OwnedTasks = field(default_factory=OwnedTasks)

    @classmethod
    def build(cls, settings: AiSettings) -> "AiServices":
        """Constructs state only: no model is loaded and no process is started."""
        metrics = AiMetrics()
        pdf = PdfToolService(settings.ocr, metrics)
        return cls(
            settings=settings,
            metrics=metrics,
            embeddings=EmbeddingRuntime(settings.embedding, metrics),
            llm=LlmRuntime(settings.llm, metrics),
            ocr=OcrRuntime(settings.ocr, pdf),
            pdf=pdf,
        )

    async def start(self) -> None:
        """Schedules eager loads without awaiting them, so startup returns at once and
        readiness reports the loading state."""
        for settings, runtime in (
            (self.settings.embedding, self.embeddings),
            (self.settings.llm, self.llm),
            (self.settings.ocr, self.ocr),
        ):
            if settings.enabled and settings.eager_load:
                self._startup.start(self._initialize(runtime))

    @staticmethod
    async def _initialize(runtime: EmbeddingRuntime | LlmRuntime | OcrRuntime) -> None:
        try:
            await runtime.initialize()
        except RuntimeError:
            # A failed load is reported by readiness; a runtime closed meanwhile is done.
            return

    async def aclose(self) -> None:
        """Stop admission everywhere, wait for the real work to end, release models.
        Valid after a partial start and safe to call more than once."""
        # OCR uses the PDF worker, so it drains before the worker is ended.
        await asyncio.gather(
            self.embeddings.aclose(), self.llm.aclose(), self.ocr.aclose()
        )
        await self.pdf.aclose()
        await self._startup.aclose()
