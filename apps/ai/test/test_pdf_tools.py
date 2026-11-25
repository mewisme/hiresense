import io
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image
from pypdf import PdfWriter

sys.path.insert(0, str(Path(__file__).parent / "fixtures"))
from app.ocr.runtime import OcrRuntimeState
from app.pdf.document import MAX_PDF_PAGES, MAX_PDF_UPLOAD_BYTES
from mixed_pdf import (
    MIXED_PDF_IMAGE_SIZE,
    MIXED_PDF_NATIVE_TEXT,
    WIDE_IMAGE_SIZE,
    WIDE_PIXEL,
    mixed_pdf,
    native_page,
    wide_scan_pdf,
)
from support import AppTestCase, client_for, services_of


def pdf_with(pages: int) -> bytes:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=100, height=100)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def encrypted_pdf() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.encrypt("secret")
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def text_only_pdf() -> bytes:
    writer = PdfWriter()
    native_page(writer)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def upload(data: bytes):
    return {"file": ("cv.pdf", data, "application/pdf")}


class RasterTracker:
    """Fails the test if any image raster is decoded through PyMuPDF."""

    def __enter__(self):
        import pymupdf

        self.patcher = patch.object(
            pymupdf, "Pixmap", side_effect=AssertionError("raster decoded")
        )
        self.patcher.start()
        return self

    def __exit__(self, *exc):
        self.patcher.stop()


class PdfToolsTestCase(AppTestCase):
    async def use_runtime(self, **settings):
        """A running app whose OCR runtime (fake mode) is returned."""
        self.app = await self.start_app(
            ocr={"enabled": True, "mode": "fake", **settings}
        )
        return services_of(self.app).ocr

    def client(self):
        return client_for(self.app)


class NativeExtractionTests(PdfToolsTestCase):
    async def test_mixed_pdf_native_text_pages_and_image_flag(self):
        runtime = await self.use_runtime(enabled=False)
        async with self.client() as client:
            with patch("app.ocr.runtime.load_model") as load:
                response = await client.post(
                    "/v2/tools/pdf/extract-native", files=upload(mixed_pdf())
                )
            load.assert_not_called()
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["pages"][0]["text"].strip(), MIXED_PDF_NATIVE_TEXT)
        del body["pages"][0]["text"]
        self.assertEqual(
            body,
            {
                "pageCount": 2,
                "warnings": [],
                "pages": [{"page": 1}, {"page": 2, "text": ""}],
                "links": [],
                "hasImages": True,
            },
        )
        self.assertEqual(runtime.state, OcrRuntimeState.DISABLED)

    async def test_text_only_and_empty_documents_succeed_so_the_backend_decides_on_ocr(
        self,
    ):
        await self.use_runtime()
        async with self.client() as client:
            native = await client.post(
                "/v2/tools/pdf/extract-native", files=upload(text_only_pdf())
            )
            empty = await client.post(
                "/v2/tools/pdf/extract-native", files=upload(pdf_with(2))
            )
        self.assertEqual(native.json()["hasImages"], False)
        self.assertEqual(
            native.json()["pages"][0]["text"].strip(), MIXED_PDF_NATIVE_TEXT
        )
        self.assertEqual(empty.status_code, 200)
        data = empty.json()
        self.assertEqual(
            (data["pages"], data["hasImages"], data["warnings"]),
            ([{"page": 1, "text": ""}, {"page": 2, "text": ""}], False, []),
        )
        self.assertEqual(data["pageCount"], 2)

    async def test_native_pass_never_loads_ocr_even_when_enabled(self):
        runtime = await self.use_runtime(eager_load=False)
        async with self.client() as client:
            with patch("app.ocr.runtime.load_model") as load:
                response = await client.post(
                    "/v2/tools/pdf/extract-native", files=upload(mixed_pdf())
                )
            load.assert_not_called()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(runtime.state, OcrRuntimeState.UNINITIALIZED)

    def test_listing_and_native_text_never_decode_a_raster(self):
        # The worker runs in a child process in production; its entry point is the
        # same function, so the raster guard is applied to it directly.
        from app.pdf.worker import run_in_worker

        with RasterTracker():
            native = run_in_worker("native_text", mixed_pdf(), {})
            listing = run_in_worker(
                "list_images",
                mixed_pdf(),
                {"max_image_pixels": 25_000_000, "max_document_pixels": 100_000_000},
            )
        self.assertEqual(native.kind, "ok")
        self.assertEqual(native.value.pages[0].text.strip(), MIXED_PDF_NATIVE_TEXT)
        self.assertTrue(native.value.has_images)
        self.assertEqual(
            [(r.page, r.index) for r in listing.value], [(1, 0), (2, 0), (2, 1)]
        )

    def test_worker_rejections_are_plain_data_that_survive_pickling(self):
        import pickle

        from app.pdf.worker import run_in_worker

        for data, code in (
            (encrypted_pdf(), "PDF_ENCRYPTED"),
            (pdf_with(MAX_PDF_PAGES + 1), "PDF_TOO_MANY_PAGES"),
        ):
            outcome = pickle.loads(pickle.dumps(run_in_worker("native_text", data, {})))
            self.assertEqual(
                (outcome.kind, outcome.code, outcome.status_code),
                ("rejected", code, 422),
            )
        broken = run_in_worker(
            "native_text", b"%PDF-1.7\nPRIVATE CANDIDATE CONTENT", {}
        )
        self.assertEqual((broken.kind, broken.code), ("rejected", "INVALID_PDF"))
        self.assertNotIn("PRIVATE", repr(broken))


