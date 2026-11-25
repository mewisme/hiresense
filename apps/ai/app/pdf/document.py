"""Shared PDF input limits and the upload gate for every PDF/OCR tool route."""

from typing import TYPE_CHECKING

if TYPE_CHECKING:  # keep the web framework out of the worker process
    from fastapi import UploadFile

MAX_PDF_UPLOAD_BYTES = 15 * 1024 * 1024  # matches the API resume upload limit
MAX_PDF_PAGES = 50
PDF_HEADER = b"%PDF-"


class PdfDocumentError(Exception):
    """A rejected PDF. `status_code` is the HTTP status the tool routes answer with."""

    def __init__(self, code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


async def read_pdf_upload(file: "UploadFile") -> bytes:
    """The upload bytes after the header and size checks (never more than the limit)."""
    data = await file.read(MAX_PDF_UPLOAD_BYTES + 1)
    if len(data) > MAX_PDF_UPLOAD_BYTES:
        raise PdfDocumentError("PDF_TOO_LARGE", "Uploaded PDF exceeds 15 MB", 413)
    if not data.startswith(PDF_HEADER):
        raise PdfDocumentError("INVALID_PDF_HEADER", "Uploaded file is not a valid PDF")
    return data
