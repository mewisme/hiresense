"""Synthetic PDF fixtures shared by the Python and Node tests.

    python mixed_pdf.py <out.pdf>          # mixed native + scanned PDF
    python mixed_pdf.py <out.pdf> --wide   # one page, one lossless 2401x19 image

mixed_pdf (2 pages, all images are 80x80 RGB):
  page 1  native text "Native contact header" + 1 image (red)    -> imageIndex 0
  page 2  no native text + 2 images (green, blue)                -> imageIndex 0, 1
  So the manifest is [{page:1,imageIndex:0,width:80,height:80},
                      {page:2,imageIndex:0,width:80,height:80},
                      {page:2,imageIndex:1,width:80,height:80}]
  and native extraction reports text "Native contact header", pages [{page:1,...}],
  hasImages true, warnings ["PAGE_2_NO_EXTRACTABLE_TEXT"].

wide_scan_pdf (1 page): one uncompressed lossless DeviceRGB image of exactly
  2401x19 pixels, white except pixel (x=2399, y=17) = (5, 9, 13).
"""

import io
import sys

from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    NumberObject,
)

MIXED_PDF_NATIVE_TEXT = "Native contact header"
MIXED_PDF_IMAGE_SIZE = (80, 80)
WIDE_IMAGE_SIZE = (2401, 19)
WIDE_PIXEL = ((2399, 17), (5, 9, 13))


def native_page(writer):
    page = writer.add_blank_page(width=240, height=240)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/Font"): DictionaryObject(
                {NameObject("/F1"): writer._add_object(font)}
            )
        }
    )
    stream = DecodedStreamObject()
    stream.set_data(
        f"BT /F1 12 Tf 10 200 Td ({MIXED_PDF_NATIVE_TEXT}) Tj ET".encode("ascii")
    )
    page[NameObject("/Contents")] = writer._add_object(stream)
    return page


def scan_page(color):
    stream = io.BytesIO()
    with Image.new("RGB", MIXED_PDF_IMAGE_SIZE, color) as image:
        image.save(stream, format="PDF")
    return PdfReader(io.BytesIO(stream.getvalue())).pages[0]


def mixed_pdf() -> bytes:
    writer = PdfWriter()
    first = native_page(writer)
    first.merge_page(scan_page("red"))
    second = scan_page("green")
    second.merge_translated_page(scan_page("blue"), 100, 0, expand=True)
    writer.add_page(second)
    stream = io.BytesIO()
    writer.write(stream)
    return stream.getvalue()


def wide_scan_pdf() -> bytes:
    width, height = WIDE_IMAGE_SIZE
    with Image.new("RGB", WIDE_IMAGE_SIZE, "white") as picture:
        picture.putpixel(WIDE_PIXEL[0], WIDE_PIXEL[1])
        raw = picture.tobytes()
    writer = PdfWriter()
    page = writer.add_blank_page(width=240, height=24)
    image = DecodedStreamObject()
    image.set_data(raw)
    image.update(
        {
            NameObject("/Type"): NameObject("/XObject"),
            NameObject("/Subtype"): NameObject("/Image"),
            NameObject("/Width"): NumberObject(width),
            NameObject("/Height"): NumberObject(height),
            NameObject("/ColorSpace"): NameObject("/DeviceRGB"),
            NameObject("/BitsPerComponent"): NumberObject(8),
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
    content.set_data(b"q 240 0 0 19 0 0 cm /Im0 Do Q")
    page[NameObject("/Contents")] = writer._add_object(content)
    stream = io.BytesIO()
    writer.write(stream)
    return stream.getvalue()


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] != "--wide"):
        sys.exit("usage: python mixed_pdf.py <out.pdf> [--wide]")
    with open(sys.argv[1], "wb") as handle:
        handle.write(wide_scan_pdf() if len(sys.argv) == 3 else mixed_pdf())
