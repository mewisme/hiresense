"""PDF tools that load no model: native text, image manifest, raster rendering, and
the images OCR reads.

PyMuPDF does not support multithreaded use, so every operation runs in one
dedicated spawned worker process, one at a time. Admission is bounded: one running
operation and at most `MAX_WAITING` waiters; anything beyond fails at once with
`PDF_BUSY`. Every operation carries a monotonic deadline from admission that covers
the wait too. The task that waits for the worker is owned by the service, so the
slot is freed only by that owner: when the worker finished, or when the deadline
hit while it ran, in which case the owner kills the process pool first.
"""

import asyncio
import logging
import multiprocessing
from collections import deque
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

logger = logging.getLogger(__name__)

MAX_WAITING = 2
OPERATION_BUDGET_SECONDS = 25.0
_PROBE_BUDGET_SECONDS = 5.0


def _unavailable(code: str, message: str) -> PdfDocumentError:
    return PdfDocumentError(code, message, 503)


class PdfToolService:
    def __init__(self, settings: OcrSettings, metrics: AiMetrics) -> None:
        # Read live: pixel limits are applied as configured at call time.
        self._settings = settings
        self._metrics = metrics
        self._tasks = OwnedTasks()
        # True while one operation owns the worker, from admission until its owner
        # task released it. Waiters are served first come, first served.
        self._active = False
        self._waiters: deque[asyncio.Future[bool]] = deque()
        self._executor: ProcessPoolExecutor | None = None
        self._recycling = False
        self._failed = False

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
        self,
        data: bytes,
        selection: ImageSelection,
        *,
        page_numbers: list[int] | None = None,
        deadline: float | None = None,
    ) -> list[tuple[int, bytes]]:
        """(absolute page, lossless RGB PNG) for the images OCR reads. `page_numbers`
        (absolute, 1-based) limits the pages whose images are decoded."""
        return await self._run(
            "ocr_images",
            data,
            deadline=deadline,
            selection=selection,
            page_numbers=page_numbers,
            **self._limits(),
        )

    def _limits(self) -> dict[str, int]:
        return {
            "max_image_pixels": self._settings.max_image_pixels,
            "max_document_pixels": self._settings.max_document_pixels,
        }

    # ---- admission and worker process ----------------------------------------

    async def _run(
        self,
        operation: str,
        data: bytes,
        *,
        deadline: float | None = None,
        **options: Any,
    ) -> Any:
        """`deadline` (event-loop time) can only shorten the 25 s operation budget; it
        covers the wait for the worker and the operation."""
        loop = asyncio.get_running_loop()
        budget_end = loop.time() + OPERATION_BUDGET_SECONDS
        deadline = budget_end if deadline is None else min(deadline, budget_end)
        await self._admit(deadline)
        try:
            if loop.time() >= deadline:
                # Waited out the whole budget: the worker was never started.
                raise self._timeout()
            task = self._tasks.start(
                self._worker_owned(operation, data, options, deadline)
            )
        except BaseException:
            self._release_slot()
            raise
        # The owner enforces the deadline; a cancelled caller never frees the slot.
        return self._unwrap(await self._tasks.wait(task))

    async def _admit(self, deadline: float) -> None:
        if self._tasks.closing:
            raise self._closed()
        if not self._active:
            self._active = True
            return
        if len(self._waiters) >= MAX_WAITING:
            raise _unavailable("PDF_BUSY", "PDF processing is busy")
        waiter: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
        self._waiters.append(waiter)
        try:
            async with asyncio.timeout_at(deadline):
                await waiter
        except BaseException as error:
            granted = (
                waiter.done() and not waiter.cancelled() and waiter.exception() is None
            )
            if granted:
                # The slot was handed over just as this waiter gave up: pass it on.
                self._release_slot()
            else:
                waiter.cancel()
                if waiter in self._waiters:
                    self._waiters.remove(waiter)
            if isinstance(error, TimeoutError):
                raise self._timeout() from None
            raise

    def _release_slot(self) -> None:
        """Hand the slot to the next live waiter, or free it."""
        while self._waiters:
            waiter = self._waiters.popleft()
            if not waiter.done():
                waiter.set_result(True)
                return
        self._active = False

    @staticmethod
    def _timeout() -> PdfDocumentError:
        return _unavailable("PDF_WORKER_TIMEOUT", "PDF processing timed out")

    @staticmethod
    def _closed() -> PdfDocumentError:
        return _unavailable("PDF_UNAVAILABLE", "PDF tools are shutting down")

    async def _worker_owned(
        self, operation: str, data: bytes, options: dict[str, Any], deadline: float
    ) -> WorkerOutcome:
        try:
            executor = self._worker_executor()
            try:
                # `submit` itself raises on a pool that already broke.
                future = asyncio.get_running_loop().run_in_executor(
                    executor, run_in_worker, operation, data, options
                )
                async with asyncio.timeout_at(deadline):
                    outcome = await future
                self._failed = False
                return outcome
            except TimeoutError:
                # The worker is stuck mid-operation: only killing its process frees it.
                await self._recycle(executor)
                raise self._timeout() from None
            except BrokenProcessPool:
                # The pool is unusable after a worker death; the next request gets a new one.
                self._failed = True
                self._discard_executor(executor)
                raise _unavailable("PDF_WORKER_FAILED", "PDF worker failed") from None
        finally:
            self._release_slot()

    def _worker_executor(self) -> ProcessPoolExecutor:
        if self._executor is None:
            try:
                # spawn: no forked CUDA/Transformers state, and the same on Windows.
                self._executor = ProcessPoolExecutor(
                    max_workers=1,
                    mp_context=multiprocessing.get_context("spawn"),
                    initializer=exit_with_parent,
                )
            except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
                self._failed = True
                raise _unavailable("PDF_WORKER_FAILED", "PDF worker failed") from None
        return self._executor

    def _discard_executor(self, executor: ProcessPoolExecutor) -> None:
        if self._executor is executor:
            self._executor = None
        executor.shutdown(wait=False, cancel_futures=True)

    async def _recycle(self, executor: ProcessPoolExecutor) -> None:
        self._recycling = True
        try:
            if self._executor is executor:
                self._executor = None
            try:
                await asyncio.to_thread(executor.kill_workers)
            except Exception as error:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
                self._failed = True
                logger.warning("PDF worker pool kill failed (%s)", type(error).__name__)
        finally:
            self._recycling = False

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
        raise _unavailable("PDF_WORKER_FAILED", "PDF worker failed")

    # ---- readiness -----------------------------------------------------------

    def readiness_error(self) -> tuple[str, str] | None:
        """Why PDF tools cannot serve right now. A pool that was never created is
        ready: it is made lazily by the first operation."""
        if self._tasks.closing:
            return ("PDF_UNAVAILABLE", "PDF tools are shutting down")
        if self._recycling:
            return ("PDF_WORKER_RECYCLING", "PDF worker is being recycled")
        if self._failed:
            return ("PDF_WORKER_FAILED", "PDF worker failed")
        return None

    async def check_ready(self) -> tuple[str, str] | None:
        """`readiness_error`, after a failed pool had the chance to start a new one:
        an idle failed service runs a no-document probe in a fresh worker."""
        error = self.readiness_error()
        if error is None or not self._failed or self._active:
            return error
        if self._executor is not None:
            self._discard_executor(self._executor)
        loop = asyncio.get_running_loop()
        try:
            await self._run("probe", b"", deadline=loop.time() + _PROBE_BUDGET_SECONDS)
        except PdfDocumentError:
            return self.readiness_error()
        self._failed = False
        return self.readiness_error()

    # ---- lifetime ------------------------------------------------------------

    async def aclose(self) -> None:
        """Stop admitting work, fail the waiters, wait for the running operation (its
        own deadline bounds it), then end the worker process."""
        closing = self._closed()
        waiters, self._waiters = list(self._waiters), deque()
        for waiter in waiters:
            if not waiter.done():
                waiter.set_exception(closing)
        await self._tasks.aclose()
        executor, self._executor = self._executor, None
        if executor is not None:
            await asyncio.to_thread(executor.shutdown, wait=True)
