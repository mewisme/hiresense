import asyncio
import io
import sys
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from PIL import Image
from pypdf import PdfWriter

sys.path.insert(0, str(Path(__file__).parent / "fixtures"))
from app.core.generation import GenerationInterrupted
from app.core.settings import OcrSettings
from app.ocr.base import OcrPage, OcrResult
from app.ocr.errors import OcrRuntimeError
from app.ocr.fake import FakeOcrProvider
from app.ocr.lightweight_provider import LightweightOcrProvider
from app.ocr.runtime import OcrRuntime, OcrRuntimeState
from app.ocr.vision_vlm_provider import VisionVlmOcrProvider
from app.pdf.document import PdfDocumentError
from mixed_pdf import mixed_pdf, scan_page


class OcrRuntimeTests(unittest.IsolatedAsyncioTestCase):
    def test_scoped_environment_configures_ocr_runtime(self) -> None:
        with patch.dict(
            "os.environ",
            {
                "AI_OCR_ENABLED": "true",
                "AI_OCR_MODE": "lightweight",
                "AI_OCR_VISION_DEVICE": "cpu",
            },
            clear=True,
        ):
            runtime = OcrRuntime(OcrSettings())
        self.assertEqual(runtime.state, OcrRuntimeState.UNINITIALIZED)
        self.assertEqual(runtime.settings.mode, "lightweight")
        self.assertEqual(runtime.settings.vision_device, "cpu")
        self.assertEqual(runtime.settings.vision_model, "Qwen/Qwen2-VL-2B-Instruct")

    def test_legacy_and_remote_environment_do_not_configure_ocr(self) -> None:
        with patch.dict(
            "os.environ",
            {
                "OCR_ENABLED": "true",
                "OCR_VISION_DEVICE": "cpu",
                "AI_OCR_API_BASE_URL": "https://remote.example",
                "AI_OCR_HTTP_OCR_URL": "http://localhost:9000/ocr",
            },
            clear=True,
        ):
            settings = OcrSettings()
        self.assertFalse(settings.enabled)
        self.assertEqual(settings.vision_device, "cuda")
        # Remote/HTTP OCR belongs to the Node backend, not to this service.
        self.assertFalse(hasattr(settings, "api_base_url"))
        self.assertFalse(hasattr(settings, "http_ocr_url"))
        with (
            patch.dict("os.environ", {"AI_OCR_MODE": "openai-compatible"}, clear=True),
            self.assertRaises(ValueError),
        ):
            OcrSettings()

    def test_disabled_by_default(self) -> None:
        runtime = OcrRuntime(OcrSettings(enabled=False))
        self.assertEqual(runtime.state, OcrRuntimeState.DISABLED)
        self.assertFalse(runtime.is_ready())
        self.assertIsNone(runtime.readiness_error())

    async def test_fake_ocr_lifecycle_and_extraction(self) -> None:
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        self.assertEqual(runtime.state, OcrRuntimeState.UNINITIALIZED)
        self.assertIsNone(runtime.readiness_error())

        await runtime.initialize()
        self.assertTrue(runtime.is_ready())
        self.assertIsNone(runtime.readiness_error())

        result = await runtime.extract_text_from_images(
            [Image.new("RGB", (100, 100), color="white")]
        )
        self.assertIsInstance(result, OcrResult)
        self.assertEqual(result.provider, "fake_ocr")
        self.assertIn("Nguyễn Mậu Minh", result.text)
        self.assertIn("NodeJS Backend Intern", result.text)

    async def test_fallback_chain_when_primary_fails(self) -> None:
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        runtime.state = OcrRuntimeState.READY

        class FailingProvider:
            def load(self) -> None:
                pass

            def extract_text(self, images: list[Image.Image], **kwargs) -> OcrResult:
                raise RuntimeError("Vision VLM CUDA OOM")

        runtime.primary_provider = FailingProvider()
        runtime.fallback_provider = FakeOcrProvider()
        result = await runtime.extract_text_from_images(
            [Image.new("RGB", (50, 50), color="white")]
        )

        self.assertEqual(result.provider, "fake_ocr")
        self.assertIn("FALLBACK_OCR_USED", result.warnings)

    async def test_cancelled_waiter_preserves_one_owned_load(self):
        started, release = threading.Event(), threading.Event()
        calls = []

        class ControlledProvider(FakeOcrProvider):
            def load(self):
                calls.append(1)
                started.set()
                if not release.wait(5):
                    raise RuntimeError("test release timed out")

        runtime = OcrRuntime(OcrSettings(enabled=True, eager_load=False, mode="fake"))
        with patch("app.ocr.runtime.FakeOcrProvider", ControlledProvider):
            first = asyncio.create_task(runtime.ensure_available())
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 3))
                with self.assertRaises(OcrRuntimeError) as raised:
                    await runtime.ensure_available()
                self.assertEqual(raised.exception.code, "OCR_RUNTIME_LOADING")
                first.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await first
                self.assertEqual(runtime.state, OcrRuntimeState.LOADING)
                self.assertFalse(runtime._initialization_task.cancelled())
            finally:
                release.set()
                await runtime.initialize()
            self.assertEqual(calls, [1])
            self.assertTrue(runtime.is_ready())

    async def test_disabled_runtime_and_empty_images_do_not_load(self):
        runtime = OcrRuntime(OcrSettings(enabled=False))
        with self.assertRaises(OcrRuntimeError) as raised:
            await runtime.extract_text_from_images([])
        self.assertEqual(raised.exception.code, "OCR_NO_IMAGES")
        with self.assertRaises(OcrRuntimeError) as raised:
            await runtime.ensure_available()
        self.assertEqual(raised.exception.code, "OCR_DISABLED")
        with self.assertRaises(OcrRuntimeError) as raised:
            await runtime.extract_text_from_pdf_bytes(mixed_pdf(), "all")
        self.assertEqual(raised.exception.code, "OCR_DISABLED")


