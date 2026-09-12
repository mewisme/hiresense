from typing import Any

from app.embeddings.base import EmbeddingProviderResult, EmbeddingTask
from app.embeddings.profiles import ResolvedEmbeddingProfile


class SentenceTransformersEmbeddingProvider:
    def __init__(self, profile: ResolvedEmbeddingProfile) -> None:
        self.profile = profile
        self.model: Any | None = None
        self.device: str | None = None

    def load(self) -> None:
        import torch
        from sentence_transformers import SentenceTransformer

        device = self._resolve_device(torch)
        model_kwargs: dict[str, Any] = {}
        dtype = self._resolve_dtype(torch)
        if dtype is not None:
            model_kwargs["dtype"] = dtype

        self.model = SentenceTransformer(
            self.profile.model,
            device=device,
            cache_folder=self.profile.model_cache_dir,
            trust_remote_code=self.profile.trust_remote_code,
            revision=self.profile.revision,
            model_kwargs=model_kwargs or None,
            truncate_dim=self.profile.output_dimension,
        )
        self.model.max_seq_length = self.profile.max_length
        self.device = device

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

        encoded = self.model.encode(texts, **encode_kwargs)
        values = encoded.tolist() if hasattr(encoded, "tolist") else encoded
        vectors = [[float(value) for value in vector] for vector in values]
        return EmbeddingProviderResult(vectors=vectors)

    def _resolve_device(self, torch: Any) -> str:
        if self.profile.device == "auto":
            return "cuda" if torch.cuda.is_available() else "cpu"
        if self.profile.device == "cuda" and not torch.cuda.is_available():
            raise RuntimeError(
                "CUDA embedding device was requested but CUDA is unavailable"
            )
        return self.profile.device

    def _resolve_dtype(self, torch: Any) -> Any | None:
        if self.profile.dtype == "auto":
            return None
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
