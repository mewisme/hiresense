import asyncio
import io
import logging
import threading
import time
from collections.abc import Awaitable, Callable
from enum import StrEnum
from typing import Any

from PIL import Image

from app.core.generation import GenerationInterrupted, GenerationStop
from app.core.metrics import AiMetrics
from app.core.model_loading import load_model
from app.core.settings import OcrSettings
from app.core.tasks import OwnedTasks
from app.ocr.base import OcrPage, OcrProvider, OcrResult
from app.ocr.errors import OcrRuntimeError
from app.ocr.fake import FakeOcrProvider
from app.ocr.lightweight_provider import LightweightOcrProvider
from app.ocr.vision_vlm_provider import VisionVlmOcrProvider
from app.pdf.document import PdfDocumentError
from app.pdf.images import ImageSelection, PixelBudget
from app.pdf.service import PdfToolService

logger = logging.getLogger(__name__)


class OcrRuntimeState(StrEnum):
    DISABLED = "DISABLED"
    UNINITIALIZED = "UNINITIALIZED"
    LOADING = "LOADING"
    READY = "READY"
    FAILED = "FAILED"


def _timeout() -> OcrRuntimeError:
    return OcrRuntimeError("OCR_TIMEOUT", "OCR extraction timed out")


# Image-stage rejections of the PDF worker that are OCR errors, not PDF input errors.
_IMAGE_STAGE_CODES = frozenset(
    {"PDF_IMAGE_BUDGET_EXCEEDED", "OCR_PDF_UNREADABLE", "OCR_NO_IMAGES"}
)