def scan_pdf_bytes(pages: int = 1) -> bytes:
    output = io.BytesIO()
    images = [Image.new("RGB", (80, 80), "white") for _ in range(pages)]
    images[0].save(output, format="PDF", save_all=True, append_images=images[1:])
    return output.getvalue()


def blank_then_scan_pdf() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.add_page(scan_page("green"))
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def undecodable_scan_pdf() -> bytes:
    """One page whose only image is a JPEG2000 stream that is not an image."""
    from pypdf.generic import (
        DecodedStreamObject,
        DictionaryObject,
        NameObject,
        NumberObject,
        StreamObject,
    )

    writer = PdfWriter()
    page = writer.add_blank_page(width=100, height=100)
    image = StreamObject()
    image._data = b"garbage-not-an-image"
    image.update(
        {
            NameObject("/Type"): NameObject("/XObject"),
            NameObject("/Subtype"): NameObject("/Image"),
            NameObject("/Width"): NumberObject(10),
            NameObject("/Height"): NumberObject(10),
            NameObject("/ColorSpace"): NameObject("/DeviceRGB"),
            NameObject("/BitsPerComponent"): NumberObject(8),
            NameObject("/Filter"): NameObject("/JPXDecode"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/XObject"): DictionaryObject(
                {NameObject("/Im0"): writer._add_object(image)}
            )
        }
    )
    content = DecodedStreamObject()
    content.set_data(b"q 100 0 0 100 0 0 cm /Im0 Do Q")
    page[NameObject("/Contents")] = writer._add_object(content)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


class IndexedProvider(FakeOcrProvider):
    """Returns one transcription per image, in order: A, B, C ..."""

    def extract_text(self, images, **kwargs):
        pages = [
            OcrPage(page=index, text=chr(64 + index))
            for index in range(1, len(images) + 1)
        ]
        return OcrResult(
            text="\n\n".join(page.text for page in pages),
            provider="indexed",
            pages=pages,
        )


