"""Everything that touches PyMuPDF runs here, in one dedicated worker process.

PyMuPDF does not support multithreaded use, so the service never calls it from a
thread. The worker receives bytes and returns plain data only: a custom exception
does not survive pickling, and a worker failure must not carry the document or a
traceback across the process boundary.
"""

import multiprocessing
import os
import threading
from dataclasses import dataclass
from typing import Any, Literal

import pymupdf

from app.pdf.document import MAX_PDF_PAGES, PdfDocumentError
from app.pdf.images import collect_ocr_images, list_pdf_images, render_pdf_image_png
from app.pdf.native_text import extract_native_pdf_text


@dataclass(frozen=True, slots=True)
class WorkerOutcome:
    kind: Literal["ok", "rejected", "failed"]
    value: Any = None
    code: str | None = None
    message: str | None = None
    status_code: int | None = None


def exit_with_parent() -> None:
    """Initializer of the worker process: end it when the service dies, even when the
    service is killed outright and never runs its shutdown."""
    parent = multiprocessing.parent_process()
    if parent is None:
        return

    def watch() -> None:
        parent.join()
        os._exit(0)

    threading.Thread(target=watch, name="pdf-worker-parent-watch", daemon=True).start()


def open_pdf(data: bytes) -> Any:
    """Open a PDF, rejecting invalid, encrypted, empty and oversized documents."""
    try:
        document = pymupdf.open(stream=data, filetype="pdf")
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        raise PdfDocumentError("INVALID_PDF", "Unable to read PDF document") from None
    try:
        if document.is_encrypted or document.needs_pass:
            raise PdfDocumentError(
                "PDF_ENCRYPTED", "Encrypted PDF documents are not supported"
            )
        page_count = document.page_count
        if page_count == 0:
            raise PdfDocumentError(
                "PDF_NO_PAGES", "PDF document does not contain any pages"
            )
        if page_count > MAX_PDF_PAGES:
            raise PdfDocumentError(
                "PDF_TOO_MANY_PAGES", f"PDF exceeds {MAX_PDF_PAGES} pages"
            )
    except PdfDocumentError:
        document.close()
        raise
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        document.close()
        raise PdfDocumentError("INVALID_PDF", "Unable to read PDF document") from None
    return document


def _render(
    document: Any,
    *,
    page: int,
    image_index: int,
    max_image_pixels: int,
    max_document_pixels: int,
) -> bytes:
    # The same listing (and budget gate) as the manifest runs before any decode.
    refs = list_pdf_images(
        document,
        max_image_pixels=max_image_pixels,
        max_document_pixels=max_document_pixels,
    )
    ref = next(
        (item for item in refs if item.page == page and item.index == image_index), None
    )
    if ref is None:
        raise PdfDocumentError("PDF_IMAGE_NOT_FOUND", "The PDF has no such image")
    return render_pdf_image_png(document, ref, max_image_pixels=max_image_pixels)


OPERATIONS = {
    "validate": lambda document: None,
    "native_text": extract_native_pdf_text,
    "list_images": list_pdf_images,
    "render_image": _render,
    "ocr_images": collect_ocr_images,
}


def run_in_worker(
    operation: str, data: bytes, options: dict[str, Any]
) -> WorkerOutcome:
    """Entry point of the worker process (picklable, top level)."""
    try:
        if operation == "probe":  # starts the worker process; no document involved
            return WorkerOutcome(kind="ok")
        document = open_pdf(data)
        try:
            return WorkerOutcome(
                kind="ok", value=OPERATIONS[operation](document, **options)
            )
        finally:
            document.close()
    except PdfDocumentError as error:
        return WorkerOutcome(
            kind="rejected",
            code=error.code,
            message=error.message,
            status_code=error.status_code,
        )
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        return WorkerOutcome(kind="failed")
