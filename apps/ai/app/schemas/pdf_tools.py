"""Wire contract of the PDF/OCR tool routes (see packages/types/src/ai-inference.ts)."""

from typing import Literal

from pydantic import Field

from app.schemas.inference import CamelModel

ImageSelection = Literal["all", "largest"]


class PdfNativePage(CamelModel):
    """1-based page and its raw PyMuPDF text; the backend normalises and joins pages."""

    page: int = Field(ge=1)
    text: str


class PdfNativeTextResponse(CamelModel):
    page_count: int = Field(ge=1)
    warnings: list[str]
    pages: list[PdfNativePage]
    links: list[str]
    has_images: bool


class PdfImageEntry(CamelModel):
    page: int = Field(ge=1)
    image_index: int = Field(ge=0)
    width: int = Field(ge=1)
    height: int = Field(ge=1)
    largest: bool


class PdfImageManifest(CamelModel):
    images: list[PdfImageEntry]


class PdfOcrPage(CamelModel):
    page: int = Field(ge=1)
    text: str


class PdfOcrResponse(CamelModel):
    text: str
    provider: str
    warnings: list[str]
    pages: list[PdfOcrPage]
