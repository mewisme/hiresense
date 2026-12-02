//! PDF tools. Every operation that touches PDFium runs in one dedicated worker
//! process (`hiresense-ai --pdf-worker`): a crash or hang on a hostile document cannot
//! take the HTTP service down, and a stuck operation is ended by killing the process.

pub mod ops;
pub mod protocol;
pub mod service;
pub mod worker;

use std::fmt;

pub const MAX_PDF_UPLOAD_BYTES: usize = 15 * 1024 * 1024;
pub const MAX_PDF_PAGES: usize = 50;
pub const PDF_HEADER: &[u8] = b"%PDF-";

/// A rejected PDF. `status` is the HTTP status the tool routes answer with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PdfDocumentError {
    pub code: String,
    pub message: String,
    pub status: u16,
}

impl PdfDocumentError {
    pub fn new(code: &str, message: &str, status: u16) -> Self {
        Self { code: code.to_owned(), message: message.to_owned(), status }
    }

    pub fn rejected(code: &str, message: &str) -> Self {
        Self::new(code, message, 422)
    }

    pub fn unavailable(code: &str, message: &str) -> Self {
        Self::new(code, message, 503)
    }
}

impl fmt::Display for PdfDocumentError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for PdfDocumentError {}

/// The size/header gate every PDF route applies to an upload.
pub fn check_upload(data: &[u8]) -> Result<(), PdfDocumentError> {
    if data.len() > MAX_PDF_UPLOAD_BYTES {
        return Err(PdfDocumentError::new("PDF_TOO_LARGE", "Uploaded PDF exceeds 15 MB", 413));
    }
    if !data.starts_with(PDF_HEADER) {
        return Err(PdfDocumentError::rejected("INVALID_PDF_HEADER", "Uploaded file is not a valid PDF"));
    }
    Ok(())
}

/// Per-image and per-document raster limits, checked before an image is retained.
pub struct PixelBudget {
    max_image_pixels: u64,
    max_document_pixels: u64,
    document_pixels: u64,
}

pub fn budget_exceeded() -> PdfDocumentError {
    PdfDocumentError::rejected("PDF_IMAGE_BUDGET_EXCEEDED", "Scanned PDF images exceed the processing limit")
}

impl PixelBudget {
    pub fn new(max_image_pixels: u64, max_document_pixels: u64) -> Self {
        Self { max_image_pixels, max_document_pixels, document_pixels: 0 }
    }

    pub fn admit(&mut self, width: u64, height: u64) -> Result<(), PdfDocumentError> {
        let pixels = width.saturating_mul(height);
        if pixels > self.max_image_pixels || self.document_pixels.saturating_add(pixels) > self.max_document_pixels {
            return Err(budget_exceeded());
        }
        self.document_pixels += pixels;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upload_gate_checks_size_before_header() {
        let big = vec![b'x'; MAX_PDF_UPLOAD_BYTES + 1];
        assert_eq!(check_upload(&big).unwrap_err().status, 413);
        assert_eq!(check_upload(b"GIF89a").unwrap_err().code, "INVALID_PDF_HEADER");
        assert!(check_upload(b"%PDF-1.7 ...").is_ok());
    }

    #[test]
    fn pixel_budget_limits_each_image_and_the_document() {
        let mut budget = PixelBudget::new(100, 150);
        assert!(budget.admit(10, 10).is_ok());
        assert!(budget.admit(10, 11).is_err(), "single image over the limit");
        assert!(budget.admit(7, 7).is_ok());
        assert!(budget.admit(8, 8).is_err(), "document total over the limit");
    }
}
