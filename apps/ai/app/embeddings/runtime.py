import asyncio
import hashlib
import json
import logging
import math
import threading
import time
from collections import deque
from dataclasses import asdict, dataclass, replace
from enum import StrEnum

from app.core.metrics import AiMetrics
from app.core.model_loading import load_model
from app.core.settings import EmbeddingSettings
from app.core.tasks import OwnedTasks
from app.embeddings.base import EmbeddingProvider, EmbeddingTask
from app.embeddings.fake import FakeEmbeddingProvider
from app.embeddings.profiles import (
    EmbeddingProfileError,
    ResolvedEmbeddingProfile,
    resolve_embedding_profile,
)

logger = logging.getLogger(__name__)


# One request owns initialization/encoding; at most this many wait behind it. The
# budget covers the wait, the model load and the encode.
MAX_WAITING = 2
REQUEST_BUDGET_SECONDS = 25.0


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
        self, settings: EmbeddingSettings, metrics: AiMetrics | None = None
    ) -> None:
        self.settings = settings
        self.metrics = metrics if metrics is not None else AiMetrics()
        self.state = (
            EmbeddingRuntimeState.UNINITIALIZED
            if settings.enabled
            else EmbeddingRuntimeState.DISABLED
        )
        self.profile: ResolvedEmbeddingProfile | None = None
        self.provider: EmbeddingProvider | None = None
        self.failure: str | None = None
        self._initialization_task: asyncio.Task[None] | None = None
        self._tasks = OwnedTasks()
        # True while one request owns initialization/encoding; waiters are served
        # first come, first served and leave the queue when they give up.
        self._active = False
        self._waiters: deque[asyncio.Future[bool]] = deque()
        self._publish_runtime_state()

    async def initialize(self, *, deadline: float | None = None) -> None:
        """`deadline` (event-loop time) bounds this waiter only, never the shared load:
        `TimeoutError` is raised and the load keeps going for the next caller."""
        if not self.settings.enabled:
            self._set_state(EmbeddingRuntimeState.DISABLED)
            return
        if self.state is EmbeddingRuntimeState.READY:
            return

        task = self._initialization_task
        if task is None:
            self._set_state(EmbeddingRuntimeState.LOADING)
            self.failure = None
            task = self._tasks.start(self._initialize_owned())
            self._initialization_task = task
            task.add_done_callback(self._finish_initialization)
        # Waiting never cancels the owned task if this HTTP waiter is cancelled,
        # so the actual load stays owned and reusable.
        await self._tasks.wait(task, deadline=deadline)

    def _finish_initialization(self, task: asyncio.Task[None]) -> None:
        # A later initialize() may retry after an actual load failure.
        if self._initialization_task is task:
            self._initialization_task = None

    async def _initialize_owned(self) -> None:
        started_at = time.perf_counter()
        load_result = "success"
        try:
            profile = resolve_embedding_profile(self.settings)
            provider = self._create_provider(profile)
            await asyncio.to_thread(load_model, provider.load)
            if self._tasks.closing:
                # Teardown began while loading: never publish READY for a dying runtime.
                provider.close()
                return
            profile = replace(
                profile,
                device=getattr(provider, "device", None) or profile.device,
                dtype=getattr(provider, "dtype", None) or profile.dtype,
            )
            self.profile = profile
            self.provider = provider
            self._set_state(EmbeddingRuntimeState.READY)
        except EmbeddingProfileError as error:
            load_result = "failure"
            self._set_state(EmbeddingRuntimeState.FAILED)
            # Profile messages are developer-authored configuration text.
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
            self.failure = "Embedding model failed to load"
            logger.warning("Embedding model load failed: %s", type(error).__name__)
            raise EmbeddingRuntimeError(
                "EMBEDDING_MODEL_LOAD_FAILED", self.failure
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
        """Admission comes before the model load: one request owns initialization and
        encoding, two may wait, the rest get `EMBEDDING_BUSY`. The whole request has
        25 s (`EMBEDDING_TIMEOUT`). Cancelling a waiter that has not started removes
        it; an owner whose thread started keeps the slot until the thread ended."""
        if not self.settings.enabled:
            raise EmbeddingRuntimeError(
                "EMBEDDINGS_DISABLED", "Embedding runtime is disabled"
            )
        loop = asyncio.get_running_loop()
        deadline = loop.time() + REQUEST_BUDGET_SECONDS
        await self._admit(deadline)
        cancel_event = threading.Event()
        try:
            owner = self._tasks.start(
                self._embed_owned(texts, task, deadline, cancel_event),
                cancel_event=cancel_event,
            )
        except BaseException:
            self._release_slot()
            raise
        try:
            return await self._tasks.wait(owner, deadline=deadline)
        except TimeoutError:
            raise self._timeout() from None

    async def _admit(self, deadline: float) -> None:
        if self._tasks.closing:
            raise EmbeddingRuntimeError(
                "EMBEDDING_RUNTIME_UNAVAILABLE", "Embedding runtime is closing"
            )
        if not self._active:
            self._active = True
            return
        if len(self._waiters) >= MAX_WAITING:
            raise EmbeddingRuntimeError(
                "EMBEDDING_BUSY", "Embedding runtime is processing other requests"
            )
        waiter: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
        self._waiters.append(waiter)
        try:
            async with asyncio.timeout_at(deadline):
                await waiter
        except BaseException as error:
            granted = (
                waiter.done() and not waiter.cancelled() and waiter.exception() is None
            )
            if granted:
                # The slot was handed over just as this waiter gave up: pass it on.
                self._release_slot()
            else:
                waiter.cancel()
                if waiter in self._waiters:
                    self._waiters.remove(waiter)
            if isinstance(error, TimeoutError):
                raise self._timeout() from None
            raise

    def _release_slot(self) -> None:
        while self._waiters:
            waiter = self._waiters.popleft()
            if not waiter.done():
                waiter.set_result(True)
                return
        self._active = False

    @staticmethod
    def _timeout() -> EmbeddingRuntimeError:
        return EmbeddingRuntimeError("EMBEDDING_TIMEOUT", "Embedding request timed out")

    async def _embed_owned(
        self,
        texts: list[str],
        task: EmbeddingTask,
        deadline: float,
        cancel_event: threading.Event,
    ) -> EmbeddingRuntimeResult:
        # Only this owner releases the slot, after the encode thread has really
        # finished and its result has been validated and snapshotted.
        try:
            if self.state is not EmbeddingRuntimeState.READY:
                try:
                    await self.initialize(deadline=deadline)
                except TimeoutError:
                    raise self._timeout() from None
            # Past the deadline or abandoned while the shared load ran: never encode.
            if cancel_event.is_set():
                raise EmbeddingRuntimeError(
                    "EMBEDDING_CANCELLED", "Embedding request was cancelled"
                )
            if asyncio.get_running_loop().time() >= deadline:
                raise self._timeout()
            return await self._encode(texts, task)
        finally:
            self._release_slot()

    async def _encode(
        self, texts: list[str], task: EmbeddingTask
    ) -> EmbeddingRuntimeResult:
        profile, provider = self.profile, self.provider
        if profile is None or provider is None:
            raise EmbeddingRuntimeError(
                "EMBEDDING_RUNTIME_UNAVAILABLE",
                "Embedding runtime is not initialized",
            )
        try:
            with self.metrics.measure_model("embedding_encode"):
                result = await asyncio.to_thread(
                    provider.encode,
                    texts,
                    task=task,
                    batch_size=profile.batch_size,
                    max_length=profile.max_length,
                    output_dimension=profile.output_dimension,
                    normalize=profile.normalize,
                )
        except EmbeddingRuntimeError:
            raise
        except Exception as error:
            logger.warning("Embedding inference failed: %s", type(error).__name__)
            raise EmbeddingRuntimeError(
                "EMBEDDING_INFERENCE_FAILED", "Embedding inference failed"
            ) from error
        # The provider snapshots effective device/dtype under its own lock, so a
        # CUDA->CPU switch is attributed to exactly the response it produced.
        used = replace(profile, **result.identity) if result.identity else profile
        self._validate_vectors(texts, result.vectors, used.output_dimension)
        self.profile = used
        return EmbeddingRuntimeResult(
            profile=used,
            config_hash=self._config_hash(used),
            input_hashes=[self._input_hash(text) for text in texts],
            vectors=result.vectors,
        )

    async def aclose(self) -> None:
        """Stop admission, wait for real load/encode work, then release the model.
        Safe to call more than once."""
        closing = EmbeddingRuntimeError(
            "EMBEDDING_RUNTIME_UNAVAILABLE", "Embedding runtime is closing"
        )
        waiters, self._waiters = list(self._waiters), deque()
        for waiter in waiters:
            if not waiter.done():
                waiter.set_exception(closing)
        await self._tasks.aclose()
        provider, self.provider = self.provider, None
        if provider is not None:
            provider.close()
        self._publish_runtime_state()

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
