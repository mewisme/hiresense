import threading

from PIL import Image

from app.core.generation import GenerationStop
from app.ocr.base import OcrPage, OcrProvider, OcrResult


class FakeOcrProvider(OcrProvider):
    def __init__(self) -> None:
        self.is_loaded = False

    def load(self) -> None:
        self.is_loaded = True

    def close(self) -> None:
        self.is_loaded = False

    def extract_text(
        self,
        images: list[Image.Image],
        *,
        cancel_event: threading.Event,
        deadline_monotonic: float,
    ) -> OcrResult:
        stop = GenerationStop(cancel_event, deadline_monotonic)
        stop.raise_if_stopped()
        fixture_text = (
            "THÔNG TIN ỨNG VIÊN\n"
            "Nguyễn Mậu Minh\n"
            "NodeJS Intern Developer\n"
            "Email: minh.nguyen@example.com | Phone: 0901234567\n\n"
            "KINH NGHIỆM LÀM VIỆC\n"
            "NodeJS Backend Intern 2024-nay\n"
            "Tech Startup VN · Phát triển API\n"
            "- Xây dựng REST API với ExpressJS và NestJS\n"
            "- Tối ưu hóa truy vấn PostgreSQL và Redis caching\n\n"
            "HỌC VẤN\n"
            "Cử nhân Công nghệ thông tin\n"
            "Trường Đại học Công nghệ · 2021-2025\n\n"
            "KỸ NĂNG\n"
            "JavaScript, TypeScript, Node.js, NestJS, PostgreSQL, Docker, Git"
        )
        # One entry per image; the whole fixture belongs to the first image.
        pages = [
            OcrPage(page=index, text=fixture_text if index == 1 else "")
            for index in range(1, len(images) + 1)
        ]
        return OcrResult(
            text=fixture_text, provider="fake_ocr", warnings=[], pages=pages
        )