class ImageToolTests(PdfToolsTestCase):
    async def test_manifest_lists_every_image_of_every_page(self):
        await self.use_runtime()
        width, height = MIXED_PDF_IMAGE_SIZE
        async with self.client() as client:
            response = await client.post(
                "/v2/tools/pdf/image-manifest", files=upload(mixed_pdf())
            )
            wide = await client.post(
                "/v2/tools/pdf/image-manifest", files=upload(wide_scan_pdf())
            )
            none = await client.post(
                "/v2/tools/pdf/image-manifest", files=upload(text_only_pdf())
            )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            response.json(),
            {
                "images": [
                    {
                        "page": 1,
                        "imageIndex": 0,
                        "width": width,
                        "height": height,
                        "largest": True,
                    },
                    {
                        "page": 2,
                        "imageIndex": 0,
                        "width": width,
                        "height": height,
                        "largest": True,
                    },
                    {
                        "page": 2,
                        "imageIndex": 1,
                        "width": width,
                        "height": height,
                        "largest": False,
                    },
                ]
            },
        )
        self.assertEqual(
            wide.json(),
            {
                "images": [
                    {
                        "page": 1,
                        "imageIndex": 0,
                        "width": WIDE_IMAGE_SIZE[0],
                        "height": WIDE_IMAGE_SIZE[1],
                        "largest": True,
                    },
                ]
            },
        )
        self.assertEqual(none.json(), {"images": []})

    async def test_image_route_returns_lossless_rgb_png_per_manifest_entry(self):
        await self.use_runtime()
        async with self.client() as client:
            pngs = []
            for page, index in ((1, 0), (2, 0), (2, 1)):
                response = await client.post(
                    "/v2/tools/pdf/image",
                    files=upload(mixed_pdf()),
                    data={"page": page, "imageIndex": index},
                )
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.headers["content-type"], "image/png")
                self.assertEqual(response.content[:8], b"\x89PNG\r\n\x1a\n")
                with Image.open(io.BytesIO(response.content)) as image:
                    self.assertEqual(
                        (image.format, image.mode, image.size),
                        ("PNG", "RGB", MIXED_PDF_IMAGE_SIZE),
                    )
                    pngs.append(image.getpixel((10, 10)))
        red, green, blue = pngs
        self.assertTrue(red[0] > 200 and red[1] < 60 and red[2] < 60, red)
        self.assertTrue(green[1] > 100 and green[0] < 60 and green[2] < 60, green)
        self.assertTrue(blue[2] > 200 and blue[0] < 60 and blue[1] < 60, blue)

    async def test_original_size_and_pixels_are_preserved_exactly(self):
        await self.use_runtime()
        async with self.client() as client:
            response = await client.post(
                "/v2/tools/pdf/image",
                files=upload(wide_scan_pdf()),
                data={"page": 1, "imageIndex": 0},
            )
        self.assertEqual(response.status_code, 200, response.text)
        with Image.open(io.BytesIO(response.content)) as image:
            self.assertEqual(
                image.size, WIDE_IMAGE_SIZE
            )  # 2401 x 19, not downscaled to 2400
            self.assertEqual(
                image.getpixel(WIDE_PIXEL[0]), WIDE_PIXEL[1]
            )  # (2399, 17) == (5, 9, 13)
            self.assertEqual(image.getpixel((0, 0)), (255, 255, 255))

    async def test_unknown_image_is_422_pdf_image_not_found(self):
        await self.use_runtime()
        async with self.client() as client:
            for page, index in ((1, 1), (2, 2), (3, 0), (50, 0)):
                response = await client.post(
                    "/v2/tools/pdf/image",
                    files=upload(mixed_pdf()),
                    data={"page": page, "imageIndex": index},
                )
                self.assertEqual(response.status_code, 422, (page, index))
                self.assertEqual(
                    response.json()["detail"]["code"], "PDF_IMAGE_NOT_FOUND"
                )
            for data in (
                {"page": 0, "imageIndex": 0},
                {"page": 1, "imageIndex": -1},
                {"page": 1},
                {"imageIndex": 0},
            ):
                response = await client.post(
                    "/v2/tools/pdf/image", files=upload(mixed_pdf()), data=data
                )
                self.assertEqual(response.status_code, 422, data)

    def test_pixel_budget_is_checked_before_any_raster_is_allocated(self):
        from app.pdf.worker import run_in_worker

        cases = (
            {
                "max_image_pixels": 100,
                "max_document_pixels": 100_000_000,
            },  # each 80x80 image is over the per-image limit
            {
                "max_image_pixels": 7000,
                "max_document_pixels": 10_000,
            },  # 3 x 6400 > document limit
        )
        for limits in cases:
            with self.subTest(limits=limits):
                with RasterTracker():
                    manifest = run_in_worker("list_images", mixed_pdf(), limits)
                    image = run_in_worker(
                        "render_image",
                        mixed_pdf(),
                        {"page": 1, "image_index": 0, **limits},
                    )
                # OCR admits the actual decoded size too, so it may decode before refusing.
                ocr = run_in_worker(
                    "ocr_images", mixed_pdf(), {"selection": "all", **limits}
                )
                for outcome in (manifest, image, ocr):
                    self.assertEqual(
                        (outcome.kind, outcome.code),
                        ("rejected", "PDF_IMAGE_BUDGET_EXCEEDED"),
                    )

    async def test_pixel_budget_answers_422_on_the_routes(self):
        cases = (
            {"max_image_pixels": 100},
            {"max_image_pixels": 7000, "max_document_pixels": 10_000},
        )
        for settings in cases:
            with self.subTest(settings=settings):
                await self.use_runtime(**settings)
                async with self.client() as client:
                    manifest = await client.post(
                        "/v2/tools/pdf/image-manifest", files=upload(mixed_pdf())
                    )
                    image = await client.post(
                        "/v2/tools/pdf/image",
                        files=upload(mixed_pdf()),
                        data={"page": 1, "imageIndex": 0},
                    )
                for response in (manifest, image):
                    self.assertEqual(response.status_code, 422)
                    self.assertEqual(
                        response.json()["detail"]["code"], "PDF_IMAGE_BUDGET_EXCEEDED"
                    )

    def test_decoded_size_over_budget_is_rejected_before_conversion(self):
        from app.pdf.worker import run_in_worker

        limits = {
            "max_image_pixels": 6400,
            "max_document_pixels": 100_000_000,
        }  # declared sizes fit exactly
        ok = run_in_worker(
            "render_image", mixed_pdf(), {"page": 1, "image_index": 0, **limits}
        )
        self.assertEqual(ok.kind, "ok")

        class Bigger:
            width = height = 4000

            @property
            def colorspace(self):
                raise AssertionError("converted an over-budget raster")

        with patch("app.pdf.images.pymupdf.Pixmap", lambda *args, **kwargs: Bigger()):
            outcome = run_in_worker(
                "render_image", mixed_pdf(), {"page": 1, "image_index": 0, **limits}
            )
        self.assertEqual(
            (outcome.kind, outcome.code), ("rejected", "PDF_IMAGE_BUDGET_EXCEEDED")
        )


