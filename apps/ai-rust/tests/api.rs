//! End-to-end HTTP tests of the whole service: real router, real PDF worker process with
//! PDFium, fake model providers. No GPU, no model download.

use std::path::PathBuf;

use axum::{
    Router,
    body::Body,
    http::{HeaderMap, Request, StatusCode, header},
};
use hiresense_ai::{
    config::{AiSettings, Env},
    http,
    services::AiServices,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

const KEY: &str = "test-service-key-32-bytes-minimum-length-requirement";

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(manifest_dir().join("tests/fixtures").join(name)).unwrap_or_else(|e| panic!("fixture {name}: {e}"))
}

/// Settings from a clean environment plus `extra` pairs; the PDF worker is this
/// build's own binary and PDFium comes from the vendored download.
fn app_with(extra: &[(&str, &str)]) -> (Router, std::sync::Arc<AiServices>) {
    // Process-wide, read by the PDF worker child: set once for every test.
    unsafe {
        std::env::set_var("AI_PDF_WORKER_EXE", env!("CARGO_BIN_EXE_hiresense-ai"));
        std::env::set_var("AI_PDFIUM_LIBRARY_PATH", manifest_dir().join("vendor/pdfium/bin"));
    }
    let mut pairs: Vec<(String, String)> = vec![("AI_SERVICE_API_KEY".into(), KEY.into())];
    pairs.extend(extra.iter().map(|(k, v)| (k.to_string(), v.to_string())));
    let settings = AiSettings::from_env(&Env::from_pairs(pairs)).expect("valid test settings");
    settings.service_auth.validate_for_runtime().expect("valid auth");
    let services = AiServices::build(settings);
    (http::router(services.clone()), services)
}

fn authed(method: &str, uri: &str) -> axum::http::request::Builder {
    Request::builder().method(method).uri(uri).header(header::AUTHORIZATION, format!("Bearer {KEY}"))
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
    let response = app.clone().oneshot(request).await.expect("router is infallible");
    let status = response.status();
    let headers = response.headers().clone();
    let body = response.into_body().collect().await.expect("body").to_bytes().to_vec();
    (status, headers, body)
}

async fn json_of(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let (status, _, body) = send(app, request).await;
    (
        status,
        serde_json::from_slice(&body).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&body).into_owned())),
    )
}

fn json_request(method: &str, uri: &str, body: &Value) -> Request<Body> {
    authed(method, uri).header(header::CONTENT_TYPE, "application/json").body(Body::from(body.to_string())).unwrap()
}

const BOUNDARY: &str = "----hiresense-test-boundary";

fn multipart(file: Option<&[u8]>, fields: &[(&str, &str)]) -> Request<Body> {
    multipart_to("/v2/tools/pdf/extract-native", file, fields)
}

fn multipart_to(uri: &str, file: Option<&[u8]>, fields: &[(&str, &str)]) -> Request<Body> {
    let mut body: Vec<u8> = Vec::new();
    if let Some(file) = file {
        body.extend_from_slice(format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"cv.pdf\"\r\nContent-Type: application/pdf\r\n\r\n").as_bytes());
        body.extend_from_slice(file);
        body.extend_from_slice(b"\r\n");
    }
    for (name, value) in fields {
        body.extend_from_slice(
            format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes(),
        );
    }
    body.extend_from_slice(format!("--{BOUNDARY}--\r\n").as_bytes());
    authed("POST", uri)
        .header(header::CONTENT_TYPE, format!("multipart/form-data; boundary={BOUNDARY}"))
        .body(Body::from(body))
        .unwrap()
}

fn detail_code(body: &Value) -> &str {
    body["detail"]["code"].as_str().unwrap_or_default()
}

// ---- health, auth, admission ---------------------------------------------------