class OcrPageMappingTests(unittest.IsolatedAsyncioTestCase):
    async def runtime(self) -> OcrRuntime:
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        with patch("app.ocr.runtime.FakeOcrProvider", IndexedProvider):
            await runtime.initialize()
        return runtime

    async def test_all_selection_maps_every_image_to_its_absolute_pdf_page(self):
        runtime = await self.runtime()
        result = await runtime.extract_text_from_pdf_bytes(mixed_pdf(), "all")
        # Page 1 holds one image, page 2 holds two: never guessed from image order.
        self.assertEqual(
            [(page.page, page.text) for page in result.pages], [(1, "A"), (2, "B\n\nC")]
        )
        self.assertEqual(result.text, "A\n\nB\n\nC")
        self.assertEqual(result.provider, "indexed")

    async def test_largest_selection_keeps_one_image_per_page(self):
        runtime = await self.runtime()
        result = await runtime.extract_text_from_pdf_bytes(mixed_pdf(), "largest")
        self.assertEqual(
            [(page.page, page.text) for page in result.pages], [(1, "A"), (2, "B")]
        )

    async def test_first_image_on_second_page_is_page_two(self):
        runtime = await self.runtime()
        for selection in ("all", "largest"):
            result = await runtime.extract_text_from_pdf_bytes(
                blank_then_scan_pdf(), selection
            )
            self.assertEqual(
                [(page.page, page.text) for page in result.pages], [(2, "A")], selection
            )

    async def test_blank_image_stays_a_page_with_empty_text(self):
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        await runtime.initialize()
        result = await runtime.extract_text_from_pdf_bytes(mixed_pdf(), "all")
        # The fake provider transcribes only the first image: page 2 is blank, not missing.
        self.assertEqual([page.page for page in result.pages], [1, 2])
        self.assertIn("Nguyễn Mậu Minh", result.pages[0].text)
        self.assertEqual(result.pages[1].text, "")

    async def test_undecodable_image_fails_all_but_is_skipped_for_largest(self):
        runtime = await self.runtime()
        broken = undecodable_scan_pdf()
        with self.assertRaises(OcrRuntimeError) as failed:
            await runtime.extract_text_from_pdf_bytes(broken, "all")
        self.assertEqual(failed.exception.code, "OCR_PDF_UNREADABLE")
        with self.assertRaises(OcrRuntimeError) as skipped:
            await runtime.extract_text_from_pdf_bytes(broken, "largest")
        self.assertEqual(skipped.exception.code, "OCR_NO_IMAGES")

    async def test_provider_without_one_entry_per_image_is_rejected(self):
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        await runtime.initialize()
        with (
            patch.object(
                runtime.primary_provider,
                "extract_text",
                return_value=OcrResult(text="all text", provider="fake_ocr"),
            ),
            self.assertRaises(OcrRuntimeError) as raised,
        ):
            await runtime.extract_text_from_pdf_bytes(scan_pdf_bytes(), "all")
        self.assertEqual(raised.exception.code, "OCR_INVALID_RESPONSE")


class ConvertTracker:
    """Records every RGB raster allocated through Image.convert."""

    def __init__(self) -> None:
        self.images: list[Image.Image] = []
        original = Image.Image.convert

        def tracking_convert(image, *args, **kwargs):
            result = original(image, *args, **kwargs)
            self.images.append(result)
            return result

        self.patcher = patch.object(
            Image.Image, "convert", autospec=True, side_effect=tracking_convert
        )

    def __enter__(self):
        self.mock = self.patcher.start()
        return self

    def __exit__(self, *exc):
        self.patcher.stop()

    @staticmethod
    def is_closed(image: Image.Image) -> bool:
        try:
            image.tobytes()
        except ValueError:
            return True
        return False


class BlockingProvider(FakeOcrProvider):
    started = threading.Event()
    release = threading.Event()

    def extract_text(self, images, **kwargs):
        self.started.set()
        if not self.release.wait(5):
            raise RuntimeError("test OCR gate expired")
        return super().extract_text(images, **kwargs)


async def wait_for_free_slot(runtime: OcrRuntime) -> None:
    for _ in range(150):
        if not runtime._document_slot_busy:
            return
        await asyncio.sleep(0.02)
    raise AssertionError("document slot was never released")


