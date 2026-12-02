//! PDF operations on an open PDFium document. Worker-process code only: PDFium is not
//! thread-safe, so exactly one thread of one process ever calls into it.

use std::{
    io::Cursor,
    path::{Path, PathBuf},
};

use image::{
    DynamicImage, ImageEncoder,
    codecs::png::{CompressionType, FilterType, PngEncoder},
};
use pdfium_render::prelude::*;

use super::{MAX_PDF_PAGES, PdfDocumentError, PixelBudget, budget_exceeded};
use crate::schemas::{ImageSelection, PdfImageEntry, PdfNativePage, PdfNativeTextResponse};

pub const LIBRARY_ENV: &str = "AI_PDFIUM_LIBRARY_PATH";

/// Locates and binds PDFium: `AI_PDFIUM_LIBRARY_PATH` (file or directory), the
/// executable's directory, `./pdfium`, `./vendor/pdfium/bin`, then the system loader.
pub fn bind_pdfium() -> Result<Pdfium, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(configured) = std::env::var(LIBRARY_ENV) {
        let path = PathBuf::from(configured);
        candidates.push(if path.is_dir() { Pdfium::pdfium_platform_library_name_at_path(&path) } else { path });
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(Pdfium::pdfium_platform_library_name_at_path(dir));
    }
    for dir in ["./pdfium", "./vendor/pdfium/bin", "./vendor/pdfium/lib", "./"] {
        candidates.push(Pdfium::pdfium_platform_library_name_at_path(Path::new(dir)));
    }
    for candidate in candidates {
        if candidate.is_file()
            && let Ok(bindings) = Pdfium::bind_to_library(&candidate)
        {
            return Ok(Pdfium::new(bindings));
        }
    }
    Pdfium::bind_to_system_library()
        .map(Pdfium::new)
        .map_err(|_| format!("PDFium library not found; set {LIBRARY_ENV} to the pdfium shared library"))
}

fn unreadable(message: &str) -> PdfDocumentError {
    PdfDocumentError::rejected("PDF_IMAGE_UNREADABLE", message)
}

/// Opens a PDF, rejecting invalid, encrypted, empty and oversized documents.
pub fn open_pdf<'a>(pdfium: &'a Pdfium, data: &'a [u8]) -> Result<PdfDocument<'a>, PdfDocumentError> {
    let document = match pdfium.load_pdf_from_byte_slice(data, None) {
        Ok(document) => document,
        Err(PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError)) => {
            return Err(PdfDocumentError::rejected("PDF_ENCRYPTED", "Encrypted PDF documents are not supported"));
        }
        Err(_) => return Err(PdfDocumentError::rejected("INVALID_PDF", "Unable to read PDF document")),
    };
    let count = document.pages().len() as usize;
    if count == 0 {
        return Err(PdfDocumentError::rejected("PDF_NO_PAGES", "PDF document does not contain any pages"));
    }
    if count > MAX_PDF_PAGES {
        return Err(PdfDocumentError::rejected("PDF_TOO_MANY_PAGES", &format!("PDF exceeds {MAX_PDF_PAGES} pages")));
    }
    Ok(document)
}

/// Where an image sits on a page: the index path through (nested) form XObjects.
struct ImageMeta {
    path: Vec<usize>,
    size: Result<(u32, u32), PdfDocumentError>,
    raw_len: usize,
}

