import asyncio
import hashlib
import json
import math
import time
from dataclasses import asdict, dataclass
from enum import StrEnum

from app.core.metrics import AiMetrics, ai_metrics
from app.core.settings import EmbeddingSettings, embedding_settings
from app.embeddings.base import EmbeddingProvider, EmbeddingTask
from app.embeddings.fake import FakeEmbeddingProvider
from app.embeddings.profiles import (
    EmbeddingProfileError,
    ResolvedEmbeddingProfile,
    resolve_embedding_profile,
)


class EmbeddingRuntimeState(StrEnum):
    DISABLED = "DISABLED"
    UNINITIALIZED = "UNINITIALIZED"
    LOADING = "LOADING"
    READY = "READY"
    FAILED = "FAILED"


class EmbeddingRuntimeError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True, slots=True)
class EmbeddingRuntimeResult:
    profile: ResolvedEmbeddingProfile
    config_hash: str
    input_hashes: list[str]
    vectors: list[list[float]]


class EmbeddingRuntime:
    def __init__(
        self, settings: EmbeddingSettings, metrics: AiMetrics = ai_metrics
    ) -> None:
        self.settings = settings
        self.metrics = metrics
        self.state = (
            EmbeddingRuntimeState.UNINITIALIZED
            if settings.enabled
            else EmbeddingRuntimeState.DISABLED
        )
        self.profile: ResolvedEmbeddingProfile | None = None
        self.provider: EmbeddingProvider | None = None
        self.failure: str | None = None
        self._load_lock = asyncio.Lock()
        self._publish_runtime_state()

    async def initialize(self) -> None:
        if not self.settings.enabled:
            self._set_state(EmbeddingRuntimeState.DISABLED)
            return
        if self.state is EmbeddingRuntimeState.READY:
            return

        async with self._load_lock:
            if self.state is EmbeddingRuntimeState.READY:
                return
            self._set_state(EmbeddingRuntimeState.LOADING)
            self.failure = None
            started_at = time.perf_counter()
            load_result = "success"
            try:
                profile = resolve_embedding_profile(self.settings)
                provider = self._create_provider(profile)
                await asyncio.to_thread(provider.load)
                self.profile = profile
                self.provider = provider
                self._set_state(EmbeddingRuntimeState.READY)
            except EmbeddingProfileError as error:
                load_result = "failure"
                self._set_state(EmbeddingRuntimeState.FAILED)
                self.failure = str(error)
                raise EmbeddingRuntimeError(
                    "EMBEDDING_CONFIG_INVALID", str(error)
                ) from error
            except EmbeddingRuntimeError as error:
                load_result = "failure"
                self._set_state(EmbeddingRuntimeState.FAILED)
                self.failure = error.message
                raise
            except Exception as error:
                load_result = "failure"
                self._set_state(EmbeddingRuntimeState.FAILED)
                self.failure = str(error)
                raise EmbeddingRuntimeError(
                    "EMBEDDING_MODEL_LOAD_FAILED",
                    f"Embedding model failed to load: {error}",
                ) from error
            finally:
                self.metrics.observe_model_load(
                    time.perf_counter() - started_at, load_result
                )

    def describe_profile(self) -> tuple[ResolvedEmbeddingProfile, str]:
        if not self.settings.enabled:
            raise EmbeddingRuntimeError(
                "EMBEDDINGS_DISABLED", "Embedding runtime is disabled"
            )
        try:
            profile = self.profile or resolve_embedding_profile(self.settings)
        except EmbeddingProfileError as error:
            raise EmbeddingRuntimeError(
                "EMBEDDING_CONFIG_INVALID", str(error)
            ) from error
        return profile, self._config_hash(profile)

    async def embed(
        self, texts: list[str], task: EmbeddingTask
    ) -> EmbeddingRuntimeResult:
        if not self.settings.enabled:
            raise EmbeddingRuntimeError(
                "EMBEDDINGS_DISABLED", "Embedding runtime is disabled"
            )
        if self.state is not EmbeddingRuntimeState.READY:
            await self.initialize()
        if self.profile is None or self.provider is None:
            raise EmbeddingRuntimeError(
                "EMBEDDING_RUNTIME_UNAVAILABLE",
                "Embedding runtime is not initialized",
            )

        try:
            with self.metrics.measure_model("embedding_encode"):
                result = await asyncio.to_thread(
                    self.provider.encode,
                    texts,
                    task=task,
                    batch_size=self.profile.batch_size,
                    max_length=self.profile.max_length,
                    output_dimension=self.profile.output_dimension,
                    normalize=self.profile.normalize,
                )
        except EmbeddingRuntimeError:
            raise
        except Exception as error:
            raise EmbeddingRuntimeError(
                "EMBEDDING_INFERENCE_FAILED",
                f"Embedding inference failed: {error}",
            ) from error

        self._validate_vectors(texts, result.vectors, self.profile.output_dimension)
        return EmbeddingRuntimeResult(
            profile=self.profile,
            config_hash=self._config_hash(self.profile),
            input_hashes=[self._input_hash(text) for text in texts],
            vectors=result.vectors,
        )

    def is_ready(self) -> bool:
        if not self.settings.enabled:
            return True
        if self.state is EmbeddingRuntimeState.READY:
            return True
        return (
            not self.settings.eager_load
            and self.state is EmbeddingRuntimeState.UNINITIALIZED
        )

    def readiness_error(self) -> tuple[str, str] | None:
        if self.is_ready():
            return None
        if self.state is EmbeddingRuntimeState.FAILED:
            return (
                "EMBEDDING_RUNTIME_FAILED",
                self.failure or "Embedding runtime initialization failed",
            )
        return (
            "EMBEDDING_RUNTIME_LOADING",
            "Embedding runtime is loading",
        )

    def _set_state(self, state: EmbeddingRuntimeState) -> None:
        self.state = state
        self._publish_runtime_state()

    def _publish_runtime_state(self) -> None:
        self.metrics.set_embedding_runtime_state(
            ready=self.is_ready(),
            model_loaded=self.state is EmbeddingRuntimeState.READY,
        )

    def _create_provider(self, profile: ResolvedEmbeddingProfile) -> EmbeddingProvider:
        if profile.provider == "fake":
            return FakeEmbeddingProvider()
        if profile.provider == "sentence-transformers":
            try:
                from app.embeddings.sentence_transformers_provider import (
                    SentenceTransformersEmbeddingProvider,
                )
            except ImportError as error:
                raise EmbeddingRuntimeError(
                    "EMBEDDING_PROVIDER_UNAVAILABLE",
                    "sentence-transformers provider is not installed",
                ) from error
            return SentenceTransformersEmbeddingProvider(profile)
        raise EmbeddingRuntimeError(
            "EMBEDDING_PROVIDER_UNSUPPORTED",
            f"Unsupported embedding provider: {profile.provider}",
        )

    @staticmethod
    def _validate_vectors(
        texts: list[str], vectors: list[list[float]], dimension: int
    ) -> None:
        if len(vectors) != len(texts):
            raise EmbeddingRuntimeError(
                "EMBEDDING_INVALID_OUTPUT",
                "Embedding provider returned a different vector count than input count",
            )
        for vector in vectors:
            if len(vector) != dimension:
                raise EmbeddingRuntimeError(
                    "EMBEDDING_INVALID_OUTPUT",
                    f"Embedding provider returned dimension {len(vector)}; expected {dimension}",
                )
            if not all(math.isfinite(value) for value in vector):
                raise EmbeddingRuntimeError(
                    "EMBEDDING_INVALID_OUTPUT",
                    "Embedding provider returned a non-finite vector value",
                )

    @staticmethod
    def _input_hash(text: str) -> str:
        return hashlib.sha256(text.encode("utf-8")).hexdigest()

    @staticmethod
    def _config_hash(profile: ResolvedEmbeddingProfile) -> str:
        payload = json.dumps(
            asdict(profile),
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=True,
        )
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()


embedding_runtime = EmbeddingRuntime(embedding_settings)


def get_embedding_runtime() -> EmbeddingRuntime:
    return embedding_runtime