class SharedValidationTests(PdfToolsTestCase):
    ROUTES = (
        ("/v2/tools/pdf/extract-native", {}),
        ("/v2/tools/pdf/image-manifest", {}),
        ("/v2/tools/pdf/image", {"page": 1, "imageIndex": 0}),
        ("/v2/tools/ocr/pdf", {"imageSelection": "all"}),
    )

    async def assert_all_routes(self, data: bytes, status: int, code: str):
        await self.use_runtime()
        async with self.client() as client:
            for path, form in self.ROUTES:
                response = await client.post(path, files=upload(data), data=form)
                self.assertEqual(
                    response.status_code, status, f"{path}: {response.text[:200]}"
                )
                self.assertEqual(response.json()["detail"]["code"], code, path)

    async def test_invalid_header(self):
        await self.assert_all_routes(b"not a pdf", 422, "INVALID_PDF_HEADER")

    async def test_oversized_upload(self):
        await self.assert_all_routes(
            b"%PDF-" + b"0" * MAX_PDF_UPLOAD_BYTES, 413, "PDF_TOO_LARGE"
        )

    async def test_exactly_the_limit_is_not_too_large(self):
        await self.use_runtime()
        data = b"%PDF-" + b"0" * (MAX_PDF_UPLOAD_BYTES - 5)
        async with self.client() as client:
            response = await client.post(
                "/v2/tools/pdf/extract-native", files=upload(data)
            )
        self.assertEqual(response.json()["detail"]["code"], "INVALID_PDF")

    async def test_unreadable_pdf_with_valid_header(self):
        await self.assert_all_routes(
            b"%PDF-1.7\nthis is not a document", 422, "INVALID_PDF"
        )

    async def test_encrypted_pdf(self):
        await self.assert_all_routes(encrypted_pdf(), 422, "PDF_ENCRYPTED")

    async def test_too_many_pages(self):
        await self.assert_all_routes(
            pdf_with(MAX_PDF_PAGES + 1), 422, "PDF_TOO_MANY_PAGES"
        )

    async def test_fifty_pages_is_allowed(self):
        await self.use_runtime()
        async with self.client() as client:
            response = await client.post(
                "/v2/tools/pdf/extract-native", files=upload(pdf_with(MAX_PDF_PAGES))
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["pageCount"], MAX_PDF_PAGES)

    async def test_no_pages(self):
        writer = PdfWriter()
        output = io.BytesIO()
        writer.write(output)
        await self.assert_all_routes(output.getvalue(), 422, "PDF_NO_PAGES")

    async def test_error_bodies_never_echo_document_content(self):
        await self.use_runtime()
        data = b"%PDF-1.7\nPRIVATE CANDIDATE CONTENT"
        async with self.client() as client:
            for path, form in self.ROUTES:
                response = await client.post(path, files=upload(data), data=form)
                self.assertNotIn("PRIVATE", response.text, path)


