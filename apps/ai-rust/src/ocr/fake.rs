//! Deterministic OCR for tests and offline development.

use super::{OcrFailure, OcrPageText, OcrProvider, OcrResult};
use crate::llm::GenerationStop;

pub const FIXTURE_TEXT: &str = "THÔNG TIN ỨNG VIÊN\n\
Nguyễn Mậu Minh\n\
NodeJS Intern Developer\n\
Email: minh.nguyen@example.com | Phone: 0901234567\n\n\
KINH NGHIỆM LÀM VIỆC\n\
NodeJS Backend Intern 2024-nay\n\
Tech Startup VN · Phát triển API\n\
- Xây dựng REST API với ExpressJS và NestJS\n\
- Tối ưu hóa truy vấn PostgreSQL và Redis caching\n\n\
HỌC VẤN\n\
Cử nhân Công nghệ thông tin\n\
Trường Đại học Công nghệ · 2021-2025\n\n\
KỸ NĂNG\n\
JavaScript, TypeScript, Node.js, NestJS, PostgreSQL, Docker, Git";

pub struct FakeOcrProvider;

impl OcrProvider for FakeOcrProvider {
    fn extract_text(&self, images: &[Vec<u8>], stop: &GenerationStop) -> Result<OcrResult, OcrFailure> {
        if stop.check().is_some() {
            return Err(OcrFailure::Interrupted);
        }
        // One entry per image; the whole fixture belongs to the first image.
        let pages = (1..=images.len() as u32)
            .map(|page| OcrPageText { page, text: if page == 1 { FIXTURE_TEXT.to_owned() } else { String::new() } })
            .collect();
        Ok(OcrResult { text: FIXTURE_TEXT.to_owned(), provider: "fake_ocr".into(), warnings: Vec::new(), pages })
    }
}
