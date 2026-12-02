import os
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# The Python service only runs local models and PDF/OCR tools. Remote providers
# (OpenAI-compatible / Anthropic / HTTP OCR) are called by the Node backend.
EmbeddingProviderName = Literal["auto", "fake", "sentence-transformers"]
EmbeddingDevice = Literal["cuda", "cpu", "auto"]
EmbeddingDtype = Literal["auto", "float32", "float16", "bfloat16"]


class EmbeddingSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="AI_EMBEDDING_",
        case_sensitive=False,
        extra="ignore",
    )

    enabled: bool = False
    eager_load: bool = False
    provider: EmbeddingProviderName = "auto"
    model: str = "BAAI/bge-m3"
    revision: str | None = None
    device: EmbeddingDevice = "cuda"
    dtype: EmbeddingDtype = "auto"
    batch_size: int = Field(default=8, ge=1, le=256)
    max_length: int | None = Field(default=None, ge=1, le=65_536)
    output_dimension: int | None = Field(default=None, ge=1, le=65_536)
    normalize: bool = True
    model_cache_dir: Path = Field(
        default_factory=lambda: Path(os.getenv("HF_HOME", ".cache/huggingface"))
    )
    trust_remote_code: bool | None = None
    allow_restricted_license: bool = False


LlmProviderName = Literal["auto", "fake", "huggingface"]
LlmDevice = Literal["cuda", "cpu", "auto"]
LlmDtype = Literal["auto", "float32", "float16", "bfloat16"]


class LlmSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="AI_LLM_",
        case_sensitive=False,
        extra="ignore",
    )

    enabled: bool = False
    eager_load: bool = False
    warmup: bool = True
    provider: LlmProviderName = "auto"
    model: str = "Qwen/Qwen2.5-1.5B-Instruct"
    revision: str | None = None
    device: LlmDevice = "cuda"
    dtype: LlmDtype = "auto"
    model_cache_dir: Path = Field(
        default_factory=lambda: Path(os.getenv("HF_HOME", ".cache/huggingface"))
    )
    trust_remote_code: bool = False
    # Technical ceilings of this local service. Requests above them are rejected
    # (422), never clamped; the backend owns the per-task budgets below them.
    max_output_tokens: int = Field(default=8192, ge=1, le=131_072)
    max_request_timeout_seconds: float = Field(default=300.0, ge=1.0, le=3600.0)
    # Defaults the backend discovers via GET /v2/limits and sends with each request
    # (it owns per-task budgets for remote calls; these only size local generation).
    default_max_new_tokens: int = Field(default=1536, ge=1, le=131_072)
    default_temperature: float = Field(default=0.1, ge=0.0, le=2.0)
    default_timeout_seconds: float = Field(default=25.0, ge=1.0, le=3600.0)


OcrProviderMode = Literal["fake", "vision_vlm", "lightweight", "auto"]


class OcrSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="AI_OCR_",
        case_sensitive=False,
        extra="ignore",
    )

    enabled: bool = False
    eager_load: bool = False
    mode: OcrProviderMode = "auto"
    vision_model: str = "Qwen/Qwen2-VL-2B-Instruct"
    vision_device: str = "cuda"
    vision_dtype: str = "auto"
    tesseract_cmd: str | None = None
    timeout_seconds: float = Field(default=35.0, ge=1.0, le=300.0)
    max_image_pixels: int = Field(default=25_000_000, gt=0)
    max_document_pixels: int = Field(default=100_000_000, gt=0)
    model_cache_dir: Path = Field(
        default_factory=lambda: Path(os.getenv("HF_HOME", ".cache/huggingface"))
    )


class ServiceAuthSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="AI_SERVICE_",
        case_sensitive=False,
        extra="ignore",
        hide_input_in_errors=True,
        populate_by_name=True,
    )

    api_key: SecretStr | None = None
    # Explicit opt-out for local development only; never inferred from the
    # environment name or from a missing key.
    allow_unauthenticated: bool = Field(
        default=False, validation_alias="AI_ALLOW_UNAUTHENTICATED"
    )

    @field_validator("api_key", mode="before")
    @classmethod
    def _validate_api_key(cls, v: object) -> object:
        if v is None:
            return None
        if isinstance(v, str):
            trimmed = v.strip()
            if not trimmed:
                return None
            return SecretStr(trimmed)
        return v

    def validate_for_runtime(self) -> None:
        is_production = os.getenv("NODE_ENV", "").strip().lower() == "production"
        if is_production and self.api_key is None:
            raise ValueError("AI_SERVICE_API_KEY is required in production")
        if self.api_key is None and not self.allow_unauthenticated:
            raise ValueError(
                "AI_SERVICE_API_KEY is required; set AI_ALLOW_UNAUTHENTICATED=true "
                "only for local development without service authentication"
            )
        if self.api_key is not None:
            secret_bytes = self.api_key.get_secret_value().encode("utf-8")
            if len(secret_bytes) < 32:
                raise ValueError("AI_SERVICE_API_KEY must be at least 32 UTF-8 bytes")


@dataclass(frozen=True, slots=True)
class AiSettings:
    """One immutable snapshot of the process configuration. Reading it starts no
    model, executor or logging; the application lifespan owns all of that."""

    embedding: EmbeddingSettings
    llm: LlmSettings
    ocr: OcrSettings
    service_auth: ServiceAuthSettings
    dev_endpoints_disabled: bool

    @classmethod
    def from_environment(cls) -> "AiSettings":
        return cls(
            embedding=EmbeddingSettings(),
            llm=LlmSettings(),
            ocr=OcrSettings(),
            service_auth=ServiceAuthSettings(),
            # Production never exposes the OpenAPI docs, whatever the flag says.
            dev_endpoints_disabled=(
                os.getenv("NODE_ENV", "").strip().lower() == "production"
                or os.getenv("API_DISABLE_DEV_ENDPOINTS", "false").strip().lower()
                == "true"
            ),
        )