class OcrToolTests(PdfToolsTestCase):
    async def test_ocr_route_maps_text_to_absolute_pages_with_blank_pages_kept(self):
        runtime = await self.use_runtime()
        async with self.client() as client:
            response = await client.post(
                "/v2/tools/ocr/pdf",
                files=upload(mixed_pdf()),
                data={"imageSelection": "all"},
            )
            largest = await client.post(
                "/v2/tools/ocr/pdf",
                files=upload(mixed_pdf()),
                data={"imageSelection": "largest"},
            )
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual(set(data), {"text", "provider", "warnings", "pages"})
        self.assertEqual(data["provider"], "fake_ocr")
        self.assertEqual([page["page"] for page in data["pages"]], [1, 2])
        self.assertIn("Nguyễn Mậu Minh", data["pages"][0]["text"])
        self.assertEqual(data["pages"][1]["text"], "")
        self.assertEqual(data["text"], data["pages"][0]["text"])
        self.assertEqual(largest.status_code, 200)
        self.assertEqual([page["page"] for page in largest.json()["pages"]], [1, 2])
        self.assertTrue(runtime.is_ready())

    async def test_invalid_selection_and_missing_selection_are_422(self):
        await self.use_runtime()
        async with self.client() as client:
            for form in ({"imageSelection": "first"}, {}):
                response = await client.post(
                    "/v2/tools/ocr/pdf", files=upload(mixed_pdf()), data=form
                )
                self.assertEqual(response.status_code, 422, form)

    async def test_runtime_failures_use_stable_codes_and_statuses(self):
        runtime = await self.use_runtime()
        async with self.client() as client:
            no_images = await client.post(
                "/v2/tools/ocr/pdf",
                files=upload(text_only_pdf()),
                data={"imageSelection": "all"},
            )
            self.assertEqual(
                (no_images.status_code, no_images.json()["detail"]["code"]),
                (422, "OCR_NO_IMAGES"),
            )
            runtime.settings.max_image_pixels = 100
            budget = await client.post(
                "/v2/tools/ocr/pdf",
                files=upload(mixed_pdf()),
                data={"imageSelection": "all"},
            )
            self.assertEqual(
                (budget.status_code, budget.json()["detail"]["code"]),
                (422, "PDF_IMAGE_BUDGET_EXCEEDED"),
            )
            other = await self.start_app(ocr={"enabled": False})
            async with client_for(other) as other_client:
                response = await other_client.post(
                    "/v2/tools/ocr/pdf",
                    files=upload(mixed_pdf()),
                    data={"imageSelection": "all"},
                )
            self.assertEqual(
                (response.status_code, response.json()["detail"]["code"]),
                (503, "OCR_DISABLED"),
            )
            failing_app = await self.start_app(ocr={"enabled": True, "mode": "fake"})
            failing = services_of(failing_app).ocr
            await failing.initialize()
            with patch.object(
                failing.primary_provider,
                "extract_text",
                side_effect=RuntimeError("PRIVATE provider detail"),
            ):
                async with client_for(failing_app) as failing_client:
                    response = await failing_client.post(
                        "/v2/tools/ocr/pdf",
                        files=upload(mixed_pdf()),
                        data={"imageSelection": "all"},
                    )
            self.assertEqual(
                (response.status_code, response.json()["detail"]["code"]),
                (503, "OCR_ALL_PROVIDERS_FAILED"),
            )
            self.assertNotIn("PRIVATE", response.text)

    def test_service_imports_no_http_or_remote_provider_client(self):
        import re

        pattern = re.compile(
            r"^\s*(?:import|from)\s+(?:httpx|requests|aiohttp|openai|anthropic)\b",
            re.MULTILINE,
        )
        root = Path(__file__).resolve().parents[1] / "app"
        offenders = [
            str(path.relative_to(root))
            for path in root.rglob("*.py")
            if pattern.search(path.read_text(encoding="utf-8"))
        ]
        self.assertEqual(offenders, [])


