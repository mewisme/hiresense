import json
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Response,
    UploadFile,
    status,
)

from app.api.dependencies import get_ocr_runtime, get_pdf_tools
from app.ocr.errors import OcrRuntimeError
from app.ocr.runtime import OcrRuntime
from app.pdf.document import MAX_PDF_PAGES, PdfDocumentError, read_pdf_upload
from app.pdf.service import PdfToolService
from app.schemas.pdf_tools import (
    ImageSelection,
    PdfImageEntry,
    PdfImageManifest,
    PdfNativePage,
    PdfNativeTextResponse,
    PdfOcrPage,
    PdfOcrResponse,
)

router = APIRouter(prefix="/tools", tags=["pdf-tools-v2"])

_OCR_REQUEST_ERRORS = frozenset(
    {
        "PDF_IMAGE_BUDGET_EXCEEDED",
        "OCR_NO_IMAGES",
        "OCR_PDF_UNREADABLE",
    }
)


def _parse_page_numbers(raw: str | None) -> list[int] | None:
    """`pageNumbers` form field: absent is every page, else a JSON array of unique
    absolute 1-based page numbers (1..MAX_PDF_PAGES). An empty array selects none."""
    if raw is None:
        return None
    try:
        value = json.loads(raw)
    except ValueError:
        value = None
    if (
        not isinstance(value, list)
        or any(
            type(page) is not int or not 1 <= page <= MAX_PDF_PAGES for page in value
        )
        or len(set(value)) != len(value)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "PDF_PAGE_NUMBERS_INVALID",
                "message": (
                    "pageNumbers must be a JSON array of unique page numbers "
                    f"between 1 and {MAX_PDF_PAGES}"
                ),
            },
        )
    return value


def _pdf_http_error(error: PdfDocumentError) -> HTTPException:
    return HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    )


@router.post(
    "/pdf/extract-native",
    response_model=PdfNativeTextResponse,
    response_model_by_alias=True,
)
async def extract_native(
    file: Annotated[UploadFile, File()],
    pdf: Annotated[PdfToolService, Depends(get_pdf_tools)],
) -> PdfNativeTextResponse:
    try:
        data = await read_pdf_upload(file)
        result = await pdf.extract_native(data)
    except PdfDocumentError as error:
        raise _pdf_http_error(error) from error
    return PdfNativeTextResponse(
        page_count=result.page_count,
        warnings=result.warnings,
        pages=[PdfNativePage(page=item.page, text=item.text) for item in result.pages],
        links=result.links,
        has_images=result.has_images,
    )


@router.post(
    "/pdf/image-manifest", response_model=PdfImageManifest, response_model_by_alias=True
)
async def image_manifest(
    file: Annotated[UploadFile, File()],
    pdf: Annotated[PdfToolService, Depends(get_pdf_tools)],
) -> PdfImageManifest:
    try:
        data = await read_pdf_upload(file)
        refs = await pdf.image_manifest(data)
    except PdfDocumentError as error:
        raise _pdf_http_error(error) from error
    return PdfImageManifest(
        images=[
            PdfImageEntry(
                page=ref.page,
                image_index=ref.index,
                width=ref.width,
                height=ref.height,
                largest=ref.largest,
            )
            for ref in refs
        ]
    )


@router.post(
    "/pdf/image",
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}},
)
async def pdf_image(
    file: Annotated[UploadFile, File()],
    page: Annotated[int, Form(ge=1)],
    image_index: Annotated[int, Form(ge=0, alias="imageIndex")],
    pdf: Annotated[PdfToolService, Depends(get_pdf_tools)],
) -> Response:
    try:
        data = await read_pdf_upload(file)
        png = await pdf.render_image(data, page, image_index)
    except PdfDocumentError as error:
        raise _pdf_http_error(error) from error
    return Response(content=png, media_type="image/png")


@router.post("/ocr/pdf", response_model=PdfOcrResponse, response_model_by_alias=True)
async def ocr_pdf(
    file: Annotated[UploadFile, File()],
    image_selection: Annotated[ImageSelection, Form(alias="imageSelection")],
    runtime: Annotated[OcrRuntime, Depends(get_ocr_runtime)],
    page_numbers: Annotated[str | None, Form(alias="pageNumbers")] = None,
) -> PdfOcrResponse:
    pages = _parse_page_numbers(page_numbers)
    try:
        data = await read_pdf_upload(file)
        # The runtime applies the same header/size/page/encryption gate before it
        # considers whether OCR is enabled, and opens the PDF only once.
        result = await runtime.extract_text_from_pdf_bytes(data, image_selection, pages)
    except PdfDocumentError as error:
        raise _pdf_http_error(error) from error
    except OcrRuntimeError as error:
        raise HTTPException(
            status_code=(
                status.HTTP_422_UNPROCESSABLE_CONTENT
                if error.code in _OCR_REQUEST_ERRORS
                else status.HTTP_503_SERVICE_UNAVAILABLE
            ),
            detail={"code": error.code, "message": error.message},
        ) from error
    return PdfOcrResponse(
        text=result.text,
        provider=result.provider,
        warnings=result.warnings,
        pages=[PdfOcrPage(page=item.page, text=item.text) for item in result.pages],
    )