class LightweightOcrProviderTests(unittest.IsolatedAsyncioTestCase):
    def test_load_fails_without_tesseract(self):
        provider = LightweightOcrProvider(OcrSettings(enabled=True, mode="lightweight"))
        with (
            patch.dict(sys.modules, {"pytesseract": None}),
            self.assertRaises(RuntimeError),
        ):
            provider.load()
        self.assertIsNone(provider.pytesseract)
        broken = SimpleNamespace(
            pytesseract=SimpleNamespace(tesseract_cmd=None),
            get_tesseract_version=Mock(
                side_effect=OSError("tesseract is not installed")
            ),
        )
        with (
            patch.dict(sys.modules, {"pytesseract": broken}),
            self.assertRaises(RuntimeError),
        ):
            provider.load()
        self.assertIsNone(provider.pytesseract)

    def test_load_fails_when_a_required_language_is_missing(self):
        for installed in (["eng", "osd"], ["vie"], []):
            provider = LightweightOcrProvider(
                OcrSettings(enabled=True, mode="lightweight")
            )
            engine = SimpleNamespace(
                pytesseract=SimpleNamespace(tesseract_cmd=None),
                get_tesseract_version=Mock(return_value="5.3.0"),
                get_languages=Mock(return_value=installed),
            )
            with (
                patch.dict(sys.modules, {"pytesseract": engine}),
                self.assertRaisesRegex(RuntimeError, "language data"),
            ):
                provider.load()
            self.assertIsNone(provider.pytesseract)

    def test_load_succeeds_with_working_tesseract_and_returns_one_page_per_image(self):
        texts = iter([" first ", "   ", "third"])
        working = SimpleNamespace(
            pytesseract=SimpleNamespace(tesseract_cmd=None),
            get_tesseract_version=Mock(return_value="5.3.0"),
            get_languages=Mock(return_value=["eng", "osd", "vie"]),
            image_to_string=Mock(
                side_effect=lambda image, lang=None, timeout=None: next(texts)
            ),
        )
        provider = LightweightOcrProvider(OcrSettings(enabled=True, mode="lightweight"))
        with patch.dict(sys.modules, {"pytesseract": working}):
            provider.load()
        self.assertIsNotNone(provider.pytesseract)
        result = provider.extract_text(
            [Image.new("RGB", (10, 10)) for _ in range(3)],
            cancel_event=threading.Event(),
            deadline_monotonic=time.monotonic() + 30,
        )
        self.assertEqual(result.provider, "tesseract")
        self.assertEqual(result.text, "first\n\nthird")
        # The blank middle image stays an entry, so page mapping never shifts.
        self.assertEqual(
            [(page.page, page.text) for page in result.pages],
            [(1, "first"), (2, ""), (3, "third")],
        )

    async def test_lightweight_mode_runtime_fails_without_an_engine(self):
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="lightweight"))
        with (
            patch.dict(sys.modules, {"pytesseract": None}),
            self.assertRaises(OcrRuntimeError) as raised,
        ):
            await runtime.initialize()
        self.assertEqual(raised.exception.code, "OCR_INIT_FAILED")
        self.assertEqual(runtime.state, OcrRuntimeState.FAILED)
        self.assertFalse(runtime.is_ready())

    async def test_auto_mode_is_ready_with_vision_only(self):
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="auto"))
        with (
            patch(
                "app.ocr.runtime.VisionVlmOcrProvider",
                lambda settings: FakeOcrProvider(),
            ),
            patch.object(
                LightweightOcrProvider,
                "load",
                side_effect=RuntimeError("no OCR engine"),
            ),
        ):
            await runtime.initialize()
        self.assertEqual(runtime.state, OcrRuntimeState.READY)
        self.assertIsNotNone(runtime.primary_provider)
        self.assertIsNone(runtime.fallback_provider)

    async def test_auto_mode_is_ready_with_lightweight_only_and_failed_when_nothing_loads(
        self,
    ):
        only_lightweight = OcrRuntime(OcrSettings(enabled=True, mode="auto"))
        with (
            patch.object(
                VisionVlmOcrProvider, "load", side_effect=RuntimeError("no VLM")
            ),
            patch.object(LightweightOcrProvider, "load", return_value=None),
        ):
            await only_lightweight.initialize()
        self.assertEqual(only_lightweight.state, OcrRuntimeState.READY)
        self.assertIsNone(only_lightweight.primary_provider)
        self.assertIsNotNone(only_lightweight.fallback_provider)

        nothing = OcrRuntime(OcrSettings(enabled=True, mode="auto"))
        with (
            patch.object(
                VisionVlmOcrProvider, "load", side_effect=RuntimeError("no VLM")
            ),
            patch.object(
                LightweightOcrProvider,
                "load",
                side_effect=RuntimeError("no OCR engine"),
            ),
            self.assertRaises(OcrRuntimeError) as raised,
        ):
            await nothing.initialize()
        self.assertEqual(raised.exception.code, "OCR_INIT_FAILED")
        self.assertEqual(nothing.state, OcrRuntimeState.FAILED)

    async def test_provider_failure_logs_exception_class_without_message(self):
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        await runtime.initialize()

        class LeakyProvider:
            def load(self) -> None:
                pass

            def extract_text(self, images, **kwargs):
                raise RuntimeError("PRIVATE CV SENTINEL in provider error")

        runtime.primary_provider = LeakyProvider()
        with (
            self.assertLogs("app.ocr.runtime", "WARNING") as captured,
            self.assertRaises(OcrRuntimeError) as raised,
        ):
            await runtime.extract_text_from_images(
                [Image.new("RGB", (20, 20), "white")]
            )
        self.assertEqual(raised.exception.code, "OCR_ALL_PROVIDERS_FAILED")
        output = "\n".join(captured.output)
        self.assertIn("RuntimeError", output)
        self.assertNotIn("PRIVATE", output)
        self.assertNotIn("PRIVATE", raised.exception.message)


class OcrAdmissionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        BlockingProvider.started = threading.Event()
        BlockingProvider.release = threading.Event()

    async def blocking_runtime(self, **settings) -> OcrRuntime:
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake", **settings))
        self.addAsyncCleanup(runtime.aclose)
        with patch("app.ocr.runtime.FakeOcrProvider", BlockingProvider):
            await runtime.initialize()
        return runtime

    async def test_slow_ocr_times_out_while_slot_stays_busy_until_thread_exit(self):
        runtime = await self.blocking_runtime()
        runtime.settings.timeout_seconds = 0.5
        pdf = scan_pdf_bytes()
        try:
            with ConvertTracker() as first_pass:
                with self.assertRaises(OcrRuntimeError) as raised:
                    await runtime.extract_text_from_pdf_bytes(pdf, "largest")
                self.assertEqual(raised.exception.code, "OCR_TIMEOUT")
                self.assertTrue(BlockingProvider.started.is_set())
                self.assertEqual(len(first_pass.images), 1)
                self.assertTrue(runtime._document_slot_busy)
                # The waiter timing out must not close what the thread is still using.
                self.assertFalse(first_pass.is_closed(first_pass.images[0]))

                allocated = len(first_pass.images)
                with self.assertRaises(OcrRuntimeError) as busy:
                    await runtime.extract_text_from_pdf_bytes(pdf, "largest")
                self.assertEqual(busy.exception.code, "OCR_BUSY")
                probe = Image.new("RGB", (10, 10))
                with self.assertRaises(OcrRuntimeError) as busy_images:
                    await runtime.extract_text_from_images([probe])
                self.assertEqual(busy_images.exception.code, "OCR_BUSY")
                probe.close()
                # Rejected before any RGB allocation.
                self.assertEqual(len(first_pass.images), allocated)
        finally:
            BlockingProvider.release.set()
        await wait_for_free_slot(runtime)
        self.assertTrue(first_pass.is_closed(first_pass.images[0]))
        runtime.settings.timeout_seconds = 5
        result = await runtime.extract_text_from_pdf_bytes(pdf, "largest")
        self.assertEqual(result.provider, "fake_ocr")

    async def test_cancelled_waiter_keeps_slot_and_live_images_until_thread_exit(self):
        runtime = await self.blocking_runtime()
        pdf = scan_pdf_bytes()
        with ConvertTracker() as tracker:
            waiter = asyncio.create_task(
                runtime.extract_text_from_pdf_bytes(pdf, "all")
            )
            self.assertTrue(await asyncio.to_thread(BlockingProvider.started.wait, 3))
            waiter.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await waiter
            self.assertTrue(runtime._document_slot_busy)
            self.assertEqual(len(tracker.images), 1)
            self.assertFalse(tracker.is_closed(tracker.images[0]))
            BlockingProvider.release.set()
            await wait_for_free_slot(runtime)
            self.assertTrue(tracker.is_closed(tracker.images[0]))

    async def test_document_rejected_before_admission_never_claims_the_slot(self):
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        await runtime.initialize()
        with self.assertRaises(PdfDocumentError) as raised:
            await runtime.extract_text_from_pdf_bytes(
                b"%PDF-1.7\nnot a document", "largest"
            )
        self.assertEqual(raised.exception.code, "INVALID_PDF")
        self.assertFalse(runtime._document_slot_busy)
        result = await runtime.extract_text_from_pdf_bytes(scan_pdf_bytes(), "largest")
        self.assertEqual(result.provider, "fake_ocr")
        self.assertFalse(runtime._document_slot_busy)

    async def test_provided_images_are_owned_and_closed_after_extraction(self):
        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        image = Image.new("RGB", (30, 30), "white")
        await runtime.extract_text_from_images([image])
        self.assertTrue(ConvertTracker.is_closed(image))
        self.assertFalse(runtime._document_slot_busy)

    async def test_pixel_budgets_raise_budget_error_and_close_every_image(self):
        cases = (
            {"max_image_pixels": 100},
            {"max_image_pixels": 7000, "max_document_pixels": 10_000},
        )
        for selection in ("all", "largest"):
            for settings, pdf in zip(cases, (scan_pdf_bytes(1), scan_pdf_bytes(2))):
                with self.subTest(settings=settings, selection=selection):
                    runtime = OcrRuntime(
                        OcrSettings(enabled=True, mode="fake", **settings)
                    )
                    self.addAsyncCleanup(runtime.aclose)
                    with (
                        ConvertTracker() as tracker,
                        self.assertRaises(OcrRuntimeError) as raised,
                    ):
                        await runtime.extract_text_from_pdf_bytes(pdf, selection)
                    self.assertEqual(raised.exception.code, "PDF_IMAGE_BUDGET_EXCEEDED")
                    self.assertEqual(
                        raised.exception.message,
                        "Scanned PDF images exceed the processing limit",
                    )
                    # The worker refuses the document: no raster ever reaches this process.
                    self.assertEqual(tracker.images, [])
                    self.assertFalse(runtime._document_slot_busy)


