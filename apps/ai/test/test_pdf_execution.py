"""PDF worker execution: one operation at a time, process lifetime, failure transport."""

import asyncio
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent / "fixtures"))
from app.core.metrics import AiMetrics
from app.core.settings import OcrSettings
from app.pdf.document import PdfDocumentError
from app.pdf.service import PdfToolService
from app.pdf.worker import WorkerOutcome
from mixed_pdf import MIXED_PDF_NATIVE_TEXT, mixed_pdf
from support import clean_ai_env


def make_service() -> PdfToolService:
    with clean_ai_env():
        return PdfToolService(OcrSettings(), AiMetrics())


class PdfExecutionTests(unittest.IsolatedAsyncioTestCase):
    async def service(self) -> PdfToolService:
        service = make_service()
        self.addAsyncCleanup(service.aclose)
        return service

    async def test_one_worker_two_waiters_and_the_rest_are_busy(self):
        service = await self.service()
        pool = ThreadPoolExecutor(
            max_workers=4
        )  # a wide pool: only the service bounds work
        self.addCleanup(pool.shutdown)
        service._worker_executor = lambda: pool
        lock = threading.Lock()
        state = {"active": 0, "maximum": 0, "started": 0}
        gate = threading.Event()

        def blocking_worker(operation, data, options):
            with lock:
                state["active"] += 1
                state["started"] += 1
                state["maximum"] = max(state["maximum"], state["active"])
            try:
                if not gate.wait(5):
                    raise RuntimeError("test gate expired")
                return WorkerOutcome(kind="ok", value=b"png")
            finally:
                with lock:
                    state["active"] -= 1

        data = mixed_pdf()
        with patch("app.pdf.service.run_in_worker", blocking_worker):
            callers = [
                asyncio.create_task(service.render_image(data, 1, 0)) for _ in range(5)
            ]
            for _ in range(100):
                if state["started"] >= 1:
                    break
                await asyncio.sleep(0.02)
            await asyncio.sleep(0.1)
            self.assertEqual((state["active"], state["started"]), (1, 1))
            # Admission is bounded: the two callers beyond the owner and its two
            # waiters failed at once with PDF_BUSY.
            busy = [task for task in callers if task.done()]
            self.assertEqual(len(busy), 2)
            for task in busy:
                error = task.exception()
                self.assertIsInstance(error, PdfDocumentError)
                self.assertEqual((error.code, error.status_code), ("PDF_BUSY", 503))
            # Cancelling every caller frees no worker: the operation still runs, the
            # slot stays held, and the cancelled waiters left the queue.
            for caller in callers:
                caller.cancel()
            await asyncio.gather(*callers, return_exceptions=True)
            self.assertEqual(state["active"], 1)
            self.assertEqual(len(service._waiters), 0)
            more = [
                asyncio.create_task(service.render_image(data, 1, 0)) for _ in range(2)
            ]
            await asyncio.sleep(0.1)
            self.assertEqual((state["active"], state["started"]), (1, 1))
            gate.set()
            self.assertEqual(await asyncio.gather(*more), [b"png"] * 2)
        self.assertEqual(state["maximum"], 1)
        self.assertEqual(state["active"], 0)

    async def test_a_deadline_bounds_the_wait_and_never_touches_the_worker(self):
        service = await self.service()
        service._active = True  # the worker is busy with something else
        loop = asyncio.get_running_loop()
        with self.assertRaises(PdfDocumentError) as raised:
            await service.validate(mixed_pdf(), deadline=loop.time() + 0.05)
        self.assertEqual(
            (raised.exception.code, raised.exception.status_code),
            ("PDF_WORKER_TIMEOUT", 503),
        )
        self.assertIsNone(service._executor)
        self.assertEqual(len(service._waiters), 0)
        service._release_slot()
        await service.validate(mixed_pdf())

    async def test_a_running_operation_past_its_deadline_kills_the_pool_and_recovers(
        self,
    ):
        service = await self.service()
        release = threading.Event()
        killed: list[object] = []

        class StuckPool(ThreadPoolExecutor):
            def kill_workers(self):
                killed.append(self)
                release.set()  # the killed process is gone: its thread ends
                self.shutdown(wait=False, cancel_futures=True)

        pools = [StuckPool(max_workers=1), ThreadPoolExecutor(max_workers=1)]
        self.addCleanup(lambda: [pool.shutdown() for pool in pools])
        service._worker_executor = lambda: pools.pop(0) if len(pools) > 1 else pools[0]

        def stuck_worker(operation, data, options):
            release.wait(5)
            return WorkerOutcome(kind="ok", value=b"late")

        data = mixed_pdf()
        with (
            patch("app.pdf.service.OPERATION_BUDGET_SECONDS", 0.2),
            patch("app.pdf.service.run_in_worker", stuck_worker),
            self.assertRaises(PdfDocumentError) as raised,
        ):
            await service.render_image(data, 1, 0)
        self.assertEqual(
            (raised.exception.code, raised.exception.status_code),
            ("PDF_WORKER_TIMEOUT", 503),
        )
        self.assertEqual(len(killed), 1)
        # The slot was released only after the kill, and the next call gets a new pool.
        self.assertFalse(service._active)
        self.assertIsNone(service.readiness_error())
        with patch(
            "app.pdf.service.run_in_worker",
            lambda *args: WorkerOutcome(kind="ok", value=b"png"),
        ):
            self.assertEqual(await service.render_image(data, 1, 0), b"png")

    async def test_readiness_follows_closing_recycling_and_failure(self):
        service = make_service()
        self.assertIsNone(service.readiness_error())  # lazy pool, never created
        service._failed = True
        self.assertEqual(service.readiness_error()[0], "PDF_WORKER_FAILED")
        # An idle failed service starts a fresh worker and becomes ready again.
        self.assertIsNone(await service.check_ready())
        self.assertFalse(service._failed)
        service._recycling = True
        self.assertEqual(service.readiness_error()[0], "PDF_WORKER_RECYCLING")
        service._recycling = False
        await service.aclose()
        self.assertEqual(service.readiness_error()[0], "PDF_UNAVAILABLE")

    async def test_every_operation_runs_in_one_child_process_that_ends_with_the_service(
        self,
    ):
        service = await self.service()
        data = mixed_pdf()
        result = await service.extract_native(data)
        self.assertEqual(result.pages[0].text.strip(), MIXED_PDF_NATIVE_TEXT)
        self.assertTrue(result.has_images)
        self.assertEqual(len(await service.image_manifest(data)), 3)
        self.assertTrue((await service.render_image(data, 1, 0)).startswith(b"\x89PNG"))
        self.assertEqual(
            [page for page, _ in await service.ocr_images(data, "all")], [1, 2, 2]
        )
        processes = list(service._executor._processes.values())
        self.assertEqual(len(processes), 1)
        self.assertTrue(processes[0].is_alive())
        await service.aclose()
        self.assertFalse(processes[0].is_alive())
        with self.assertRaises(PdfDocumentError) as closed:
            await service.extract_native(data)
        self.assertEqual(
            (closed.exception.code, closed.exception.status_code),
            ("PDF_UNAVAILABLE", 503),
        )

    async def test_event_loop_keeps_running_while_work_waits_for_its_slot(self):
        service = await self.service()
        service._active = True
        ticks = 0
        stop = False

        async def heartbeat():
            nonlocal ticks
            while not stop:
                ticks += 1
                await asyncio.sleep(0.01)

        beat = asyncio.create_task(heartbeat())
        waiting = asyncio.create_task(service.extract_native(mixed_pdf()))
        await asyncio.sleep(0.2)
        self.assertFalse(waiting.done())
        self.assertGreater(ticks, 5)
        service._release_slot()
        self.assertEqual((await waiting).pages[0].text.strip(), MIXED_PDF_NATIVE_TEXT)
        stop = True
        await beat

    async def test_rejections_cross_the_process_boundary_with_their_http_status(self):
        service = await self.service()
        for data in (b"%PDF-1.7\nnot a document", b"%PDF-1.7\n" + b"0" * 64):
            with self.assertRaises(PdfDocumentError) as raised:
                await service.extract_native(data)
            self.assertEqual(
                (raised.exception.code, raised.exception.status_code),
                ("INVALID_PDF", 422),
            )

    async def test_a_dead_worker_is_a_generic_failure_and_the_next_request_recovers(
        self,
    ):
        service = await self.service()
        await service.extract_native(mixed_pdf())
        for process in service._executor._processes.values():
            process.kill()
        for process in list(service._executor._processes.values()):
            await asyncio.to_thread(process.join, 5)
        with self.assertRaises(PdfDocumentError) as raised:
            await service.extract_native(mixed_pdf())
        self.assertEqual(
            (raised.exception.code, raised.exception.status_code),
            ("PDF_WORKER_FAILED", 503),
        )
        self.assertEqual(service.readiness_error()[0], "PDF_WORKER_FAILED")
        recovered = await service.extract_native(mixed_pdf())
        self.assertEqual(recovered.pages[0].text.strip(), MIXED_PDF_NATIVE_TEXT)
        self.assertIsNone(service.readiness_error())


if __name__ == "__main__":
    unittest.main()
