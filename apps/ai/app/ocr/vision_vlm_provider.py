import logging
import threading
from typing import Any

from PIL import Image

from app.core.generation import GenerationStop, stopping_criteria_class
from app.core.settings import OcrSettings
from app.ocr.base import OcrPage, OcrProvider, OcrResult

logger = logging.getLogger(__name__)

# Downscale if image is exceptionally large to prevent OOM while keeping high legibility
MAX_DIMENSION = 1800


class VisionVlmOcrProvider(OcrProvider):
    def __init__(self, settings: OcrSettings) -> None:
        self.settings = settings
        self.processor: Any | None = None
        self.model: Any | None = None
        self.device: str | None = None

    def load(self) -> None:
        try:
            self._load()
        except BaseException:
            self.close()
            raise

    def _load(self) -> None:
        import torch
        from huggingface_hub import snapshot_download
        from huggingface_hub.errors import LocalEntryNotFoundError
        from transformers import AutoProcessor, Qwen2VLForConditionalGeneration

        snapshot_kwargs = {
            "repo_id": self.settings.vision_model,
            "cache_dir": self.settings.model_cache_dir,
        }

        try:
            snapshot_path = snapshot_download(local_files_only=True, **snapshot_kwargs)
        except LocalEntryNotFoundError:
            logger.info(
                "Vision VLM snapshot not found locally, downloading %s",
                self.settings.vision_model,
            )
            snapshot_path = snapshot_download(local_files_only=False, **snapshot_kwargs)

        target_device = self.settings.vision_device
        should_try_cuda = target_device in ("cuda", "auto")

        if should_try_cuda and torch.cuda.is_available():
            try:
                dtype = (
                    torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
                )
                self.processor = AutoProcessor.from_pretrained(snapshot_path)
                self.model = Qwen2VLForConditionalGeneration.from_pretrained(
                    snapshot_path,
                    dtype=dtype,
                    device_map={"": "cuda"},
                )
                self.model.eval()
                self.device = "cuda"
                logger.info(
                    "Loaded Vision VLM %s onto CUDA (%s)",
                    self.settings.vision_model,
                    dtype,
                )
                return
            except Exception as error:  # noqa: BLE001  OCR backends can raise anything; mapped to a typed error
                logger.warning(
                    "Failed to load Vision VLM on CUDA (%s); falling back to CPU",
                    type(error).__name__,
                )
                self.model = None
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()

        self.processor = AutoProcessor.from_pretrained(snapshot_path)
        self.model = Qwen2VLForConditionalGeneration.from_pretrained(
            snapshot_path,
            dtype=torch.float32,
            device_map={"": "cpu"},
        )
        self.model.eval()
        self.device = "cpu"
        logger.info("Loaded Vision VLM %s onto CPU", self.settings.vision_model)

    def close(self) -> None:
        """Drop the model references; the CUDA cache is left to other services."""
        self.model = None
        self.processor = None
        self.device = None

    def extract_text(
        self,
        images: list[Image.Image],
        *,
        cancel_event: threading.Event,
        deadline_monotonic: float,
    ) -> OcrResult:
        if self.model is None or self.processor is None:
            raise RuntimeError("Vision VLM OCR model has not been loaded")

        import torch
        from transformers import StoppingCriteriaList

        stop = GenerationStop(cancel_event, deadline_monotonic)
        page_texts: list[str] = []

        for image in images:
            stop.raise_if_stopped()
            # The input image is shared with the fallback provider: use it as it is
            # when it is RGB and small enough, otherwise work on one private copy.
            rgb_image = image if image.mode == "RGB" else image.convert("RGB")
            if max(rgb_image.size) > MAX_DIMENSION:
                if rgb_image is image:
                    rgb_image = image.copy()
                rgb_image.thumbnail(
                    (MAX_DIMENSION, MAX_DIMENSION), Image.Resampling.LANCZOS
                )
            try:
                page_texts.append(
                    self._read(rgb_image, stop, torch, StoppingCriteriaList)
                )
            finally:
                if rgb_image is not image:
                    rgb_image.close()

        full_text = "\n\n".join(t for t in page_texts if t).strip()
        return OcrResult(
            text=full_text,
            provider="vision_vlm",
            warnings=[],
            # One entry per image, blank images included.
            pages=[
                OcrPage(page=index, text=text)
                for index, text in enumerate(page_texts, start=1)
            ],
        )

    def _read(
        self,
        rgb_image: Image.Image,
        stop: GenerationStop,
        torch: Any,
        criteria_list: Any,
    ) -> str:
        messages = [
            {
                "role": "user",
                "content": [
                    {"type": "image", "image": rgb_image},
                    {
                        "type": "text",
                        "text": (
                            "Transcribe all readable text from this document page verbatim. "
                            "Preserve the natural reading order, section headings, and layout structure. "
                            "Output only the raw extracted text."
                        ),
                    },
                ],
            }
        ]

        prompt_text = self.processor.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True
        )
        image_inputs, video_inputs = self._process_vision_info(messages)
        inputs = self.processor(
            text=[prompt_text],
            images=image_inputs,
            videos=video_inputs,
            padding=True,
            return_tensors="pt",
        ).to(self.device)
        stop.raise_if_stopped()

        with torch.no_grad():
            generated_ids = self.model.generate(
                **inputs,
                max_new_tokens=2048,
                do_sample=False,
                stopping_criteria=criteria_list([stopping_criteria_class()(stop)]),
            )
        # A stop ends generation on any token: the partial text is never a result.
        stop.raise_if_stopped()

        trimmed_ids = [
            out_ids[len(in_ids) :]
            for in_ids, out_ids in zip(inputs.input_ids, generated_ids, strict=True)
        ]
        return self.processor.batch_decode(
            trimmed_ids, skip_special_tokens=True, clean_up_tokenization_spaces=False
        )[0].strip()

    def _process_vision_info(
        self, messages: list[dict[str, Any]]
    ) -> tuple[list[Any], Any]:
        images: list[Any] = []
        for message in messages:
            for content_item in message.get("content", []):
                if content_item.get("type") == "image":
                    images.append(content_item["image"])
        return images, None
