import logging
import threading
import time
from typing import Any

from PIL import Image

from app.core.generation import GenerationInterrupted, GenerationStop
from app.core.settings import OcrSettings
from app.ocr.base import OcrPage, OcrProvider, OcrResult

logger = logging.getLogger(__name__)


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
        except Exception:
            raise RuntimeError(
                "Lightweight OCR requires the Tesseract binary"
            ) from None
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
                image, lang="vie+eng", timeout=remaining()
            )
        except Exception:
            # A deadline/cancel stop ends the document; only an engine error
            # retries with the default language.
            stop.raise_if_stopped()
            try:
                text = pytesseract.image_to_string(image, timeout=remaining())
            except GenerationInterrupted:
                raise
            except Exception:
                stop.raise_if_stopped()
                raise
        return text.strip()
