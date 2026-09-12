import os
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

EmbeddingProviderName = Literal["fake", "sentence-transformers"]
EmbeddingDevice = Literal["auto", "cuda", "cpu"]
EmbeddingDtype = Literal["auto", "float32", "float16", "bfloat16"]


class EmbeddingSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="EMBEDDING_",
        case_sensitive=False,
        extra="ignore",
    )

    enabled: bool = False
    eager_load: bool = False
    provider: EmbeddingProviderName = "sentence-transformers"
    model: str = "BAAI/bge-m3"
    revision: str | None = None
    device: EmbeddingDevice = "auto"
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


embedding_settings = EmbeddingSettings()
