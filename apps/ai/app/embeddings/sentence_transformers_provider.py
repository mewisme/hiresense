import logging
import threading
from typing import Any

logger = logging.getLogger(__name__)

from app.embeddings.base import EmbeddingProviderResult, EmbeddingTask
from app.embeddings.profiles import ResolvedEmbeddingProfile


class SentenceTransformersEmbeddingProvider:
    def __init__(self, profile: ResolvedEmbeddingProfile) -> None:
        self.profile = profile
        self.model: Any | None = None
        self.device: str | None = None
        self.dtype: str | None = None
        # One provider lock serializes max_seq_length mutation, encoding, the
        # CUDA->CPU swap and identity updates. It is never held while loading.
        self._inference_lock = threading.Lock()

    def load(self) -> None:
        import torch
        from huggingface_hub import snapshot_download
        from huggingface_hub.errors import LocalEntryNotFoundError
        from sentence_transformers import SentenceTransformer

        snapshot_kwargs = {
            "repo_id": self.profile.model,
            "revision": self.profile.revision,
            "cache_dir": self.profile.model_cache_dir,
        }
        logger.info(
            "Loading embedding model %s (revision=%s, requested device=%s)",
            self.profile.model,
            self.profile.revision or "default",
            self.profile.device,
        )
        try:
            snapshot_path = snapshot_download(local_files_only=True, **snapshot_kwargs)
        except LocalEntryNotFoundError:
            snapshot_path = snapshot_download(local_files_only=False, **snapshot_kwargs)

        target_device = self.profile.device
        should_try_cuda = target_device in ("cuda", "auto")

        if should_try_cuda:
            if torch.cuda.is_available():
                try:
                    logger.info("Attempting to load embedding model on CUDA")
                    self.model = self._create_model(
                        SentenceTransformer,
                        snapshot_path,
                        device="cuda",
                        torch=torch,
                    )
                    self.device = "cuda"
                    logger.info("Loaded embedding model %s on CUDA", self.profile.model)
                    return
                except Exception as error:  # noqa: BLE001  model backends can raise anything; mapped to a typed error
                    logger.warning(
                        "Failed to load embedding model on CUDA (%s); falling back to CPU",
                        type(error).__name__,
                    )
                    if hasattr(torch, "cuda") and torch.cuda.is_available():
                        torch.cuda.empty_cache()
            else:
                logger.warning(
                    "CUDA requested or preferred, but torch.cuda.is_available() is False; falling back to CPU"
                )

        self.model = self._create_model(
            SentenceTransformer,
            snapshot_path,
            device="cpu",
            torch=torch,
        )
        self.device = "cpu"
        logger.info("Loaded embedding model %s on CPU", self.profile.model)

    def close(self) -> None:
        """Drop the model reference. It does not clear the CUDA cache: another
        service in this process may still be using CUDA."""
        with self._inference_lock:
            self.model = None

    def encode(
        self,
        texts: list[str],
        *,
        task: EmbeddingTask,
        batch_size: int,
        max_length: int,
        output_dimension: int,
        normalize: bool,
    ) -> EmbeddingProviderResult:
        with self._inference_lock:
            return self._encode_locked(
                texts,
                task=task,
                batch_size=batch_size,
                max_length=max_length,
                output_dimension=output_dimension,
                normalize=normalize,
            )

    def _encode_locked(
        self,
        texts: list[str],
        *,
        task: EmbeddingTask,
        batch_size: int,
        max_length: int,
        output_dimension: int,
        normalize: bool,
    ) -> EmbeddingProviderResult:
        if self.model is None:
            raise RuntimeError("Sentence Transformers embedding model is not loaded")

        self.model.max_seq_length = max_length
        encode_kwargs: dict[str, Any] = {
            "batch_size": batch_size,
            "show_progress_bar": False,
            "convert_to_numpy": True,
            "convert_to_tensor": False,
            "normalize_embeddings": normalize,
            "truncate_dim": output_dimension,
        }
        prompt_name = self._prompt_name(task)
        if prompt_name is not None:
            encode_kwargs["prompt_name"] = prompt_name
            encode_kwargs["task"] = prompt_name

        try:
            encoded = self.model.encode(texts, **encode_kwargs)
        except Exception as error:
            import torch

            is_cuda_error = self.device == "cuda" and (
                "cuda" in str(error).casefold()
                or (
                    hasattr(torch, "cuda")
                    and isinstance(error, getattr(torch.cuda, "OutOfMemoryError", ()))
                )
            )
            if is_cuda_error:
                logger.warning(
                    "CUDA embedding inference failed (%s); falling back to CPU",
                    type(error).__name__,
                )
                if hasattr(torch, "cuda") and torch.cuda.is_available():
                    torch.cuda.empty_cache()
                self.model = self.model.to("cpu")
                if self.profile.dtype in ("float16", "bfloat16"):
                    # The cold-load CPU policy: half precision is not used on CPU.
                    logger.warning(
                        "dtype %s is not supported/recommended on CPU; using float32",
                        self.profile.dtype,
                    )
                    self.model = self.model.to(torch.float32)
                self.device = "cpu"
                self.dtype = str(self.model.dtype).removeprefix("torch.")
                encoded = self.model.encode(texts, **encode_kwargs)
            else:
                raise
        values = encoded.tolist() if hasattr(encoded, "tolist") else encoded
        vectors = [[float(value) for value in vector] for vector in values]
        # Effective device/dtype captured under the provider lock, with the vectors.
        identity = {
            name: value
            for name, value in (("device", self.device), ("dtype", self.dtype))
            if value is not None
        }
        return EmbeddingProviderResult(vectors=vectors, identity=identity or None)

    def _create_model(
        self,
        sentence_transformer_cls: Any,
        snapshot_path: str,
        *,
        device: str,
        torch: Any,
    ) -> Any:
        model_kwargs: dict[str, Any] = {}
        dtype = self._resolve_dtype(torch, device)
        if dtype is not None:
            model_kwargs["dtype"] = dtype

        model = sentence_transformer_cls(
            snapshot_path,
            device=device,
            cache_folder=self.profile.model_cache_dir,
            trust_remote_code=self.profile.trust_remote_code,
            local_files_only=True,
            model_kwargs=model_kwargs or None,
            truncate_dim=self.profile.output_dimension,
        )
        model.max_seq_length = self.profile.max_length
        self.dtype = str(model.dtype).removeprefix("torch.")
        return model

    def _resolve_dtype(self, torch: Any, device: str) -> Any | None:
        if self.profile.dtype == "auto":
            return None
        if device == "cpu" and self.profile.dtype in ("float16", "bfloat16"):
            logger.warning(
                "dtype %s is not supported/recommended on CPU; falling back to float32",
                self.profile.dtype,
            )
            return torch.float32
        return {
            "float32": torch.float32,
            "float16": torch.float16,
            "bfloat16": torch.bfloat16,
        }[self.profile.dtype]

    def _prompt_name(self, task: EmbeddingTask) -> str | None:
        if task == "retrieval_query":
            return self.profile.query_prompt_name
        if task == "retrieval_document":
            return self.profile.document_prompt_name
        return None