#[tokio::test]
async fn health_is_open_but_ready_and_metrics_need_the_service_key() {
    let (app, _) = app_with(&[]);
    let (status, body) = json_of(&app, Request::get("/health").body(Body::empty()).unwrap()).await;
    assert_eq!((status, body), (StatusCode::OK, json!({"status": "ok"})));

    for path in ["/ready", "/metrics", "/v2/limits"] {
        let (status, headers, body) = send(&app, Request::get(path).body(Body::empty()).unwrap()).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
        assert_eq!(headers.get(header::WWW_AUTHENTICATE).unwrap(), "Bearer");
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(detail_code(&body), "AI_UNAUTHORIZED");
    }
    let (status, _) = json_of(&app, authed("GET", "/ready").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    let (status, headers, body) = send(&app, authed("GET", "/metrics").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(headers[header::CONTENT_TYPE].to_str().unwrap().starts_with("text/plain"));
    assert!(String::from_utf8(body).unwrap().contains("hiresense_ai_llm_runtime_ready"));
}

#[tokio::test]
async fn a_wrong_key_is_rejected_before_any_body_is_read() {
    let (app, _) = app_with(&[]);
    let request = Request::post("/v2/embeddings")
        .header(header::AUTHORIZATION, "Bearer wrong")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("{not even json"))
        .unwrap();
    assert_eq!(send(&app, request).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn request_ids_are_echoed_when_well_formed_and_replaced_otherwise() {
    let (app, _) = app_with(&[]);
    let echoed = Request::get("/health").header("x-request-id", "trace-1:abc.def").body(Body::empty()).unwrap();
    assert_eq!(send(&app, echoed).await.1["x-request-id"], "trace-1:abc.def");
    let hostile = Request::get("/health").header("x-request-id", "bad id with spaces").body(Body::empty()).unwrap();
    let id = send(&app, hostile).await.1["x-request-id"].to_str().unwrap().to_owned();
    assert_eq!(id.len(), 36, "a generated uuid, got {id}");
    let (_, headers, _) = send(&app, Request::get("/v2/limits").body(Body::empty()).unwrap()).await;
    assert!(headers.contains_key("x-request-id"), "401 answers carry the id too");
}

#[tokio::test]
async fn oversized_bodies_are_refused_with_typed_413s() {
    let (app, _) = app_with(&[]);
    let big_json = json!({"texts": ["x".repeat(9 * 1024 * 1024)]});
    let (status, body) = json_of(&app, json_request("POST", "/v2/embeddings", &big_json)).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(detail_code(&body), "REQUEST_TOO_LARGE");

    let (status, body) = json_of(&app, multipart(Some(&vec![b'x'; 16 * 1024 * 1024]), &[])).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(detail_code(&body), "PDF_TOO_LARGE");
}

#[tokio::test]
async fn ready_validates_the_capability_list_and_reports_disabled_ones() {
    let (app, _) = app_with(&[]);
    let (status, body) = json_of(&app, authed("GET", "/ready?capabilities=pdf,gpu").body(Body::empty()).unwrap()).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "READY_CAPABILITY_INVALID"));
    let (status, _) = json_of(&app, authed("GET", "/ready?capabilities=pdf").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = json_of(&app, authed("GET", "/ready?capabilities=llm").body(Body::empty()).unwrap()).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::SERVICE_UNAVAILABLE, "LLM_DISABLED"));
}

// ---- embeddings --------------------------------------------------------------------