class OcrRuntime:
    def __init__(
        self, settings: OcrSettings, pdf: PdfToolService | None = None
    ) -> None:
        self.settings = settings
        self.state = (
            OcrRuntimeState.UNINITIALIZED
            if settings.enabled
            else OcrRuntimeState.DISABLED
        )
        self.primary_provider: OcrProvider | None = None
        self.fallback_provider: OcrProvider | None = None
        self.failure: str | None = None
        self._tasks = OwnedTasks()
        self._initialization_task: asyncio.Task[None] | None = None
        # The PDF worker is shared when the container injects it; a runtime built on
        # its own owns one and closes it.
        self._owns_pdf = pdf is None
        self._pdf = pdf if pdf is not None else PdfToolService(settings, AiMetrics())
        # One nonwaiting document slot. It is claimed on the event loop at admission
        # and released only by the owned document task after its thread has exited.
        self._document_slot_busy = False

    def is_ready(self) -> bool:
        return self.state is OcrRuntimeState.READY

    def readiness_error(self) -> tuple[str, str] | None:
        if not self.settings.enabled:
            return None
        if self.state is OcrRuntimeState.READY:
            return None
        if self.state is OcrRuntimeState.UNINITIALIZED and not self.settings.eager_load:
            return None
        if self.state is OcrRuntimeState.FAILED:
            return ("OCR_RUNTIME_FAILED", "OCR runtime failed to load")
        return ("OCR_RUNTIME_LOADING", "OCR runtime is loading")

    async def initialize(self, *, deadline: float | None = None) -> None:
        """`deadline` is an event-loop time bounding this waiter, never the owned load."""
        if not self.settings.enabled:
            self.state = OcrRuntimeState.DISABLED
            return
        if self.is_ready():
            return
        if self.state is OcrRuntimeState.FAILED:
            raise OcrRuntimeError("OCR_RUNTIME_FAILED", "OCR runtime failed to load")
        if self._initialization_task is None:
            self.state = OcrRuntimeState.LOADING
            self._initialization_task = self._tasks.start(self._initialize_owned())
        # A cancelled or expired HTTP waiter must not cancel the owned load.
        try:
            await self._tasks.wait(self._initialization_task, deadline=deadline)
        except TimeoutError:
            raise _timeout() from None

    async def _initialize_owned(self) -> None:
        loaded: list[OcrProvider] = []
        try:
            if self.settings.mode in {"fake", "lightweight"}:
                provider: OcrProvider = (
                    FakeOcrProvider()
                    if self.settings.mode == "fake"
                    else LightweightOcrProvider(self.settings)
                )
                loaded.append(provider)
                await asyncio.to_thread(load_model, provider.load)
                primary, fallback = provider, None
            else:  # auto and vision_vlm keep Vision primary + Lightweight fallback.
                primary = fallback = None
                vision_provider = VisionVlmOcrProvider(self.settings)
                try:
                    await asyncio.to_thread(load_model, vision_provider.load)
                    primary = vision_provider
                    loaded.append(vision_provider)
                except Exception as error:  # noqa: BLE001  OCR backends can raise anything; mapped to a typed error
                    logger.warning(
                        "Vision VLM initialization failed (%s); loading lightweight fallback",
                        type(error).__name__,
                    )
                lightweight_provider = LightweightOcrProvider(self.settings)
                try:
                    await asyncio.to_thread(load_model, lightweight_provider.load)
                    fallback = lightweight_provider
                    loaded.append(lightweight_provider)
                except Exception as error:  # noqa: BLE001  OCR backends can raise anything; mapped to a typed error
                    logger.warning(
                        "Lightweight OCR fallback initialization failed (%s)",
                        type(error).__name__,
                    )
                if primary is None and fallback is None:
                    raise RuntimeError("No OCR provider could be loaded")
            if self._tasks.closing:
                # Teardown began while loading: never publish READY for a dying runtime.
                for provider in loaded:
                    provider.close()
                return
            self.primary_provider, self.fallback_provider = primary, fallback
            self.state = OcrRuntimeState.READY
            logger.info("OCR runtime successfully initialized (ready)")
        except Exception as error:  # noqa: BLE001  OCR backends can raise anything; mapped to a typed error
            for provider in loaded:
                provider.close()
            self.state = OcrRuntimeState.FAILED
            self.failure = "OCR runtime failed to load"
            logger.error("OCR runtime initialization failed (%s)", type(error).__name__)
            raise OcrRuntimeError("OCR_INIT_FAILED", self.failure) from None

    async def ensure_available(self, *, deadline: float | None = None) -> None:
        if not self.settings.enabled:
            raise OcrRuntimeError("OCR_DISABLED", "OCR extraction is disabled")
        if self.state is OcrRuntimeState.FAILED:
            raise OcrRuntimeError("OCR_RUNTIME_FAILED", "OCR runtime failed to load")
        if self.state is OcrRuntimeState.LOADING or (
            self.state is OcrRuntimeState.UNINITIALIZED and self.settings.eager_load
        ):
            raise OcrRuntimeError("OCR_RUNTIME_LOADING", "OCR runtime is loading")
        if self.state is OcrRuntimeState.UNINITIALIZED:
            await self.initialize(deadline=deadline)
            if self.state is not OcrRuntimeState.READY:
                raise OcrRuntimeError("OCR_RUNTIME_LOADING", "OCR runtime is loading")

    def _loop_deadline(self) -> float:
        # One budget for validation, lazy load, admission, decoding, providers and fallback.
        return asyncio.get_running_loop().time() + self.settings.timeout_seconds

    async def extract_text_from_images(self, images: list[Image.Image]) -> OcrResult:
        """Run OCR over already decoded images.

        Ownership of `images` passes to the runtime once the document is admitted:
        they are closed when the owned task's thread finishes. Errors raised before
        admission leave the images with the caller.
        """
        if not images:
            raise OcrRuntimeError(
                "OCR_NO_IMAGES", "No images provided for OCR extraction"
            )
        deadline = self._loop_deadline()
        await self.ensure_available(deadline=deadline)
        budget = PixelBudget(
            self.settings.max_image_pixels, self.settings.max_document_pixels
        )
        try:
            for image in images:
                budget.admit(*image.size)
        except PdfDocumentError as error:
            raise OcrRuntimeError(error.code, error.message) from None

        async def work(cancel_event: threading.Event, until: float) -> OcrResult:
            try:
                return await asyncio.to_thread(
                    self._run_blocking,
                    self._extract_text_from_images,
                    images,
                    cancel_event,
                    until,
                )
            finally:
                for image in images:
                    image.close()

        task = self._start_document(work, deadline)
        return await self._await_document(task, deadline)

    async def extract_text_from_pdf_bytes(
        self,
        data: bytes,
        image_selection: ImageSelection = "largest",
        page_numbers: list[int] | None = None,
    ) -> OcrResult:
        """OCR a scanned PDF. Nothing is decoded on the event loop.

        `image_selection="all"` OCRs every image and fails the document when one cannot
        be decoded; `"largest"` OCRs the biggest image of each page and skips
        undecodable ones. Result pages carry absolute 1-based PDF page numbers.
        `page_numbers` (absolute, 1-based, unique) limits OCR to those pages; an empty
        list reads nothing and returns an empty result without loading OCR.

        The PDF input gate runs before the runtime state is considered (an invalid PDF
        is a PDF error even when OCR is disabled). PyMuPDF work happens in the PDF
        worker process; this runtime only receives the decoded images.
        """
        deadline = self._loop_deadline()
        try:
            await self._pdf.validate(data, deadline=deadline)
        except PdfDocumentError as error:
            if error.code == "PDF_WORKER_TIMEOUT":
                raise _timeout() from None
            raise
        if page_numbers is not None and not page_numbers:
            return OcrResult(text="", provider="none")
        await self.ensure_available(deadline=deadline)

        async def work(cancel_event: threading.Event, until: float) -> OcrResult:
            try:
                pages = await self._pdf.ocr_images(
                    data,
                    image_selection,
                    page_numbers=page_numbers,
                    deadline=deadline,
                )
            except PdfDocumentError as error:
                if error.code == "PDF_WORKER_TIMEOUT":
                    raise _timeout() from None
                if error.code in _IMAGE_STAGE_CODES:
                    raise OcrRuntimeError(error.code, error.message) from None
                raise
            return await asyncio.to_thread(
                self._run_blocking, self._extract_pdf_pages, pages, cancel_event, until
            )

        task = self._start_document(work, deadline)
        return await self._await_document(task, deadline)

    def _start_document(
        self,
        work: Callable[[threading.Event, float], Awaitable[OcrResult]],
        deadline: float,
    ) -> asyncio.Task[OcrResult]:
        """Claim the single slot and start the owned task, which releases it (and runs
        the resource cleanup inside `work`) only after its thread has exited. If this
        raises, nothing was claimed and the caller still owns every resource."""
        # Synchronous on the event loop: claiming and checking cannot interleave.
        if self._document_slot_busy:
            raise OcrRuntimeError("OCR_BUSY", "OCR is processing another document")
        self._document_slot_busy = True
        cancel_event = threading.Event()
        until = time.monotonic() + (deadline - asyncio.get_running_loop().time())
        try:
            return self._tasks.start(
                self._own_document(work, cancel_event, until), cancel_event=cancel_event
            )
        except BaseException:
            self._document_slot_busy = False
            raise

    async def _own_document(
        self,
        work: Callable[[threading.Event, float], Awaitable[OcrResult]],
        cancel_event: threading.Event,
        until: float,
    ) -> OcrResult:
        try:
            return await work(cancel_event, until)
        finally:
            self._document_slot_busy = False

    @staticmethod
    def _run_blocking(work: Callable[..., OcrResult], *args: Any) -> OcrResult:
        try:
            return work(*args)
        except GenerationInterrupted:
            raise _timeout() from None

    async def _await_document(
        self, task: asyncio.Task[OcrResult], deadline: float
    ) -> OcrResult:
        try:
            return await self._tasks.wait(task, deadline=deadline)
        except TimeoutError:
            raise _timeout() from None

    def _extract_pdf_pages(
        self,
        pages: list[tuple[int, bytes]],
        cancel_event: threading.Event,
        until: float,
    ) -> OcrResult:
        images: list[Image.Image] = []
        try:
            stop = GenerationStop(cancel_event, until)
            page_numbers: list[int] = []
            for page_number, png in pages:
                stop.raise_if_stopped()
                with Image.open(io.BytesIO(png)) as opened:
                    images.append(opened.convert("RGB"))
                page_numbers.append(page_number)
            result = self._extract_text_from_images(images, cancel_event, until)
            # The page of each transcription is its image's page, never its order.
            if len(result.pages) != len(page_numbers):
                raise OcrRuntimeError(
                    "OCR_INVALID_RESPONSE", "OCR page mapping is incomplete"
                )
            grouped: dict[int, list[str]] = {}
            for page_number, image_text in zip(page_numbers, result.pages):
                grouped.setdefault(page_number, []).append(image_text.text)
            merged = [
                OcrPage(
                    page=number,
                    text="\n\n".join(value for value in texts if value).strip(),
                )
                for number, texts in grouped.items()
            ]
            return OcrResult(
                text="\n\n".join(page.text for page in merged if page.text),
                provider=result.provider,
                warnings=result.warnings,
                pages=merged,
            )
        finally:
            for image in images:
                image.close()

    def _extract_text_from_images(
        self, images: list[Image.Image], cancel_event: threading.Event, until: float
    ) -> OcrResult:
        warnings: list[str] = []
        stop = GenerationStop(cancel_event, until)

        # 1. Try Primary Provider (Option 2: Vision VLM by default)
        if self.primary_provider is not None:
            try:
                started_at = time.perf_counter()
                result = self.primary_provider.extract_text(
                    images, cancel_event=cancel_event, deadline_monotonic=until
                )
                logger.info(
                    "OCR primary extraction succeeded via %s in %.2fs",
                    result.provider,
                    time.perf_counter() - started_at,
                )
                return OcrResult(
                    text=result.text,
                    provider=result.provider,
                    warnings=[*warnings, *result.warnings],
                    pages=result.pages,
                )
            except GenerationInterrupted:
                # A stop is not a provider failure: no fallback runs after it.
                raise
            except Exception as error:  # noqa: BLE001  OCR backends can raise anything; mapped to a typed error
                logger.warning(
                    "OCR primary provider failed (%s); attempting fallback",
                    type(error).__name__,
                )
                warnings.append(f"PRIMARY_OCR_FAILED_{type(error).__name__}")

        stop.raise_if_stopped()

        # 2. Try Fallback Provider (Option 1: Lightweight OCR)
        if self.fallback_provider is not None:
            try:
                started_at = time.perf_counter()
                result = self.fallback_provider.extract_text(
                    images, cancel_event=cancel_event, deadline_monotonic=until
                )
                logger.info(
                    "OCR fallback extraction succeeded via %s in %.2fs",
                    result.provider,
                    time.perf_counter() - started_at,
                )
                return OcrResult(
                    text=result.text,
                    provider=result.provider,
                    warnings=[*warnings, "FALLBACK_OCR_USED"],
                    pages=result.pages,
                )
            except GenerationInterrupted:
                raise
            except Exception as error:  # noqa: BLE001  OCR backends can raise anything; mapped to a typed error
                logger.error(
                    "OCR fallback provider also failed: %s", type(error).__name__
                )
                warnings.append(f"FALLBACK_OCR_FAILED_{type(error).__name__}")

        raise OcrRuntimeError(
            "OCR_ALL_PROVIDERS_FAILED",
            "OCR providers could not extract text from the document",
        )

    async def aclose(self) -> None:
        """Stop admission, wait for the real load/OCR work, then release the models.
        Safe to call more than once."""
        await self._tasks.aclose()
        providers = (self.primary_provider, self.fallback_provider)
        self.primary_provider = self.fallback_provider = None
        for provider in providers:
            if provider is not None:
                provider.close()
        if self._owns_pdf:
            await self._pdf.aclose()