fn visit_images(
    objects: PdfPageObjectsIterator<'_>,
    path: &mut Vec<usize>,
    depth: u8,
    visit: &mut impl FnMut(&[usize], &PdfPageImageObject<'_>),
) {
    for (index, object) in objects.enumerate() {
        path.push(index);
        if let Some(image) = object.as_image_object() {
            visit(path, image);
        } else if depth < 8
            && let Some(form) = object.as_x_object_form_object()
        {
            visit_images(form.iter(), path, depth + 1, visit);
        }
        path.pop();
    }
}

fn navigate<R>(
    objects: PdfPageObjectsIterator<'_>,
    path: &[usize],
    action: &mut Option<impl FnOnce(&PdfPageImageObject<'_>) -> R>,
) -> Option<R> {
    let (first, rest) = path.split_first()?;
    let object = { objects }.nth(*first)?;
    if rest.is_empty() {
        let image = object.as_image_object()?;
        return action.take().map(|run| run(image));
    }
    navigate(object.as_x_object_form_object()?.iter(), rest, action)
}

/// Runs `action` on the image at `path` of `page`.
fn with_image<R>(page: &PdfPage<'_>, path: &[usize], action: impl FnOnce(&PdfPageImageObject<'_>) -> R) -> Option<R> {
    navigate(page.objects().iter(), path, &mut Some(action))
}

/// Every image of a page in drawing order. The compressed stream size (needed only to
/// pick the largest of several images) is read only when there is a choice to make.
fn scan_images(page: &PdfPage<'_>) -> Vec<ImageMeta> {
    let mut found: Vec<ImageMeta> = Vec::new();
    visit_images(page.objects().iter(), &mut Vec::new(), 0, &mut |path, image| {
        found.push(ImageMeta { path: path.to_vec(), size: pixel_size(image), raw_len: 0 });
    });
    if found.len() > 1 {
        for meta in &mut found {
            meta.raw_len =
                with_image(page, &meta.path, |image| image.get_raw_image_data().map(|d| d.len()).unwrap_or(0))
                    .unwrap_or(0);
        }
    }
    found
}

fn page_has_image(page: &PdfPage<'_>) -> bool {
    let mut any = false;
    visit_images(page.objects().iter(), &mut Vec::new(), 0, &mut |_, _| any = true);
    any
}

fn page_links(page: &PdfPage<'_>) -> Vec<String> {
    let mut urls: Vec<String> = Vec::new();
    for link in page.links().iter() {
        let Some(PdfAction::Uri(uri)) = link.action() else { continue };
        let Ok(raw) = uri.uri() else { continue };
        let url = raw.trim().to_owned();
        let lower = url.to_ascii_lowercase();
        let allowed = lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:");
        if allowed && !urls.contains(&url) {
            urls.push(url);
        }
    }
    urls
}

/// The native text layer in content-stream order. Empty text is a normal result: the
/// backend decides whether OCR is needed.
pub fn extract_native_text(document: &PdfDocument<'_>) -> PdfNativeTextResponse {
    let page_count = document.pages().len();
    let mut pages = Vec::with_capacity(page_count as usize);
    let mut links: Vec<String> = Vec::new();
    let mut warnings = Vec::new();
    let mut has_images = false;

    for index in 0..page_count {
        let number = index as u32 + 1;
        match document.pages().get(index) {
            Ok(page) => {
                let text = match page.text() {
                    Ok(text) => normalize_newlines(&text.all()),
                    Err(_) => {
                        warnings.push(format!("PAGE_{number}_TEXT_EXTRACTION_FAILED"));
                        String::new()
                    }
                };
                for link in page_links(&page) {
                    if !links.contains(&link) {
                        links.push(link);
                    }
                }
                has_images = has_images || page_has_image(&page);
                pages.push(PdfNativePage { page: number, text });
            }
            Err(_) => {
                warnings.push(format!("PAGE_{number}_TEXT_EXTRACTION_FAILED"));
                // An unreadable page can never hide a scan.
                has_images = true;
                pages.push(PdfNativePage { page: number, text: String::new() });
            }
        }
    }
    PdfNativeTextResponse { page_count: page_count as u32, warnings, pages, links, has_images }
}

/// PDFium separates lines with CRLF; the backend expects the plain `\n` form.
pub fn normalize_newlines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn pixel_size(image: &PdfPageImageObject<'_>) -> Result<(u32, u32), PdfDocumentError> {
    let width = image.width().map_err(|_| unreadable("A PDF image has no usable size"))?;
    let height = image.height().map_err(|_| unreadable("A PDF image has no usable size"))?;
    let (width, height) = (i64::from(width), i64::from(height));
    if width <= 0 || height <= 0 {
        return Err(unreadable("A PDF image has no usable size"));
    }
    Ok((width as u32, height as u32))
}

/// Index of the page image with the most stream data (first on ties); `None` when the
/// page has none.
fn largest_index(images: &[ImageMeta]) -> Option<usize> {
    let max = images.iter().map(|i| i.raw_len).max()?;
    images.iter().position(|i| i.raw_len == max)
}

/// Every image of every page in page then page-index order; budgets are checked on the
/// declared sizes before any image data is decoded.
pub fn list_images(
    document: &PdfDocument<'_>,
    max_image_pixels: u64,
    max_document_pixels: u64,
) -> Result<Vec<PdfImageEntry>, PdfDocumentError> {
    let mut entries = Vec::new();
    let mut document_pixels: u64 = 0;
    for index in 0..document.pages().len() {
        let page = document.pages().get(index).map_err(|_| unreadable("PDF images could not be listed"))?;
        let images = scan_images(&page);
        let largest = largest_index(&images);
        for (position, image) in images.iter().enumerate() {
            let (width, height) = image.size.clone()?;
            let pixels = u64::from(width) * u64::from(height);
            document_pixels = document_pixels.saturating_add(pixels);
            if pixels > max_image_pixels || document_pixels > max_document_pixels {
                return Err(budget_exceeded());
            }
            entries.push(PdfImageEntry {
                page: index as u32 + 1,
                image_index: position as u32,
                width,
                height,
                largest: Some(position) == largest,
            });
        }
    }
    Ok(entries)
}

fn encode_png(image: &DynamicImage) -> Result<Vec<u8>, ()> {
    let rgb = image.to_rgb8();
    let mut out = Cursor::new(Vec::with_capacity(rgb.len() / 2));
    // Lossless, and consumed at once by OCR or the caller: favour speed over size.
    PngEncoder::new_with_quality(&mut out, CompressionType::Fast, FilterType::Adaptive)
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
        .map_err(|_| ())?;
    Ok(out.into_inner())
}

fn decode_rgb(image: &PdfPageImageObject<'_>, max_image_pixels: u64) -> Result<DynamicImage, PdfDocumentError> {
    let decoded = image.get_raw_image().map_err(|_| unreadable("A PDF image could not be decoded"))?;
    if u64::from(decoded.width()) * u64::from(decoded.height()) > max_image_pixels {
        return Err(budget_exceeded());
    }
    Ok(decoded)
}

/// Lossless RGB PNG at the original size. The size is checked before conversion.
pub fn render_image(
    document: &PdfDocument<'_>,
    page: u32,
    image_index: u32,
    max_image_pixels: u64,
    max_document_pixels: u64,
) -> Result<Vec<u8>, PdfDocumentError> {
    // The same listing (and budget gate) as the manifest runs before any decode.
    let listing = list_images(document, max_image_pixels, max_document_pixels)?;
    if !listing.iter().any(|e| e.page == page && e.image_index == image_index) {
        return Err(PdfDocumentError::rejected("PDF_IMAGE_NOT_FOUND", "The PDF has no such image"));
    }
    let page_object =
        document.pages().get((page - 1) as i32).map_err(|_| unreadable("A PDF image could not be decoded"))?;
    let images = scan_images(&page_object);
    let meta = images
        .get(image_index as usize)
        .ok_or_else(|| PdfDocumentError::rejected("PDF_IMAGE_NOT_FOUND", "The PDF has no such image"))?;
    let decoded = with_image(&page_object, &meta.path, |image| decode_rgb(image, max_image_pixels))
        .ok_or_else(|| unreadable("A PDF image could not be decoded"))??;
    encode_png(&decoded).map_err(|_| unreadable("A PDF image could not be decoded"))
}

/// (absolute 1-based page, lossless RGB PNG) of the images OCR reads.
///
/// `all` fails the document when an image cannot be decoded; `largest` keeps the page
/// image with the most stream data (first on ties) and skips it when undecodable.
pub fn collect_ocr_images(
    document: &PdfDocument<'_>,
    selection: ImageSelection,
    page_numbers: Option<&[u32]>,
    max_image_pixels: u64,
    max_document_pixels: u64,
) -> Result<Vec<(u32, Vec<u8>)>, PdfDocumentError> {
    let strict = selection == ImageSelection::All;
    let mut budget = PixelBudget::new(max_image_pixels, max_document_pixels);
    let page_count = document.pages().len() as u32;
    let pages: Vec<u32> = match page_numbers {
        None => (1..=page_count).collect(),
        Some(numbers) => {
            if numbers.iter().any(|p| *p < 1 || *p > page_count) {
                return Err(PdfDocumentError::rejected(
                    "PDF_PAGE_NUMBERS_INVALID",
                    "A requested page is not in the PDF",
                ));
            }
            let mut sorted: Vec<u32> = numbers.to_vec();
            sorted.sort_unstable();
            sorted.dedup();
            if sorted.is_empty() {
                return Ok(Vec::new());
            }
            sorted
        }
    };

    let mut collected = Vec::new();
    for number in pages {
        let page =
            document.pages().get((number - 1) as i32).map_err(|_| unreadable("PDF images could not be listed"))?;
        let images = scan_images(&page);
        for image in &images {
            if let Ok((w, h)) = image.size
                && u64::from(w) * u64::from(h) > max_image_pixels
            {
                return Err(budget_exceeded());
            }
        }
        let Some(largest) = largest_index(&images) else { continue };
        let selected: Vec<&ImageMeta> = if strict { images.iter().collect() } else { vec![&images[largest]] };
        for image in selected {
            let unreadable_image =
                || PdfDocumentError::rejected("OCR_PDF_UNREADABLE", "A PDF image could not be decoded");
            let decoded = match with_image(&page, &image.path, |object| object.get_raw_image()) {
                Some(Ok(decoded)) => decoded,
                _ if strict => return Err(unreadable_image()),
                _ => continue,
            };
            budget.admit(u64::from(decoded.width()), u64::from(decoded.height()))?;
            match encode_png(&decoded) {
                Ok(png) => collected.push((number, png)),
                Err(()) if strict => return Err(unreadable_image()),
                Err(()) => continue,
            }
        }
    }
    if collected.is_empty() {
        return Err(PdfDocumentError::rejected("OCR_NO_IMAGES", "PDF contains no decodable images"));
    }
    Ok(collected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newlines_are_normalized_to_lf() {
        assert_eq!(normalize_newlines("a\r\nb\rc\n"), "a\nb\nc\n");
    }
}