#[tokio::test]
async fn embeddings_return_hashed_unit_vectors_and_a_stable_profile_identity() {
    let (app, _) = app_with(&[("AI_EMBEDDING_ENABLED", "true"), ("AI_EMBEDDING_PROVIDER", "fake")]);
    let (status, body) = json_of(
        &app,
        json_request("POST", "/v2/embeddings", &json!({"texts": ["xin chào", "hello"], "task": "retrieval_query"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["task"], "retrieval_query");
    let items = body["embeddings"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["vector"].as_array().unwrap().len(), 1024);
    assert_eq!(items[0]["inputHash"].as_str().unwrap().len(), 64);
    assert_eq!(body["profile"]["model"], "BAAI/bge-m3");
    assert_eq!(body["profile"]["outputDimension"], 1024);
    assert_eq!(body["profile"]["normalized"], true);

    let (status, profile) = json_of(&app, authed("GET", "/v2/embeddings/profile").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(profile["configHash"], body["profile"]["configHash"]);
}

#[tokio::test]
async fn embedding_request_validation_uses_fastapi_shaped_422s() {
    let (app, _) = app_with(&[("AI_EMBEDDING_ENABLED", "true"), ("AI_EMBEDDING_PROVIDER", "fake")]);
    for body in [json!({"texts": []}), json!({"texts": [""]}), json!({"texts": ["a"], "task": "nope"}), json!({})] {
        let (status, response) = json_of(&app, json_request("POST", "/v2/embeddings", &body)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert!(response["detail"].is_array(), "{response}");
    }
    let broken = authed("POST", "/v2/embeddings")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("{"))
        .unwrap();
    assert_eq!(send(&app, broken).await.0, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn disabled_embeddings_answer_503_with_a_code() {
    let (app, _) = app_with(&[]);
    let (status, body) = json_of(&app, json_request("POST", "/v2/embeddings", &json!({"texts": ["a"]}))).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::SERVICE_UNAVAILABLE, "EMBEDDINGS_DISABLED"));
}

// ---- inference ---------------------------------------------------------------------

fn llm_app() -> Router {
    app_with(&[("AI_LLM_ENABLED", "true"), ("AI_LLM_PROVIDER", "fake")]).0
}

fn generation(extra: Value) -> Value {
    let mut body = json!({"messages": [{"role": "user", "content": "hi"}], "maxNewTokens": 64, "temperature": 0.0, "timeoutMs": 5000});
    body.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    body
}

#[tokio::test]
async fn generation_follows_the_schema_and_reports_the_model_identity() {
    let app = llm_app();
    let (_, before) = json_of(&app, authed("GET", "/v2/inference/profile").body(Body::empty()).unwrap()).await;
    assert_eq!(before["state"], "UNINITIALIZED");
    assert!(before["profile"].is_null());

    let schema = json!({"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"]});
    let (status, body) =
        json_of(&app, json_request("POST", "/v2/inference/generate", &generation(json!({"jsonSchema": schema})))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["text"], "{\"ok\":false}");
    assert_eq!(body["finishReason"], "stop");
    assert_eq!(body["identity"]["provider"], "huggingface");
    assert_eq!(body["identity"]["configHash"].as_str().unwrap().len(), 64);

    let (_, after) = json_of(&app, authed("GET", "/v2/inference/profile").body(Body::empty()).unwrap()).await;
    assert_eq!(after["state"], "READY");
    assert_eq!(after["configuredFingerprint"], before["configuredFingerprint"]);
}

#[tokio::test]
async fn generation_errors_map_to_422_for_bad_requests_and_503_for_service_state() {
    let app = llm_app();
    let cases = [
        (generation(json!({"messages": [{"role": "assistant", "content": "x"}]})), 422, "LLM_REQUEST_INVALID"),
        (generation(json!({"maxNewTokens": 9000})), 422, "LLM_REQUEST_LIMIT_EXCEEDED"),
        (generation(json!({"timeoutMs": 400000})), 422, "LLM_REQUEST_LIMIT_EXCEEDED"),
        (generation(json!({"jsonSchema": {"type": "date"}})), 422, "LLM_SCHEMA_INVALID"),
    ];
    for (body, expected, code) in cases {
        let (status, response) = json_of(&app, json_request("POST", "/v2/inference/generate", &body)).await;
        assert_eq!((status.as_u16(), detail_code(&response)), (expected, code), "{body}");
    }
    let (status, response) =
        json_of(&app, json_request("POST", "/v2/inference/generate", &generation(json!({"stream": true})))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "unknown fields are forbidden: {response}");

    let disabled = app_with(&[]).0;
    let (status, response) =
        json_of(&disabled, json_request("POST", "/v2/inference/generate", &generation(json!({})))).await;
    assert_eq!((status, detail_code(&response)), (StatusCode::SERVICE_UNAVAILABLE, "LLM_DISABLED"));
}

#[tokio::test]
async fn token_count_counts_the_prompt_generation_would_render() {
    let app = llm_app();
    let body = json!({"messages": [{"role": "user", "content": "hi"}], "assistantPrefix": "{"});
    let (status, response) = json_of(&app, json_request("POST", "/v2/inference/token-count", &body)).await;
    assert_eq!(status, StatusCode::OK, "{response}");
    assert_eq!(response["tokens"], "<|im_start|>user\nhi<|im_end|>\n<|im_start|>assistant\n{".len());
}

#[tokio::test]
async fn limits_expose_the_local_budgets() {
    let (app, _) = app_with(&[("AI_OCR_TIMEOUT_SECONDS", "20")]);
    let (status, body) = json_of(&app, authed("GET", "/v2/limits").body(Body::empty()).unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        json!({"llm": {"maxNewTokens": 1536, "temperature": 0.1, "timeoutMs": 25000.0}, "ocr": {"timeoutMs": 20000.0}})
    );
}

// ---- PDF tools ---------------------------------------------------------------------

#[tokio::test]
async fn native_text_reports_text_links_pages_and_images() {
    let (app, services) = app_with(&[]);
    let (status, body) = json_of(&app, multipart(Some(&fixture("mixed.pdf")), &[])).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["pageCount"], 2);
    assert_eq!(body["hasImages"], true);
    assert!(body["pages"][0]["text"].as_str().unwrap().contains("Native contact header"), "{body}");
    assert_eq!(body["pages"][1]["text"].as_str().unwrap().trim(), "");
    assert_eq!(body["warnings"], json!([]));
    assert!(services.pdf.readiness_error().is_none());

    let (_, text_only) = json_of(&app, multipart(Some(&fixture("text_only.pdf")), &[])).await;
    assert_eq!(text_only["hasImages"], false);
    let metrics =
        String::from_utf8(send(&app, authed("GET", "/metrics").body(Body::empty()).unwrap()).await.2).unwrap();
    assert!(
        metrics.contains("hiresense_ai_parse_runs_total{operation=\"pdf_native_text\",result=\"success\"} 2"),
        "{metrics}"
    );
}

#[tokio::test]
async fn image_manifest_lists_every_image_and_marks_the_largest_per_page() {
    let (app, _) = app_with(&[]);
    let (status, body) =
        json_of(&app, multipart_to("/v2/tools/pdf/image-manifest", Some(&fixture("mixed.pdf")), &[])).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let images = body["images"].as_array().unwrap();
    let summary: Vec<(u64, u64, u64, u64)> = images
        .iter()
        .map(|i| {
            (
                i["page"].as_u64().unwrap(),
                i["imageIndex"].as_u64().unwrap(),
                i["width"].as_u64().unwrap(),
                i["height"].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(summary, [(1, 0, 80, 80), (2, 0, 80, 80), (2, 1, 80, 80)], "{body}");
    assert_eq!(
        images.iter().filter(|i| i["page"] == 2 && i["largest"] == true).count(),
        1,
        "exactly one largest image per page"
    );
    assert_eq!(images[0]["largest"], true);
}

#[tokio::test]
async fn rendering_an_image_returns_a_lossless_png_at_the_original_size() {
    let (app, _) = app_with(&[]);
    let (status, headers, png) = send(
        &app,
        multipart_to("/v2/tools/pdf/image", Some(&fixture("wide.pdf")), &[("page", "1"), ("imageIndex", "0")]),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "image/png");
    let decoded = image::load_from_memory(&png).expect("a valid PNG").to_rgb8();
    assert_eq!((decoded.width(), decoded.height()), (2401, 19));
    assert_eq!(decoded.get_pixel(2399, 17).0, [5, 9, 13], "the marked pixel survives untouched");
    assert_eq!(decoded.get_pixel(0, 0).0, [255, 255, 255]);

    let (status, body) = json_of(
        &app,
        multipart_to("/v2/tools/pdf/image", Some(&fixture("wide.pdf")), &[("page", "1"), ("imageIndex", "5")]),
    )
    .await;
    assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "PDF_IMAGE_NOT_FOUND"));
    let (status, _) = json_of(
        &app,
        multipart_to("/v2/tools/pdf/image", Some(&fixture("wide.pdf")), &[("page", "0"), ("imageIndex", "0")]),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn the_pixel_budget_rejects_oversized_images_before_decoding() {
    let (app, _) = app_with(&[("AI_OCR_MAX_IMAGE_PIXELS", "1000")]);
    let (status, body) =
        json_of(&app, multipart_to("/v2/tools/pdf/image-manifest", Some(&fixture("wide.pdf")), &[])).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "PDF_IMAGE_BUDGET_EXCEEDED"));
}

#[tokio::test]
async fn invalid_pdfs_are_rejected_with_specific_codes() {
    let (app, _) = app_with(&[]);
    let cases: [(&str, Vec<u8>); 4] = [
        ("INVALID_PDF_HEADER", b"GIF89a....".to_vec()),
        ("INVALID_PDF", b"%PDF-1.4\nthis is not a pdf".to_vec()),
        ("PDF_ENCRYPTED", fixture("encrypted.pdf")),
        ("PDF_TOO_MANY_PAGES", fixture("fifty_one_pages.pdf")),
    ];
    for (code, data) in cases {
        let (status, body) = json_of(&app, multipart(Some(&data), &[])).await;
        assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, code));
    }
    let (status, body) = json_of(&app, multipart(None, &[])).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["detail"][0]["loc"], json!(["body", "file"]));
}

