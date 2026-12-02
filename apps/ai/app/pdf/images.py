"""PDF images through PyMuPDF: listing from the image dictionaries, lossless RGB
rendering, and the images OCR reads. Worker-process code only (PyMuPDF is not
thread-safe)."""

import logging
from dataclasses import dataclass
from typing import Any, Literal

import pymupdf

from app.pdf.document import PdfDocumentError

logger = logging.getLogger(__name__)

ImageSelection = Literal["all", "largest"]


def budget_exceeded() -> PdfDocumentError:
    return PdfDocumentError(
        "PDF_IMAGE_BUDGET_EXCEEDED", "Scanned PDF images exceed the processing limit"
    )


class PixelBudget:
    """Per-image and per-document raster limits, checked before an image is retained."""

    def __init__(self, max_image_pixels: int, max_document_pixels: int) -> None:
        self._max_image_pixels = max_image_pixels
        self._max_document_pixels = max_document_pixels
        self._document_pixels = 0

    def admit(self, width: int, height: int) -> None:
        pixels = width * height
        if (
            pixels > self._max_image_pixels
            or self._document_pixels + pixels > self._max_document_pixels
        ):
            raise budget_exceeded()
        self._document_pixels += pixels


@dataclass(frozen=True, slots=True)
class PdfImageRef:
    """One image of one page. `page` is 1-based, `index` 0-based within the page."""

    page: int
    index: int
    xref: int
    width: int
    height: int
    largest: bool = False


def _page_entries(document: Any, page_number: int) -> list[tuple[Any, ...]]:
    try:
        return list(document.get_page_images(page_number - 1, full=True))
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        raise PdfDocumentError(
            "PDF_IMAGE_UNREADABLE", "PDF images could not be listed"
        ) from None


def list_pdf_images(
    document: Any, *, max_image_pixels: int, max_document_pixels: int
) -> list[PdfImageRef]:
    """Every image of every page, in page then page-index order.

    The per-image and per-document pixel budgets are checked on the declared sizes
    before any image data is decoded or returned.
    """
    refs: list[PdfImageRef] = []
    document_pixels = 0
    for page_number in range(1, document.page_count + 1):
        entries = _page_entries(document, page_number)
        largest = _largest_index(document, entries)
        for index, entry in enumerate(entries):
            xref, width, height = entry[0], entry[2], entry[3]
            if (
                not isinstance(width, int)
                or not isinstance(height, int)
                or width <= 0
                or height <= 0
            ):
                raise PdfDocumentError(
                    "PDF_IMAGE_UNREADABLE", "A PDF image has no usable size"
                )
            pixels = width * height
            document_pixels += pixels
            if pixels > max_image_pixels or document_pixels > max_document_pixels:
                raise budget_exceeded()
            refs.append(
                PdfImageRef(page_number, index, xref, width, height, index == largest)
            )
    return refs


def render_pdf_image_png(
    document: Any, ref: PdfImageRef, *, max_image_pixels: int
) -> bytes:
    """Lossless RGB PNG at the original size. The size is checked before conversion."""
    try:
        pixmap = pymupdf.Pixmap(document, ref.xref)
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        raise PdfDocumentError(
            "PDF_IMAGE_UNREADABLE", "A PDF image could not be decoded"
        ) from None
    if pixmap.width * pixmap.height > max_image_pixels:
        raise budget_exceeded()
    try:
        return _rgb_pixmap_from(pixmap).tobytes("png")
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        raise PdfDocumentError(
            "PDF_IMAGE_UNREADABLE", "A PDF image could not be decoded"
        ) from None


def _raw_size(document: Any, xref: int) -> int:
    try:
        return len(document.xref_stream_raw(xref))
    except Exception:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
        return 0


def _largest_index(document: Any, entries: list[tuple[Any, ...]]) -> int:
    """Index of the page image with the most stream data (first on ties); -1 when
    the page has none. Compressed stream size needs no decode and no pixel read."""
    if len(entries) <= 1:
        return len(entries) - 1
    sizes = [_raw_size(document, entry[0]) for entry in entries]
    return sizes.index(max(sizes))


def collect_ocr_images(
    document: Any,
    *,
    selection: ImageSelection,
    page_numbers: list[int] | None = None,
    max_image_pixels: int,
    max_document_pixels: int,
) -> list[tuple[int, bytes]]:
    """(absolute 1-based page, lossless RGB PNG) of the images OCR reads.

    `all` fails the document when an image cannot be decoded; `largest` keeps the page
    image with the most stream data (first on ties) and skips it when undecodable.
    Declared sizes are checked first, then the actual size of each decoded image.
    `page_numbers` (absolute, 1-based, unique) restricts the pages before any image of
    them is looked at; `None` is every page.
    """
    strict = selection == "all"
    budget = PixelBudget(max_image_pixels, max_document_pixels)
    collected: list[tuple[int, bytes]] = []
    if page_numbers is None:
        pages = range(1, document.page_count + 1)
    else:
        if any(not 1 <= page <= document.page_count for page in page_numbers):
            raise PdfDocumentError(
                "PDF_PAGE_NUMBERS_INVALID", "A requested page is not in the PDF"
            )
        if not page_numbers:
            return []
        pages = sorted(set(page_numbers))
    for page_number in pages:
        entries = _page_entries(document, page_number)
        for entry in entries:
            declared = (
                entry[2] * entry[3]
                if isinstance(entry[2], int) and isinstance(entry[3], int)
                else 0
            )
            if declared > max_image_pixels:
                raise budget_exceeded()
        if not entries:
            continue
        selected = entries if strict else [entries[_largest_index(document, entries)]]
        for entry in selected:
            try:
                pixmap = pymupdf.Pixmap(document, entry[0])
            except Exception as error:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
                if strict:
                    raise PdfDocumentError(
                        "OCR_PDF_UNREADABLE", "A PDF image could not be decoded"
                    ) from None
                logger.warning(
                    "Failed to decode page %s image (%s)",
                    page_number,
                    type(error).__name__,
                )
                continue
            budget.admit(pixmap.width, pixmap.height)
            try:
                png = _rgb_pixmap_from(pixmap).tobytes("png")
            except Exception as error:  # noqa: BLE001  untrusted PDF parser can raise anything; mapped to a typed error
                if strict:
                    raise PdfDocumentError(
                        "OCR_PDF_UNREADABLE", "A PDF image could not be decoded"
                    ) from None
                logger.warning(
                    "Failed to decode page %s image (%s)",
                    page_number,
                    type(error).__name__,
                )
                continue
            collected.append((page_number, png))
    if not collected:
        raise PdfDocumentError("OCR_NO_IMAGES", "PDF contains no decodable images")
    return collected


def _rgb_pixmap_from(pixmap: Any) -> Any:
    if (
        pixmap.colorspace is None
        or pixmap.colorspace.name != "DeviceRGB"
        or pixmap.alpha
    ):
        pixmap = pymupdf.Pixmap(pymupdf.csRGB, pixmap)
        if pixmap.alpha:
            pixmap = pymupdf.Pixmap(pixmap, 0)
    return pixmap
