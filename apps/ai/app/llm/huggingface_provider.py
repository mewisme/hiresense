import logging
import re
import threading
from dataclasses import replace
from pathlib import Path
from typing import Any

from app.core.generation import (
    GenerationInterrupted,
    GenerationStop,
    stopping_criteria_class,
)
from app.llm.base import LlmGenerationResult, LlmProvider
from app.llm.decoding import JsonSchemaDecoder
from app.llm.profiles import (
    LlmProfileError,
    ResolvedLlmProfile,
    decoder_identity,
    local_config_hash,
)
from app.schemas.inference import (
    InferenceMessage,
    LocalDecoderIdentity,
    LocalModelIdentity,
)

logger = logging.getLogger(__name__)


def supported_context_length(
    model_config: Any, tokenizer: Any, known_limit: int | None
) -> int:
    """Only real model/tokenizer limits are usable; HF's huge sentinel is not a limit."""
    limits: list[int] = []
    configs = (model_config, getattr(model_config, "text_config", None))
    for config in configs:
        for name in (
            "max_position_embeddings",
            "n_positions",
            "max_seq_len",
            "seq_length",
        ):
            value = getattr(config, name, None)
            if (
                isinstance(value, int)
                and not isinstance(value, bool)
                and 0 < value < 1_000_000_000
            ):
                limits.append(value)
    value = getattr(tokenizer, "model_max_length", None)
    if (
        isinstance(value, int)
        and not isinstance(value, bool)
        and 0 < value < 1_000_000_000
    ):
        limits.append(value)
    if not limits:
        raise LlmProfileError("Loaded model does not declare a usable context limit")
    if known_limit is not None:
        limits.append(known_limit)
    return min(limits)


