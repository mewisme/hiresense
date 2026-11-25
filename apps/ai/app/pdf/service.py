"""PDF tools that load no model: native text, image manifest, raster rendering, and
the images OCR reads.

PyMuPDF does not support multithreaded use, so every operation runs in one
dedicated spawned worker process, one at a time. The task that waits for the worker
is owned by the service, so the slot is freed only when the worker really finished,
whatever happened to the request that started it.
"""

import asyncio
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from typing import Any

from app.core.metrics import AiMetrics
from app.core.settings import OcrSettings
from app.core.tasks import OwnedTasks
from app.pdf.document import PdfDocumentError
from app.pdf.images import ImageSelection, PdfImageRef
from app.pdf.native_text import PdfNativeTextResult
from app.pdf.worker import WorkerOutcome, exit_with_parent, run_in_worker


class PdfToolService:
    def __init__(self, settings: OcrSettings, metrics: AiMetrics) -> None:
        # Read live: pixel limits are applied as configured at call time.
        self._settings = settings
        self._metrics = metrics
        self._tasks = OwnedTasks()
        self._slot = asyncio.Semaphore(1)
        self._executor: ProcessPoolExecutor | None = None

    # ---- operations ----------------------------------------------------------

    async def validate(self, data: bytes, *, deadline: float | None = None) -> None:
        """Raises `PdfDocumentError` for invalid, encrypted, empty or oversized PDFs."""
        await self._run("validate", data, deadline=deadline)

    async def extract_native(self, data: bytes) -> PdfNativeTextResult:
        with self._metrics.measure_parser("pdf_native_text"):
            return await self._run("native_text", data)

    async def image_manifest(self, data: bytes) -> list[PdfImageRef]:
        return await self._run("list_images", data, **self._limits())

    async def render_image(self, data: bytes, page: int, image_index: int) -> bytes:
        return await self._run(
            "render_image", data, page=page, image_index=image_index, **self._limits()
        )

    async def ocr_images(
        self, data: bytes, selection: ImageSelection, *, deadline: float | None = None
    ) -> list[tuple[int, bytes]]:
        """(absolute page, lossless RGB PNG) for the images OCR reads."""
        return await self._run(
            "ocr_images", data, deadline=deadline, selection=selection, **self._limits()
        )

    def _limits(self) -> dict[str, int]:
        return {
            "max_image_pixels": self._settings.max_image_pixels,
            "max_document_pixels": self._settings.max_document_pixels,
        }

    # ---- worker process ------------------------------------------------------

    async def _run(
        self,
        operation: str,
        data: bytes,
        *,
        deadline: float | None = None,
        **options: Any,
    ) -> Any:
        """`deadline` (event-loop time) bounds this waiter only; the worker keeps going
        and `TimeoutError` is raised."""
        if deadline is None:
            await self._slot.acquire()
        else:
            async with asyncio.timeout_at(deadline):
                await self._slot.acquire()
        try:
            task = self._tasks.start(self._worker_owned(operation, data, options))
        except BaseException:
            self._slot.release()
            raise
        return self._unwrap(await self._tasks.wait(task, deadline=deadline))

    async def _worker_owned(
        self, operation: str, data: bytes, options: dict[str, Any]
    ) -> WorkerOutcome:
        try:
            executor = self._worker_executor()
            try:
                return await asyncio.get_running_loop().run_in_executor(
                    executor, run_in_worker, operation, data, options
                )
            except BrokenProcessPool:
                # The pool is unusable after a worker death; the next request gets a new one.
                self._discard_executor(executor)
                raise RuntimeError("PDF worker failed") from None
        finally:
            self._slot.release()

    def _worker_executor(self) -> ProcessPoolExecutor:
        if self._executor is None:
            # spawn: no forked CUDA/Transformers state, and the same on Windows.
            self._executor = ProcessPoolExecutor(
                max_workers=1,
                mp_context=multiprocessing.get_context("spawn"),
                initializer=exit_with_parent,
            )
        return self._executor

    def _discard_executor(self, executor: ProcessPoolExecutor) -> None:
        if self._executor is executor:
            self._executor = None
        executor.shutdown(wait=False, cancel_futures=True)

    @staticmethod
    def _unwrap(outcome: WorkerOutcome) -> Any:
        if outcome.kind == "ok":
            return outcome.value
        if (
            outcome.kind == "rejected"
            and outcome.code is not None
            and outcome.message is not None
            and outcome.status_code is not None
        ):
            raise PdfDocumentError(outcome.code, outcome.message, outcome.status_code)
        raise RuntimeError("PDF worker failed")

    # ---- lifetime ------------------------------------------------------------

    async def aclose(self) -> None:
        """Stop admitting work, wait for the real work, then end the worker process."""
        await self._tasks.aclose()
        executor, self._executor = self._executor, None
        if executor is not None:
            await asyncio.to_thread(executor.shutdown, wait=True)
