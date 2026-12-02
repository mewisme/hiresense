"""`/v2` admission: authentication and body caps decided before any body is read,
OCR page selection, and PDF readiness."""

import asyncio
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "fixtures"))
from app.api.embeddings import _cancel_on_disconnect
from app.core.settings import ServiceAuthSettings
from app.core.v2_admission import (
    JSON_REQUEST_LIMIT_BYTES,
    PDF_REQUEST_LIMIT_BYTES,
    V2AdmissionMiddleware,
)
from app.pdf.document import MAX_PDF_UPLOAD_BYTES
from mixed_pdf import mixed_pdf
from pydantic import SecretStr
from support import TEST_KEY, AppTestCase, client_for, services_of

BOUNDARY = "testboundary"
MULTIPART = f"multipart/form-data; boundary={BOUNDARY}"


class RecordingApp:
    def __init__(self) -> None:
        self.called = False

    async def __call__(self, scope, receive, send):
        self.called = True
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})


async def call_middleware(middleware, path, headers, receive):
    sent = []

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "method": "POST",
        "path": path,
        "headers": [(k.encode(), v.encode()) for k, v in headers.items()],
    }
    await middleware(scope, receive, send)
    return sent


def secured() -> tuple[V2AdmissionMiddleware, RecordingApp]:
    inner = RecordingApp()
    settings = ServiceAuthSettings(api_key=SecretStr(TEST_KEY))
    return V2AdmissionMiddleware(inner, service_auth=settings), inner


class AdmissionAsgiTests(unittest.IsolatedAsyncioTestCase):
    async def test_failed_authentication_never_reads_the_body(self):
        middleware, inner = secured()
        reads = 0

        async def receive():
            nonlocal reads
            reads += 1
            return {"type": "http.request", "body": b"x", "more_body": False}

        for headers in (
            {},
            {"authorization": "Bearer wrong"},
            {"authorization": "Basic abc"},
        ):
            sent = await call_middleware(
                middleware, "/v2/tools/pdf/extract-native", headers, receive
            )
            self.assertEqual(sent[0]["status"], 401)
            self.assertIn((b"www-authenticate", b"Bearer"), sent[0]["headers"])
            detail = json.loads(sent[1]["body"])["detail"]
            self.assertEqual(detail["code"], "AI_UNAUTHORIZED")
        self.assertEqual(reads, 0)
        self.assertFalse(inner.called)

    async def test_oversized_declared_length_is_refused_without_reading(self):
        middleware, inner = secured()
        reads = 0

        async def receive():
            nonlocal reads
            reads += 1
            return {"type": "http.request", "body": b"", "more_body": False}

        auth = {"authorization": f"Bearer {TEST_KEY}"}
        cases = (
            (MULTIPART, PDF_REQUEST_LIMIT_BYTES + 1, "PDF_TOO_LARGE"),
            ("application/json", JSON_REQUEST_LIMIT_BYTES + 1, "REQUEST_TOO_LARGE"),
        )
        for content_type, length, code in cases:
            sent = await call_middleware(
                middleware,
                "/v2/embeddings",
                {**auth, "content-type": content_type, "content-length": str(length)},
                receive,
            )
            self.assertEqual(sent[0]["status"], 413)
            self.assertEqual(json.loads(sent[1]["body"])["detail"]["code"], code)
        self.assertEqual((reads, inner.called), (0, False))

    async def test_only_v2_is_guarded(self):
        middleware, inner = secured()

        async def receive():
            return {"type": "http.disconnect"}

        sent = await call_middleware(middleware, "/health", {}, receive)
        self.assertEqual(sent[0]["status"], 204)
        self.assertTrue(inner.called)
        inner.called = False
        sent = await call_middleware(middleware, "/v2x", {}, receive)
        self.assertEqual(sent[0]["status"], 204)  # not /v2 or /v2/*