class OcrExecutionTests(unittest.IsolatedAsyncioTestCase):
    """Deadline, cancellation and ownership across lazy load, providers and fallback."""

    async def test_lazy_load_past_the_deadline_times_out_with_one_owned_load(self):
        started, release = threading.Event(), threading.Event()
        loads = []

        class SlowLoad(FakeOcrProvider):
            def load(self):
                loads.append(1)
                started.set()
                if not release.wait(5):
                    raise RuntimeError("test release timed out")
                super().load()

        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake", eager_load=False))
        self.addAsyncCleanup(runtime.aclose)
        runtime.settings.timeout_seconds = 0.3
        with patch("app.ocr.runtime.FakeOcrProvider", SlowLoad):
            try:
                for expected in ("OCR_TIMEOUT", "OCR_RUNTIME_LOADING"):
                    with self.assertRaises(OcrRuntimeError) as raised:
                        await runtime.extract_text_from_pdf_bytes(
                            scan_pdf_bytes(), "largest"
                        )
                    self.assertEqual(raised.exception.code, expected)
                self.assertTrue(started.is_set())
                self.assertEqual(runtime.state, OcrRuntimeState.LOADING)
            finally:
                release.set()
            await runtime.initialize()
        self.assertEqual(loads, [1])
        self.assertTrue(runtime.is_ready())

    async def test_timeout_stops_the_provider_and_never_starts_the_fallback(self):
        seen = {}
        fallback_calls = []

        class Cooperative(FakeOcrProvider):
            def extract_text(self, images, *, cancel_event, deadline_monotonic):
                seen["cancel_event"] = cancel_event
                seen["deadline"] = deadline_monotonic
                if not cancel_event.wait(5):
                    raise RuntimeError("test cancellation gate expired")
                raise GenerationInterrupted("cancelled")

        class Counting(FakeOcrProvider):
            def extract_text(self, images, **kwargs):
                fallback_calls.append(1)
                return super().extract_text(images, **kwargs)

        runtime = OcrRuntime(OcrSettings(enabled=True, mode="fake"))
        self.addAsyncCleanup(runtime.aclose)
        await runtime.initialize()
        runtime.primary_provider, runtime.fallback_provider = Cooperative(), Counting()
        runtime.settings.timeout_seconds = 0.3
        before = time.monotonic()
        with self.assertRaises(OcrRuntimeError) as raised:
            await runtime.extract_text_from_pdf_bytes(scan_pdf_bytes(), "largest")
        self.assertEqual(raised.exception.code, "OCR_TIMEOUT")
        self.assertLessEqual(seen["deadline"], before + 0.3 + 1)
        await wait_for_free_slot(runtime)
        self.assertTrue(seen["cancel_event"].is_set())
        # The interruption is not a provider failure: no fallback and no warning-driven retry.
        self.assertEqual(fallback_calls, [])

    async def test_aclose_waits_for_the_running_document_and_then_releases_providers(
        self,
    ):
        BlockingProvider.started = threading.Event()
        BlockingProvider.release = threading.Event()
        runtime = await OcrAdmissionTests.blocking_runtime(self)
        waiter = asyncio.create_task(
            runtime.extract_text_from_pdf_bytes(scan_pdf_bytes(), "all")
        )
        self.assertTrue(await asyncio.to_thread(BlockingProvider.started.wait, 3))
        closing = asyncio.create_task(runtime.aclose())
        await asyncio.sleep(0.05)
        self.assertFalse(closing.done())  # the real thread is still running
        self.assertIsNotNone(runtime.primary_provider)
        BlockingProvider.release.set()
        await closing
        self.assertIsNone(runtime.primary_provider)
        await runtime.aclose()  # idempotent
        with self.assertRaises((OcrRuntimeError, asyncio.CancelledError)):
            await waiter
        with self.assertRaises(RuntimeError):
            await runtime.extract_text_from_images([Image.new("RGB", (5, 5))])