#[tokio::test]
async fn a_corrupt_document_does_not_take_the_service_down() {
    let (app, services) = app_with(&[]);
    let _ = send(&app, multipart(Some(b"%PDF-1.4\n1 0 obj<</Length 99999999>>stream\n"), &[])).await;
    let (status, _) = json_of(&app, multipart(Some(&fixture("mixed.pdf")), &[])).await;
    assert_eq!(status, StatusCode::OK);
    assert!(services.pdf.readiness_error().is_none());
}

// ---- OCR ---------------------------------------------------------------------------

fn ocr_app() -> Router {
    app_with(&[("AI_OCR_ENABLED", "true"), ("AI_OCR_MODE", "fake")]).0
}

#[tokio::test]
async fn ocr_reads_the_scanned_pages_and_keeps_pdf_page_numbers() {
    let app = ocr_app();
    let (status, body) =
        json_of(&app, multipart_to("/v2/tools/ocr/pdf", Some(&fixture("mixed.pdf")), &[("imageSelection", "largest")]))
            .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["provider"], "fake_ocr");
    let pages: Vec<u64> = body["pages"].as_array().unwrap().iter().map(|p| p["page"].as_u64().unwrap()).collect();
    assert_eq!(pages, [1, 2]);
    assert!(body["text"].as_str().unwrap().contains("NodeJS Intern Developer"));

    let (_, only_second) = json_of(
        &app,
        multipart_to(
            "/v2/tools/ocr/pdf",
            Some(&fixture("mixed.pdf")),
            &[("imageSelection", "all"), ("pageNumbers", "[2]")],
        ),
    )
    .await;
    let pages: Vec<u64> =
        only_second["pages"].as_array().unwrap().iter().map(|p| p["page"].as_u64().unwrap()).collect();
    assert_eq!(pages, [2], "{only_second}");
}

