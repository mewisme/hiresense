import logging
from dataclasses import dataclass, field
from typing import Any

import pymupdf

logger = logging.getLogger(__name__)
pymupdf.TOOLS.mupdf_display_errors(False)
pymupdf.TOOLS.mupdf_display_warnings(False)


@dataclass(frozen=True, slots=True)
class PdfPageText:
    """1-based page and its raw PyMuPDF text (empty when extraction failed).

    Normalisation, page joining and offsets belong to the backend, which applies the
    same rules to native and OCR text."""

    page: int
    text: str


@dataclass(frozen=True, slots=True)
class PdfNativeTextResult:
    page_count: int
    warnings: list[str]
    pages: list[PdfPageText] = field(default_factory=list)
    links: list[str] = field(default_factory=list)
    has_images: bool = False


def extract_native_pdf_text(document: Any) -> PdfNativeTextResult:
    """The native text layer of an open, validated PyMuPDF document. It never loads a
    model or decodes a raster image, and empty text is a normal result: the backend
    decides whether OCR is needed. PyMuPDF is not thread-safe: call this only from the
    worker process."""
    pages: list[PdfPageText] = []
    links: list[str] = []
    seen_links: set[str] = set()
    warnings: list[str] = []
    has_images = False

    for index in range(1, document.page_count + 1):
        page = None
        try:
            page = document.load_page(index - 1)
            # Content-stream order, not sort=True: sorting interleaves sidebar labels
            # with body lines and breaks section-heading detection.
            page_text = page.get_text("text") or ""
        except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
            page_text = ""
            warnings.append(f"PAGE_{index}_TEXT_EXTRACTION_FAILED")

        if page is not None:
            for link in _page_links(page):
                if link not in seen_links:
                    seen_links.add(link)
                    links.append(link)
            has_images = has_images or _page_has_image(page)
        else:
            has_images = True  # an unreadable page can never hide a scan

        pages.append(PdfPageText(page=index, text=page_text))

    return PdfNativeTextResult(
        page_count=document.page_count,
        warnings=warnings,
        pages=pages,
        links=links,
        has_images=has_images,
    )


def _page_links(page: Any) -> list[str]:
    """http(s)/mailto URIs of the page's links; malformed ones are skipped."""
    try:
        entries = page.get_links()
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        return []
    urls: list[str] = []
    for entry in entries:
        uri = entry.get("uri") if isinstance(entry, dict) else None
        if not uri:
            continue
        url = str(uri).strip()
        if (
            url.lower().startswith(("http://", "https://", "mailto:"))
            and url not in urls
        ):
            urls.append(url)
    return urls


def _page_has_image(page: Any) -> bool:
    """Look for image XObjects in the resource dictionaries without decoding any.

    Unreadable resources count as images so the scan can never hide a scanned page;
    the backend decides later whether anything is usable.
    """
    try:
        return len(page.get_images(full=True)) > 0
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        return True
