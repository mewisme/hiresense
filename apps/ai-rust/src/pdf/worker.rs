//! Entry point of the PDF worker process. It reads one request frame at a time from
//! stdin, answers on stdout and exits when stdin closes - which is also how it ends
//! when the service dies, even if the service is killed outright.

use std::{
    io::{self, BufReader, BufWriter},
    panic::{AssertUnwindSafe, catch_unwind},
};

use pdfium_render::prelude::Pdfium;
use serde_json::{Value, json};

use super::{
    PdfDocumentError,
    ops::{self, bind_pdfium},
    protocol::{Request, Response, pack_pages, read_frame, write_frame},
};

fn handle(pdfium: &Pdfium, request: &Request, data: &[u8]) -> Result<(Value, Vec<u8>), PdfDocumentError> {
    if matches!(request, Request::Probe) {
        return Ok((Value::Null, Vec::new()));
    }
    let document = ops::open_pdf(pdfium, data)?;
    match request {
        Request::Probe | Request::Validate => Ok((Value::Null, Vec::new())),
        Request::NativeText => {
            let result = ops::extract_native_text(&document);
            Ok((serde_json::to_value(result).map_err(|_| failed())?, Vec::new()))
        }
        Request::ListImages { max_image_pixels, max_document_pixels } => {
            let entries = ops::list_images(&document, *max_image_pixels, *max_document_pixels)?;
            Ok((json!(entries), Vec::new()))
        }
        Request::RenderImage { page, image_index, max_image_pixels, max_document_pixels } => {
            let png = ops::render_image(&document, *page, *image_index, *max_image_pixels, *max_document_pixels)?;
            Ok((Value::Null, png))
        }
        Request::OcrImages { selection, page_numbers, max_image_pixels, max_document_pixels } => {
            let pages = ops::collect_ocr_images(
                &document,
                *selection,
                page_numbers.as_deref(),
                *max_image_pixels,
                *max_document_pixels,
            )?;
            Ok((Value::Null, pack_pages(&pages)))
        }
    }
}

fn failed() -> PdfDocumentError {
    PdfDocumentError::unavailable("PDF_WORKER_FAILED", "PDF worker failed")
}

/// Runs the worker loop; the process exit code.
pub fn run() -> i32 {
    let mut input = BufReader::new(io::stdin().lock());
    let mut output = BufWriter::new(io::stdout().lock());
    let mut pdfium: Option<Pdfium> = None;

    loop {
        let (request, data): (Request, Vec<u8>) = match read_frame(&mut input) {
            Ok(frame) => frame,
            // EOF: the service closed the pipe or died.
            Err(_) => return 0,
        };
        if pdfium.is_none() {
            match bind_pdfium() {
                Ok(bound) => pdfium = Some(bound),
                Err(_) => {
                    if write_frame(&mut output, &Response::Failed, &[]).is_err() {
                        return 0;
                    }
                    continue;
                }
            }
        }
        let library = pdfium.as_ref().expect("bound above");
        let outcome = catch_unwind(AssertUnwindSafe(|| handle(library, &request, &data)));
        let (response, payload) = match outcome {
            Ok(Ok((value, payload))) => (Response::Ok { value }, payload),
            Ok(Err(error)) => (Response::from(error), Vec::new()),
            Err(_) => (Response::Failed, Vec::new()),
        };
        if write_frame(&mut output, &response, &payload).is_err() {
            return 0;
        }
    }
}
