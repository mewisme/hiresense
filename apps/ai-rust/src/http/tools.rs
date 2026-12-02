//! PDF and OCR tool routes (multipart uploads).

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Multipart, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};

use super::AppState;
use crate::{
    error::{ApiError, ApiResult, FieldProblem, HTTP_422},
    ocr::{OcrRuntimeError, runtime::ExtractError},
    pdf::{MAX_PDF_PAGES, PdfDocumentError, check_upload},
    schemas::{ImageSelection, PdfImageEntry, PdfImageManifest, PdfNativeTextResponse, PdfOcrPage, PdfOcrResponse},
};

const OCR_REQUEST_ERRORS: [&str; 3] = ["PDF_IMAGE_BUDGET_EXCEEDED", "OCR_NO_IMAGES", "OCR_PDF_UNREADABLE"];

struct Form {
    file: Option<Vec<u8>>,
    fields: HashMap<String, String>,
}

impl Form {
    fn text(&self, name: &str) -> Option<&str> {
        self.fields.get(name).map(String::as_str)
    }

    fn required_file(&mut self) -> Result<Vec<u8>, ApiError> {
        self.file.take().ok_or_else(|| {
            ApiError::validation(vec![FieldProblem {
                kind: "missing",
                loc: vec![json!("body"), json!("file")],
                msg: "Field required".into(),
            }])
        })
    }
}

async fn read_form(mut multipart: Multipart) -> Result<Form, ApiError> {
    let bad_body = || ApiError {
        status: StatusCode::BAD_REQUEST,
        detail: json!("There was an error parsing the body"),
        bearer_challenge: false,
    };
    let mut form = Form { file: None, fields: HashMap::new() };
    while let Some(field) = multipart.next_field().await.map_err(|_| bad_body())? {
        let Some(name) = field.name().map(str::to_owned) else { continue };
        if name == "file" {
            form.file = Some(field.bytes().await.map_err(|_| bad_body())?.to_vec());
        } else {
            form.fields.insert(name, field.text().await.map_err(|_| bad_body())?);
        }
    }
    Ok(form)
}

fn pdf_error(error: PdfDocumentError) -> ApiError {
    ApiError::coded(
        StatusCode::from_u16(error.status).unwrap_or(StatusCode::UNPROCESSABLE_ENTITY),
        &error.code,
        error.message,
    )
}

fn int_field(form: &Form, name: &str, minimum: i64) -> Result<u32, ApiError> {
    let problem = |kind: &'static str, msg: String| {
        ApiError::validation(vec![FieldProblem { kind, loc: vec![json!("body"), json!(name)], msg }])
    };
    let Some(raw) = form.text(name) else {
        return Err(problem("missing", "Field required".into()));
    };
    let value: i64 = raw.trim().parse().map_err(|_| {
        problem("int_parsing", "Input should be a valid integer, unable to parse string as an integer".into())
    })?;
    if value < minimum {
        return Err(problem("greater_than_equal", format!("Input should be greater than or equal to {minimum}")));
    }
    u32::try_from(value).map_err(|_| problem("less_than_equal", "Input is too large".into()))
}

/// `pageNumbers` form field: absent is every page, else a JSON array of unique absolute
/// 1-based page numbers (1..=MAX_PDF_PAGES). An empty array selects none.
pub fn parse_page_numbers(raw: Option<&str>) -> Result<Option<Vec<u32>>, ApiError> {
    let Some(raw) = raw else { return Ok(None) };
    let invalid = || ApiError {
        status: HTTP_422,
        detail: json!({
            "code": "PDF_PAGE_NUMBERS_INVALID",
            "message": format!("pageNumbers must be a JSON array of unique page numbers between 1 and {MAX_PDF_PAGES}"),
        }),
        bearer_challenge: false,
    };
    let Ok(Value::Array(items)) = serde_json::from_str::<Value>(raw) else {
        return Err(invalid());
    };
    let mut pages = Vec::with_capacity(items.len());
    for item in &items {
        // Booleans and floats are not page numbers.
        let Some(page) = item.as_i64().filter(|p| (1..=MAX_PDF_PAGES as i64).contains(p)) else {
            return Err(invalid());
        };
        pages.push(page as u32);
    }
    let mut unique = pages.clone();
    unique.sort_unstable();
    unique.dedup();
    if unique.len() != pages.len() {
        return Err(invalid());
    }
    Ok(Some(pages))
}