class StreamedBodyTests(AppTestCase):
    async def test_a_multipart_stream_without_length_is_capped_by_real_bytes(self):
        app = await self.start_app()
        sent = 0

        async def body():
            nonlocal sent
            head = (
                f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="file"; '
                'filename="cv.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-'
            ).encode()
            yield head
            chunk = b"0" * (1024 * 1024)
            for _ in range(MAX_PDF_UPLOAD_BYTES // len(chunk) + 4):
                sent += len(chunk)
                yield chunk
            yield f"\r\n--{BOUNDARY}--\r\n".encode()

        async with client_for(app) as client:
            response = await client.post(
                "/v2/tools/pdf/extract-native",
                content=body(),
                headers={"content-type": MULTIPART},
            )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["detail"]["code"], "PDF_TOO_LARGE")
        # Not forwarded past the cap: the sender was cut off near the limit.
        self.assertLess(sent, PDF_REQUEST_LIMIT_BYTES + 2 * 1024 * 1024)

    async def test_a_json_stream_without_length_is_capped(self):
        app = await self.start_app()

        async def body():
            yield b'{"texts": ["'
            chunk = b"a" * (1024 * 1024)
            for _ in range(JSON_REQUEST_LIMIT_BYTES // len(chunk) + 2):
                yield chunk
            yield b'"], "task": "generic"}'

        async with client_for(app) as client:
            response = await client.post(
                "/v2/embeddings",
                content=body(),
                headers={"content-type": "application/json"},
            )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["detail"]["code"], "REQUEST_TOO_LARGE")

    async def test_authenticated_requests_still_pass_and_unauthenticated_do_not(self):
        app = await self.start_app(api_key=TEST_KEY)
        async with client_for(app) as client:
            denied = await client.get("/v2/inference/profile")
            allowed = await client.get(
                "/v2/inference/profile",
                headers={"Authorization": f"Bearer {TEST_KEY}"},
            )
        self.assertEqual(denied.status_code, 401)
        self.assertEqual(allowed.status_code, 200)
        self.assertIn("x-request-id", denied.headers)


class PageSelectionTests(AppTestCase):
    async def post(self, client, **form):
        return await client.post(
            "/v2/tools/ocr/pdf",
            files={"file": ("cv.pdf", mixed_pdf(), "application/pdf")},
            data={"imageSelection": "all", **form},
        )

    async def test_only_the_selected_pages_are_read(self):
        app = await self.start_app(ocr={"enabled": True, "mode": "fake"})
        async with client_for(app) as client:
            everything = await self.post(client)
            second = await self.post(client, pageNumbers="[2]")
            first = await self.post(client, pageNumbers="[1]")
        self.assertEqual(
            sorted({page["page"] for page in everything.json()["pages"]}), [1, 2]
        )
        self.assertEqual({page["page"] for page in second.json()["pages"]}, {2})
        self.assertEqual({page["page"] for page in first.json()["pages"]}, {1})

    async def test_an_empty_selection_runs_no_ocr(self):
        app = await self.start_app(ocr={"enabled": False})
        async with client_for(app) as client:
            response = await self.post(client, pageNumbers="[]")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["pages"], [])
        self.assertEqual(response.json()["text"], "")

    async def test_invalid_selections_are_422(self):
        app = await self.start_app(ocr={"enabled": True, "mode": "fake"})
        async with client_for(app) as client:
            for raw in (
                "nope",
                "{}",
                "[0]",
                "[51]",
                "[1,1]",
                '["1"]',
                "[true]",
                "[1.5]",
            ):
                response = await self.post(client, pageNumbers=raw)
                self.assertEqual(response.status_code, 422, raw)
                self.assertEqual(
                    response.json()["detail"]["code"], "PDF_PAGE_NUMBERS_INVALID", raw
                )
            # In 1..50 but not in this two-page document.
            response = await self.post(client, pageNumbers="[3]")
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"]["code"], "PDF_PAGE_NUMBERS_INVALID")


class ReadinessTests(AppTestCase):
    async def test_pdf_capability_follows_the_worker_state(self):
        app = await self.start_app()
        pdf = services_of(app).pdf
        async with client_for(app) as client:
            ok = await client.get("/ready", params={"capabilities": "pdf"})
            pdf._recycling = True
            recycling = await client.get("/ready", params={"capabilities": "pdf"})
            pdf._recycling = False
            pdf._failed = True
            recovered = await client.get("/ready", params={"capabilities": "pdf"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(recycling.status_code, 503)
        self.assertEqual(recycling.json()["detail"]["code"], "PDF_WORKER_RECYCLING")
        # A failed pool is given a fresh worker by the probe and serves again.
        self.assertEqual(recovered.status_code, 200)


class DisconnectTests(unittest.IsolatedAsyncioTestCase):
    async def test_a_disconnect_cancels_the_pending_embedding(self):
        class Gone:
            async def is_disconnected(self):
                return True

        pending = asyncio.create_task(asyncio.sleep(30))
        await _cancel_on_disconnect(Gone(), pending)
        with self.assertRaises(asyncio.CancelledError):
            await pending


if __name__ == "__main__":
    unittest.main()