class HuggingFaceLlmProvider(LlmProvider):
    def __init__(self, profile: ResolvedLlmProfile) -> None:
        self.profile = profile
        self.tokenizer: Any | None = None
        self.model: Any | None = None
        self.device: str | None = None
        self.decoder: JsonSchemaDecoder | None = None
        self._identity: LocalModelIdentity | None = None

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
        from transformers import AutoModelForCausalLM, AutoTokenizer

        snapshot_kwargs = {
            "repo_id": self.profile.model,
            "revision": self.profile.revision,
            "cache_dir": self.profile.model_cache_dir,
        }
        logger.info(
            "Loading LLM %s (revision=%s, requested device=%s)",
            self.profile.model,
            self.profile.revision or "default",
            self.profile.device,
        )
        try:
            snapshot_path = snapshot_download(local_files_only=True, **snapshot_kwargs)
        except LocalEntryNotFoundError:
            snapshot_path = snapshot_download(local_files_only=False, **snapshot_kwargs)

        self.tokenizer = AutoTokenizer.from_pretrained(
            snapshot_path,
            trust_remote_code=self.profile.trust_remote_code,
        )
        if self.profile.device in ("cuda", "auto") and torch.cuda.is_available():
            try:
                dtype = {
                    "float32": torch.float32,
                    "float16": torch.float16,
                    "bfloat16": torch.bfloat16,
                }.get(self.profile.dtype)
                if dtype is None:
                    dtype = (
                        torch.bfloat16
                        if torch.cuda.is_bf16_supported()
                        else torch.float16
                    )
                self.model = AutoModelForCausalLM.from_pretrained(
                    snapshot_path,
                    dtype=dtype,
                    device_map={"": "cuda"},
                    trust_remote_code=self.profile.trust_remote_code,
                )
                self.model.eval()
            except Exception:  # noqa: BLE001  model backends can raise anything; mapped to a typed error
                # Never interpolate model exceptions: they may contain input text.
                logger.warning("LLM CUDA load failed; falling back to CPU")
                self.model = None
                torch.cuda.empty_cache()
        if self.model is None:
            self.model = AutoModelForCausalLM.from_pretrained(
                snapshot_path,
                dtype=torch.float32,
                device_map={"": "cpu"},
                trust_remote_code=self.profile.trust_remote_code,
            )
            self.model.eval()

        revision = Path(snapshot_path).name
        if not re.fullmatch(r"[a-fA-F0-9]{40,64}", revision):
            revision = getattr(self.model.config, "_commit_hash", None)
        if not isinstance(revision, str) or not re.fullmatch(
            r"[a-fA-F0-9]{40,64}", revision
        ):
            raise LlmProfileError("Loaded model has no immutable snapshot revision")
        parameter = next(self.model.parameters())
        self.device = str(parameter.device)
        dtype_name = str(parameter.dtype).removeprefix("torch.")
        context_limit = supported_context_length(
            self.model.config, self.tokenizer, self.profile.max_context_length
        )
        self.profile = replace(
            self.profile,
            revision=revision.lower(),
            device=self.device,
            dtype=dtype_name,
            max_context_length=context_limit,
        )
        self._identity = LocalModelIdentity(
            provider="huggingface",
            model=self.profile.model,
            revision=self.profile.revision,
            device=self.device,
            dtype=dtype_name,
            config_hash=local_config_hash(
                provider="huggingface",
                model=self.profile.model,
                revision=self.profile.revision,
                device=self.device,
                dtype=dtype_name,
                max_context_length=context_limit,
            ),
            max_context_length=context_limit,
            decoder=LocalDecoderIdentity(**decoder_identity()),
        )
        self.decoder = JsonSchemaDecoder(self.tokenizer, self.model)
        logger.info(
            "Loaded LLM %s revision=%s device=%s dtype=%s context=%d",
            self.profile.model,
            self.profile.revision,
            self.device,
            dtype_name,
            context_limit,
        )

    def close(self) -> None:
        """Drop every model reference. It does not move weights or clear the CUDA
        cache: another service in this process may still be using CUDA."""
        if self.decoder is not None:
            self.decoder.close()
        self.decoder = None
        self.model = None
        self.tokenizer = None
        self.device = None
        self._identity = None

    def describe_identity(self) -> LocalModelIdentity:
        if self._identity is None:
            raise LlmProfileError("LLM model identity is not resolved")
        return self._identity.model_copy(deep=True)

    def render_prompt(
        self, messages: list[InferenceMessage], assistant_prefix: str | None
    ) -> str:
        # Token counting and generation both consume this exact string.
        if self.tokenizer is None:
            raise LlmProfileError("LLM tokenizer is not loaded")
        rendered = self.tokenizer.apply_chat_template(
            [
                {"role": message.role, "content": message.content}
                for message in messages
            ],
            tokenize=False,
            add_generation_prompt=True,
        )
        if not isinstance(rendered, str):
            raise LlmProfileError("LLM chat template did not render text")
        return rendered + (assistant_prefix or "")

    def count_tokens(self, prompt: str) -> int:
        if self.tokenizer is None:
            raise LlmProfileError("LLM tokenizer is not loaded")
        return len(
            self.tokenizer.encode(prompt, add_special_tokens=False, truncation=False)
        )

    def generate(
        self,
        prompt: str,
        *,
        max_new_tokens: int,
        temperature: float,
        deadline_monotonic: float,
        cancel_event: threading.Event,
        json_schema: dict[str, Any] | None = None,
    ) -> LlmGenerationResult:
        if self.model is None or self.tokenizer is None:
            raise RuntimeError("LLM model has not been loaded")
        import torch
        from transformers import StoppingCriteriaList

        stop = GenerationStop(cancel_event, deadline_monotonic)
        try:
            stop.raise_if_stopped()
            # The chat template already rendered every special token as text.
            inputs = self.tokenizer(
                prompt,
                return_tensors="pt",
                truncation=False,
                add_special_tokens=False,
            ).to(self.device)
            input_len = inputs.input_ids.shape[1]
            generate_kwargs: dict[str, Any] = {
                "max_new_tokens": max_new_tokens,
                "pad_token_id": self.tokenizer.pad_token_id
                if self.tokenizer.pad_token_id is not None
                else self.tokenizer.eos_token_id,
                "do_sample": temperature > 0,
                "stopping_criteria": StoppingCriteriaList(
                    [stopping_criteria_class()(stop)]
                ),
            }
            if temperature > 0:
                generate_kwargs["temperature"] = temperature
            if json_schema is not None:
                generate_kwargs["prefix_allowed_tokens_fn"] = (
                    self.decoder.prefix_allowed_tokens(json_schema, stop)
                )
            stop.raise_if_stopped()
            with torch.inference_mode():
                outputs = self.model.generate(**inputs, **generate_kwargs)
        except GenerationInterrupted as interrupted:
            return LlmGenerationResult(
                text="", tokens_generated=0, finish_reason=interrupted.reason
            )
        new_tokens = outputs[0][input_len:]
        eos = getattr(self.model.generation_config, "eos_token_id", None)
        if eos is None:
            eos = self.tokenizer.eos_token_id
        eos_ids = set(eos if isinstance(eos, (list, tuple)) else [eos])
        finished = bool(len(new_tokens) and int(new_tokens[-1]) in eos_ids)
        # A deadline/cancel stop can end on any token: it is never a completed result.
        finish_reason = stop.reason or (
            "stop"
            if finished
            else "length"
            if len(new_tokens) >= max_new_tokens
            else "unknown"
        )
        return LlmGenerationResult(
            text=self.tokenizer.decode(new_tokens, skip_special_tokens=True),
            tokens_generated=len(new_tokens),
            finish_reason=finish_reason,
        )