fn parse_selection(form: &Form) -> Result<ImageSelection, ApiError> {
    let problem = |kind: &'static str, msg: &str| {
        ApiError::validation(vec![FieldProblem {
            kind,
            loc: vec![json!("body"), json!("imageSelection")],
            msg: msg.into(),
        }])
    };
    match form.text("imageSelection") {
        None => Err(problem("missing", "Field required")),
        Some("all") => Ok(ImageSelection::All),
        Some("largest") => Ok(ImageSelection::Largest),
        Some(_) => Err(problem("enum", "Input should be 'all' or 'largest'")),
    }
}

pub async fn extract_native(
    State(services): State<AppState>,
    multipart: Multipart,
) -> ApiResult<Json<PdfNativeTextResponse>> {
    let mut form = read_form(multipart).await?;
    let data = form.required_file()?;
    check_upload(&data).map_err(pdf_error)?;
    Ok(Json(services.pdf.extract_native(data).await.map_err(pdf_error)?))
}

pub async fn image_manifest(
    State(services): State<AppState>,
    multipart: Multipart,
) -> ApiResult<Json<PdfImageManifest>> {
    let mut form = read_form(multipart).await?;
    let data = form.required_file()?;
    check_upload(&data).map_err(pdf_error)?;
    let images: Vec<PdfImageEntry> = services.pdf.image_manifest(data).await.map_err(pdf_error)?;
    Ok(Json(PdfImageManifest { images }))
}

pub async fn pdf_image(State(services): State<AppState>, multipart: Multipart) -> ApiResult<Response> {
    let mut form = read_form(multipart).await?;
    let data = form.required_file()?;
    let page = int_field(&form, "page", 1)?;
    let image_index = int_field(&form, "imageIndex", 0)?;
    check_upload(&data).map_err(pdf_error)?;
    let png = services.pdf.render_image(data, page, image_index).await.map_err(pdf_error)?;
    Ok(([(header::CONTENT_TYPE, "image/png")], png).into_response())
}

pub async fn ocr_pdf(State(services): State<AppState>, multipart: Multipart) -> ApiResult<Json<PdfOcrResponse>> {
    let mut form = read_form(multipart).await?;
    let data = form.required_file()?;
    let selection = parse_selection(&form)?;
    let pages = parse_page_numbers(form.text("pageNumbers"))?;
    check_upload(&data).map_err(pdf_error)?;
    // The runtime applies the same header/size/page/encryption gate before it considers
    // whether OCR is enabled, and opens the PDF only once.
    let result =
        services.ocr.extract_text_from_pdf_bytes(data, selection, pages).await.map_err(|error| match error {
            ExtractError::Pdf(error) => pdf_error(error),
            ExtractError::Ocr(OcrRuntimeError { code, message }) => {
                let status = if OCR_REQUEST_ERRORS.contains(&code.as_str()) {
                    HTTP_422
                } else {
                    StatusCode::SERVICE_UNAVAILABLE
                };
                ApiError::coded(status, &code, message)
            }
        })?;
    Ok(Json(PdfOcrResponse {
        text: result.text,
        provider: result.provider,
        warnings: result.warnings,
        pages: result.pages.into_iter().map(|p| PdfOcrPage { page: p.page, text: p.text }).collect(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pages(raw: &str) -> Result<Option<Vec<u32>>, String> {
        parse_page_numbers(Some(raw)).map_err(|e| e.detail["code"].as_str().unwrap_or("").to_owned())
    }

    #[test]
    fn page_numbers_accept_unique_in_range_integers_and_the_empty_list() {
        assert_eq!(parse_page_numbers(None).unwrap(), None);
        assert_eq!(pages("[]").unwrap(), Some(vec![]));
        assert_eq!(pages("[3,1,50]").unwrap(), Some(vec![3, 1, 50]));
    }

    #[test]
    fn page_numbers_reject_everything_else() {
        for raw in ["[0]", "[51]", "[1,1]", "[true]", "[1.0]", "[\"1\"]", "{}", "1", "not json", "[1,"] {
            assert_eq!(pages(raw).unwrap_err(), "PDF_PAGE_NUMBERS_INVALID", "{raw}");
        }
    }
}
