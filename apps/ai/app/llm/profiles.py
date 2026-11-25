import hashlib
import json
from dataclasses import dataclass
from importlib.metadata import version
from typing import Any

from app.core.settings import LlmSettings

# Generic constrained-decoding algorithm. It carries no recruitment prompt, schema
# or policy version: those belong to the Node backend.
DECODER_ALGORITHM = "lmfe-json-schema-prefix-v2"
DECODER_DEPENDENCY = "lm-format-enforcer"
FORCE_FIELD_ORDER = True
MAX_CONSECUTIVE_WHITESPACES = 1


def canonical_hash(value: Any) -> str:
    encoded = json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def decoder_identity() -> dict[str, str]:
    return {
        "algorithm": DECODER_ALGORITHM,
        "dependency": DECODER_DEPENDENCY,
        "version": version(DECODER_DEPENDENCY),
    }


def local_config_hash(
    *,
    provider: str,
    model: str,
    revision: str,
    device: str,
    dtype: str,
    max_context_length: int,
) -> str:
    """Hash of what actually ran: loaded snapshot, device/dtype after any CPU
    fallback, context limit and decoder. Never request data or business versions."""
    return canonical_hash(
        {
            "provider": provider,
            "model": model,
            "revision": revision,
            "device": device,
            "dtype": dtype,
            "maxContextLength": max_context_length,
            "decoder": {
                **decoder_identity(),
                "forceFieldOrder": FORCE_FIELD_ORDER,
                "maxConsecutiveWhitespaces": MAX_CONSECUTIVE_WHITESPACES,
            },
        }
    )


def configured_fingerprint(settings: LlmSettings) -> str:
    return canonical_hash(settings.model_dump(mode="json"))


@dataclass(frozen=True, slots=True)
class LlmModelProfile:
    model: str
    revision: str | None
    max_context_length: int | None
    license_name: str
    trust_remote_code: bool = False


@dataclass(frozen=True, slots=True)
class ResolvedLlmProfile:
    provider: str
    model: str
    revision: str | None
    device: str
    dtype: str
    model_cache_dir: str
    trust_remote_code: bool
    license_name: str
    max_context_length: int | None
    config_hash: str


QWEN_2_5_1_5B_INSTRUCT = LlmModelProfile(
    model="Qwen/Qwen2.5-1.5B-Instruct",
    revision=None,
    max_context_length=32_768,
    license_name="Apache-2.0",
)
QWEN_2_5_3B_INSTRUCT = LlmModelProfile(
    model="Qwen/Qwen2.5-3B-Instruct",
    revision=None,
    max_context_length=32_768,
    license_name="Qwen-Research",
)
KNOWN_LLM_PROFILES = {
    profile.model.casefold(): profile
    for profile in (QWEN_2_5_1_5B_INSTRUCT, QWEN_2_5_3B_INSTRUCT)
}


class LlmProfileError(ValueError):
    pass


def resolve_llm_profile(settings: LlmSettings) -> ResolvedLlmProfile:
    known = KNOWN_LLM_PROFILES.get(settings.model.casefold())
    return ResolvedLlmProfile(
        provider="fake" if settings.provider == "fake" else "huggingface",
        model=known.model if known else settings.model,
        revision=settings.revision or (known.revision if known else None),
        device=settings.device,
        dtype=settings.dtype,
        model_cache_dir=str(settings.model_cache_dir),
        trust_remote_code=settings.trust_remote_code
        or bool(known and known.trust_remote_code),
        license_name=known.license_name if known else "UNKNOWN",
        max_context_length=known.max_context_length if known else None,
        config_hash=configured_fingerprint(settings),
    )