#[tokio::test]
async fn ocr_request_validation_and_edge_cases() {
    let app = ocr_app();
    let ocr = |fields: &[(&str, &str)], pdf: Vec<u8>| multipart_to("/v2/tools/ocr/pdf", Some(&pdf), fields);

    let (status, body) =
        json_of(&app, ocr(&[("imageSelection", "largest"), ("pageNumbers", "[]")], fixture("mixed.pdf"))).await;
    assert_eq!((status, body["provider"].as_str()), (StatusCode::OK, Some("none")), "an empty page list reads nothing");

    let (status, body) =
        json_of(&app, ocr(&[("imageSelection", "largest"), ("pageNumbers", "[1,1]")], fixture("mixed.pdf"))).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "PDF_PAGE_NUMBERS_INVALID"));
    let (status, body) =
        json_of(&app, ocr(&[("imageSelection", "largest"), ("pageNumbers", "[9]")], fixture("mixed.pdf"))).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "PDF_PAGE_NUMBERS_INVALID"));
    let (status, _) = json_of(&app, ocr(&[("imageSelection", "some")], fixture("mixed.pdf"))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = json_of(&app, ocr(&[], fixture("mixed.pdf"))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "imageSelection is required");

    let (status, body) = json_of(&app, ocr(&[("imageSelection", "largest")], fixture("text_only.pdf"))).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "OCR_NO_IMAGES"));
    let (status, body) = json_of(&app, ocr(&[("imageSelection", "largest")], b"%PDF-1.4\nbroken".to_vec())).await;
    assert_eq!((status, detail_code(&body)), (StatusCode::UNPROCESSABLE_ENTITY, "INVALID_PDF"));
}

#[tokio::test]
async fn ocr_gates_the_pdf_before_it_considers_whether_ocr_is_enabled() {
    let (disabled, _) = app_with(&[]);
    let (status, body) = json_of(
        &disabled,
        multipart_to("/v2/tools/ocr/pdf", Some(b"%PDF-1.4\nbroken"), &[("imageSelection", "largest")]),
    )
    .await;
    assert_eq!(
        (status, detail_code(&body)),
        (StatusCode::UNPROCESSABLE_ENTITY, "INVALID_PDF"),
        "an invalid PDF is a PDF error even when OCR is off"
    );
    let (status, body) = json_of(
        &disabled,
        multipart_to("/v2/tools/ocr/pdf", Some(&fixture("mixed.pdf")), &[("imageSelection", "largest")]),
    )
    .await;
    assert_eq!((status, detail_code(&body)), (StatusCode::SERVICE_UNAVAILABLE, "OCR_DISABLED"));
}

#[tokio::test]
async fn concurrent_ocr_documents_get_a_busy_answer_not_a_queue() {
    let app = ocr_app();
    let request = || multipart_to("/v2/tools/ocr/pdf", Some(&fixture("mixed.pdf")), &[("imageSelection", "largest")]);
    let results = futures_util::future::join_all((0..6).map(|_| {
        let app = app.clone();
        let request = request();
        async move { json_of(&app, request).await }
    }))
    .await;
    let ok = results.iter().filter(|(s, _)| *s == StatusCode::OK).count();
    let busy = results
        .iter()
        .filter(|(s, b)| *s == StatusCode::SERVICE_UNAVAILABLE && matches!(detail_code(b), "OCR_BUSY" | "PDF_BUSY"))
        .count();
    assert!(ok >= 1, "{results:?}");
    assert_eq!(ok + busy, 6, "every request either succeeds or is told the service is busy: {results:?}");
}
