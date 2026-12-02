import logging
import threading
import time
from typing import Any

from PIL import Image

from app.core.generation import GenerationInterrupted, GenerationStop
from app.core.settings import OcrSettings
from app.ocr.base import OcrPage, OcrProvider, OcrResult

logger = logging.getLogger(__name__)

OCR_LANGUAGES = ("vie", "eng")


class LightweightOcrProvider(OcrProvider):
    """Local Tesseract. The HTTP OCR endpoint is a backend (Node) provider now."""

    def __init__(self, settings: OcrSettings) -> None:
        self.settings = settings
        self.pytesseract: Any | None = None

    def load(self) -> None:
        try:
            import pytesseract

            if self.settings.tesseract_cmd:
                pytesseract.pytesseract.tesseract_cmd = self.settings.tesseract_cmd
            # Verify if tesseract binary exists
            version = pytesseract.get_tesseract_version()
            installed = set(pytesseract.get_languages(config=""))
        except Exception:  # noqa: BLE001  OCR backends can raise anything; mapped to a typed error
            raise RuntimeError(
                "Lightweight OCR requires the Tesseract binary"
            ) from None
        missing = [lang for lang in OCR_LANGUAGES if lang not in installed]
        if missing:
            raise RuntimeError(
                "Lightweight OCR requires Tesseract language data: "
                + ", ".join(missing)
            )
        self.pytesseract = pytesseract
        logger.info("Lightweight OCR loaded Tesseract (v%s)", version)

    def close(self) -> None:
        self.pytesseract = None

    def extract_text(
        self,
        images: list[Image.Image],
        *,
        cancel_event: threading.Event,
        deadline_monotonic: float,
    ) -> OcrResult:
        pytesseract = self.pytesseract
        if pytesseract is None:
            raise RuntimeError("Lightweight OCR requires the Tesseract binary")
        stop = GenerationStop(cancel_event, deadline_monotonic)
        page_texts: list[str] = []
        for image in images:
            stop.raise_if_stopped()
            # An RGB image is used as it is; only a converted temporary is ours to close.
            rgb_image = image if image.mode == "RGB" else image.convert("RGB")
            try:
                page_texts.append(
                    self._read(pytesseract, rgb_image, stop, deadline_monotonic)
                )
            finally:
                if rgb_image is not image:
                    rgb_image.close()
        return OcrResult(
            text="\n\n".join(p for p in page_texts if p).strip(),
            provider="tesseract",
            # One entry per image, blank images included.
            pages=[
                OcrPage(page=index, text=text)
                for index, text in enumerate(page_texts, start=1)
            ],
        )

    @staticmethod
    def _read(
        pytesseract: Any, image: Image.Image, stop: GenerationStop, deadline: float
    ) -> str:
        def remaining() -> float:
            left = deadline - time.monotonic()
            if left <= 0:
                raise GenerationInterrupted("timeout")
            return left

        try:
            text = pytesseract.image_to_string(
                image, lang="+".join(OCR_LANGUAGES), timeout=remaining()
            )
        except Exception:
            # A deadline/cancel stop ends the document; an engine error is a provider
            # failure (no silent retry with another language).
            stop.raise_if_stopped()
            raise
        return text.strip()