class OcrProviderDeadlineTests(unittest.TestCase):
    def lightweight(self, image_to_string):
        working = SimpleNamespace(
            pytesseract=SimpleNamespace(tesseract_cmd=None),
            get_tesseract_version=Mock(return_value="5.3.0"),
            get_languages=Mock(return_value=["eng", "vie"]),
            image_to_string=image_to_string,
        )
        provider = LightweightOcrProvider(OcrSettings(enabled=True, mode="lightweight"))
        with patch.dict(sys.modules, {"pytesseract": working}):
            provider.load()
        return provider

    def test_tesseract_receives_the_remaining_deadline_and_never_retries_silently(
        self,
    ):
        timeouts = []

        def image_to_string(image, lang=None, timeout=None):
            timeouts.append((lang, timeout))
            if len(timeouts) == 1:
                return " text "
            raise RuntimeError("engine failed")

        provider = self.lightweight(image_to_string)
        result = provider.extract_text(
            [Image.new("RGB", (10, 10))],
            cancel_event=threading.Event(),
            deadline_monotonic=time.monotonic() + 30,
        )
        self.assertEqual(result.text, "text")
        self.assertEqual([lang for lang, _ in timeouts], ["vie+eng"])
        self.assertTrue(0 < timeouts[0][1] <= 30)
        # An engine error is a provider failure: one call, no default-language retry.
        with self.assertRaises(RuntimeError):
            provider.extract_text(
                [Image.new("RGB", (10, 10))],
                cancel_event=threading.Event(),
                deadline_monotonic=time.monotonic() + 30,
            )
        self.assertEqual([lang for lang, _ in timeouts], ["vie+eng", "vie+eng"])

    def test_expired_deadline_or_cancel_stops_before_tesseract_runs(self):
        calls = Mock(return_value="never")
        provider = self.lightweight(calls)
        with self.assertRaises(GenerationInterrupted):
            provider.extract_text(
                [Image.new("RGB", (10, 10))],
                cancel_event=threading.Event(),
                deadline_monotonic=time.monotonic() - 1,
            )
        cancelled = threading.Event()
        cancelled.set()
        with self.assertRaises(GenerationInterrupted):
            provider.extract_text(
                [Image.new("RGB", (10, 10))],
                cancel_event=cancelled,
                deadline_monotonic=time.monotonic() + 30,
            )
        calls.assert_not_called()

    def test_engine_error_after_the_deadline_is_a_stop_not_a_retry(self):
        expiry = threading.Event()
        calls = []

        def image_to_string(image, lang=None, timeout=None):
            calls.append(lang)
            expiry.set()
            time.sleep(0.05)
            raise RuntimeError("Tesseract process timeout")

        provider = self.lightweight(image_to_string)
        with self.assertRaises(GenerationInterrupted):
            provider.extract_text(
                [Image.new("RGB", (10, 10))],
                cancel_event=threading.Event(),
                deadline_monotonic=time.monotonic() + 0.02,
            )
        self.assertEqual(calls, ["vie+eng"])

    def test_vision_uses_an_rgb_image_directly_and_never_mutates_it(self):
        import torch

        class Inputs(dict):
            input_ids = torch.tensor([[1, 2]])

            def to(self, device):
                return self

        provider = VisionVlmOcrProvider(OcrSettings(enabled=True))
        provider.device = "cpu"
        provider.processor = Mock(return_value=Inputs())
        provider.processor.apply_chat_template.return_value = "prompt"
        provider.processor.batch_decode.return_value = [" page text "]
        provider.model = Mock()
        provider.model.generate.return_value = torch.tensor([[1, 2, 3]])

        small = Image.new("RGB", (100, 80))
        with ConvertTracker() as tracker:
            result = provider.extract_text(
                [small],
                cancel_event=threading.Event(),
                deadline_monotonic=time.monotonic() + 30,
            )
        self.assertEqual(result.text, "page text")
        self.assertIs(provider.processor.call_args.kwargs["images"][0], small)
        self.assertEqual(tracker.images, [])
        self.assertFalse(ConvertTracker.is_closed(small))

        wide = Image.new("RGB", (2400, 10))
        provider.extract_text(
            [wide],
            cancel_event=threading.Event(),
            deadline_monotonic=time.monotonic() + 30,
        )
        resized = provider.processor.call_args.kwargs["images"][0]
        self.assertIsNot(resized, wide)
        self.assertEqual(
            wide.size, (2400, 10)
        )  # the caller's image, kept for the fallback
        self.assertEqual(max(resized.size), 1800)
        self.assertTrue(ConvertTracker.is_closed(resized))

    def test_vision_stop_during_generation_is_never_a_result(self):
        import torch

        class Inputs(dict):
            input_ids = torch.tensor([[1, 2]])

            def to(self, device):
                return self

        event = threading.Event()
        provider = VisionVlmOcrProvider(OcrSettings(enabled=True))
        provider.device = "cpu"
        provider.processor = Mock(return_value=Inputs())
        provider.processor.apply_chat_template.return_value = "prompt"
        provider.processor.batch_decode.return_value = ["partial"]
        provider.model = Mock()

        def generate(**kwargs):
            event.set()
            criteria = kwargs["stopping_criteria"][0]
            self.assertTrue(bool(criteria(torch.tensor([[1, 2]]), None)[0]))
            return torch.tensor([[1, 2, 3]])

        provider.model.generate.side_effect = generate
        with self.assertRaises(GenerationInterrupted):
            provider.extract_text(
                [Image.new("RGB", (10, 10))],
                cancel_event=event,
                deadline_monotonic=time.monotonic() + 30,
            )


if __name__ == "__main__":
    unittest.main()