class NativeTextEngineTests(unittest.TestCase):
    CAMBRIA_CV = (
        Path(__file__).resolve().parents[3]
        / "data/seed/cv/chuyen-vien-tu-van-dau-tu-dinh-cu"
    )

    def test_keeps_vietnamese_tone_marks(self):
        matches = list(self.CAMBRIA_CV.glob("*__0190.pdf"))
        if not matches:
            self.skipTest("seed CV fixture not present")
        import unicodedata

        from app.pdf.worker import run_in_worker

        outcome = run_in_worker("native_text", matches[0].read_bytes(), {})
        # Raw engine text: composed and line-trimmed here, as the backend does.
        text = "\n".join(
            line.strip()
            for page in outcome.value.pages
            for line in unicodedata.normalize("NFC", page.text).splitlines()
        )
        self.assertIn("HỒ SƠ ỨNG TUYỂN", text)
        self.assertIn("Chuyên viên tư vấn giáo dục", text)
        # sidebar label stays on its own line, not merged into the body
        self.assertIn("Hồ sơ nghề\nnghiệp\nChuyên viên", text)

    def test_unreadable_document_is_rejected_when_pymupdf_cannot_open_it(self):
        from app.pdf import worker

        # There is no second engine: an open failure is a rejected document, never
        # an empty or substituted text.
        with patch.object(worker.pymupdf, "open", side_effect=RuntimeError("boom")):
            outcome = worker.run_in_worker("native_text", mixed_pdf(), {})
        self.assertEqual(
            (outcome.kind, outcome.code, outcome.status_code),
            ("rejected", "INVALID_PDF", 422),
        )
