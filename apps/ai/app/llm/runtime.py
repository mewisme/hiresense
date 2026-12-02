import asyncio
import threading
import time
from dataclasses import dataclass, replace
from enum import StrEnum

from app.core.metrics import AiMetrics
from app.core.model_loading import load_model
from app.core.settings import LlmSettings
from app.core.tasks import OwnedTasks
from app.llm.base import LlmGenerationResult, LlmProvider
from app.llm.fake import FakeLlmProvider
from app.llm.huggingface_provider import HuggingFaceLlmProvider
from app.llm.json_schema import UnsupportedJsonSchema, validate_decoding_schema
from app.llm.profiles import (
    LlmProfileError,
    ResolvedLlmProfile,
    configured_fingerprint,
    resolve_llm_profile,
)
from app.schemas.inference import (
    InferenceMessage,
    LocalGenerationRequest,
    LocalModelIdentity,
    LocalModelProfileResponse,
)


class LlmRuntimeState(StrEnum):
    DISABLED = "DISABLED"
    UNINITIALIZED = "UNINITIALIZED"
    LOADING = "LOADING"
    READY = "READY"
    FAILED = "FAILED"


class LlmRuntimeError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True, slots=True)
class LlmGeneration:
    result: LlmGenerationResult
    identity: LocalModelIdentity


class LlmRuntime:
    """Generic local text generation. It knows nothing about recruitment prompts,
    schemas or fallback policy: callers send messages and an optional JSON schema."""

    def __init__(self, settings: LlmSettings, metrics: AiMetrics | None = None) -> None:
        self.settings = settings
        self.metrics = metrics if metrics is not None else AiMetrics()
        self.state = (
            LlmRuntimeState.UNINITIALIZED
            if settings.enabled
            else LlmRuntimeState.DISABLED
        )
        self.profile: ResolvedLlmProfile | None = None
        self.provider: LlmProvider | None = None
        self.failure: str | None = None
        self._failure_code = "LLM_MODEL_LOAD_FAILED"
        self._identity: LocalModelIdentity | None = None
        self._tasks = OwnedTasks()
        self._initialization_task: asyncio.Task[None] | None = None
        self._generation_lock = asyncio.Lock()
        self._generation_waiters = 0
        self._configured_fingerprint = configured_fingerprint(settings)
        self._publish_runtime_state()

    def is_ready(self) -> bool:
        return self.state is LlmRuntimeState.READY

    def readiness_error(self) -> tuple[str, str] | None:
        if self.is_ready() or not self.settings.enabled:
            return None
        if self.state is LlmRuntimeState.UNINITIALIZED and not self.settings.eager_load:
            return None
        if self.state is LlmRuntimeState.FAILED:
            return (self._failure_code, self.failure or "LLM initialization failed")
        return ("LLM_RUNTIME_LOADING", "LLM runtime is loading")

    def describe_profile(self) -> LocalModelProfileResponse:
        """Metadata only. In particular this method must never initialize the model."""
        return LocalModelProfileResponse(
            state=self.state.value,
            configured_fingerprint=self._configured_fingerprint,
            profile=self._identity.model_copy(deep=True)
            if self.is_ready() and self._identity
            else None,
        )

    async def initialize(self, *, deadline: float | None = None) -> None:
        """`deadline` is an event-loop time bounding this waiter, never the owned load."""
        if not self.settings.enabled:
            self._set_state(LlmRuntimeState.DISABLED)
            return
        if self.is_ready():
            return
        if self.state is LlmRuntimeState.FAILED:
            raise LlmRuntimeError(
                self._failure_code, self.failure or "LLM initialization failed"
            )
        if self._initialization_task is None:
            self._set_state(LlmRuntimeState.LOADING)
            self._initialization_task = self._tasks.start(self._initialize_owned())
        # Waiting never cancels the owned load if this HTTP waiter is cancelled or times out.
        try:
            await self._tasks.wait(self._initialization_task, deadline=deadline)
        except TimeoutError:
            raise LlmRuntimeError(
                "LLM_TIMEOUT", "LLM runtime initialization timed out"
            ) from None

    async def _initialize_owned(self) -> None:
        started_at = time.perf_counter()
        load_result = "success"
        provider: LlmProvider | None = None
        try:
            profile = resolve_llm_profile(self.settings)
            provider = self._create_provider(profile)
            await asyncio.to_thread(load_model, provider.load)
            identity = provider.describe_identity()
            if self.settings.warmup and not self._tasks.closing:
                # LOADING rejects all callers, so warmup shares the same exclusive lifetime.
                warmup_cancel = threading.Event()
                try:
                    prompt = provider.render_prompt(
                        [InferenceMessage(role="user", content="Hi")], None
                    )
                    await asyncio.to_thread(
                        provider.generate,
                        prompt,
                        max_new_tokens=10,
                        temperature=0,
                        deadline_monotonic=time.monotonic()
                        + self.settings.max_request_timeout_seconds,
                        cancel_event=warmup_cancel,
                    )
                finally:
                    warmup_cancel.set()
            if self._tasks.closing:
                # Teardown began while loading: never publish READY for a dying runtime.
                provider.close()
                return
            self.profile = replace(
                profile,
                revision=identity.revision,
                device=identity.device,
                dtype=identity.dtype,
                max_context_length=identity.max_context_length,
            )
            self.provider = provider
            self._identity = identity.model_copy(deep=True)
            self._set_state(LlmRuntimeState.READY)
        except LlmProfileError:
            load_result = "failure"
            self._discard(provider)
            self._failure_code = "LLM_CONFIG_INVALID"
            self.failure = "LLM configuration is invalid"
            self._set_state(LlmRuntimeState.FAILED)
            raise LlmRuntimeError(self._failure_code, self.failure) from None
        except Exception:  # noqa: BLE001  model backends can raise anything; mapped to a typed error
            load_result = "failure"
            self._discard(provider)
            self._failure_code = "LLM_MODEL_LOAD_FAILED"
            self.failure = "LLM model failed to load"
            self._set_state(LlmRuntimeState.FAILED)
            raise LlmRuntimeError(self._failure_code, self.failure) from None
        finally:
            self.metrics.observe_llm_load(time.perf_counter() - started_at, load_result)

    @staticmethod
    def _discard(provider: LlmProvider | None) -> None:
        # A provider whose load or warmup failed is never published; free what it holds.
        if provider is not None:
            provider.close()

    async def aclose(self) -> None:
        """Stop admission, wait for the real load/generation/tokenizer work, then
        release the model. Safe to call more than once."""
        await self._tasks.aclose()
        provider, self.provider = self.provider, None
        self._identity = None
        if provider is not None:
            provider.close()
        self._publish_runtime_state()

    async def ensure_available(self, *, deadline: float | None = None) -> None:
        """`deadline` is an event-loop time; it bounds only this caller's wait."""
        if not self.settings.enabled:
            raise LlmRuntimeError("LLM_DISABLED", "Local LLM is disabled")
        if self.state is LlmRuntimeState.FAILED:
            raise LlmRuntimeError(
                self._failure_code, self.failure or "LLM initialization failed"
            )
        if self.state is LlmRuntimeState.LOADING or (
            self.state is LlmRuntimeState.UNINITIALIZED and self.settings.eager_load
        ):
            raise LlmRuntimeError("LLM_RUNTIME_LOADING", "LLM runtime is loading")
        if self.state is LlmRuntimeState.UNINITIALIZED:
            await self.initialize(deadline=deadline)

    # ---- request validation (deterministic, before any model work) ----------

    @staticmethod
    def validate_messages(messages: list[InferenceMessage]) -> None:
        if not messages or messages[-1].role == "assistant":
            raise LlmRuntimeError(
                "LLM_REQUEST_INVALID",
                "The last message must not be an assistant message; use assistantPrefix to continue the reply",
            )

    def validate_generation_request(self, request: LocalGenerationRequest) -> None:
        self.validate_messages(request.messages)
        if request.max_new_tokens > self.settings.max_output_tokens:
            raise LlmRuntimeError(
                "LLM_REQUEST_LIMIT_EXCEEDED",
                f"maxNewTokens exceeds the service limit of {self.settings.max_output_tokens}",
            )
        if request.timeout_ms / 1000 > self.settings.max_request_timeout_seconds:
            raise LlmRuntimeError(
                "LLM_REQUEST_LIMIT_EXCEEDED",
                f"timeoutMs exceeds the service limit of {int(self.settings.max_request_timeout_seconds * 1000)}",
            )
        if request.json_schema is not None:
            try:
                validate_decoding_schema(request.json_schema)
            except UnsupportedJsonSchema as error:
                raise LlmRuntimeError("LLM_SCHEMA_INVALID", str(error)) from None

    # ---- token counting ------------------------------------------------------

    async def count_tokens(
        self, messages: list[InferenceMessage], assistant_prefix: str | None
    ) -> tuple[int, LocalModelIdentity]:
        """Counts the exact prompt `generate` would render. Holds no generation slot."""
        self.validate_messages(messages)
        deadline = (
            asyncio.get_running_loop().time()
            + self.settings.max_request_timeout_seconds
        )
        await self.ensure_available(deadline=deadline)
        provider, identity = self._ready_provider()
        task = self._tasks.start(
            self._count_owned(provider, messages, assistant_prefix)
        )
        try:
            tokens = await self._tasks.wait(task, deadline=deadline)
        except TimeoutError:
            raise LlmRuntimeError("LLM_TIMEOUT", "LLM tokenizer timed out") from None
        return tokens, identity.model_copy(deep=True)

    @staticmethod
    async def _count_owned(
        provider: LlmProvider,
        messages: list[InferenceMessage],
        assistant_prefix: str | None,
    ) -> int:
        try:
            return await asyncio.to_thread(
                lambda: provider.count_tokens(
                    provider.render_prompt(messages, assistant_prefix)
                )
            )
        except Exception:  # noqa: BLE001  model backends can raise anything; mapped to a typed error
            raise LlmRuntimeError(
                "LLM_CONFIG_INVALID", "LLM tokenizer is unavailable"
            ) from None

    def _ready_provider(self) -> tuple[LlmProvider, LocalModelIdentity]:
        if self.provider is None or self._identity is None or not self.is_ready():
            raise LlmRuntimeError("LLM_RUNTIME_LOADING", "LLM runtime is loading")
        return self.provider, self._identity

    # ---- generation ----------------------------------------------------------

    async def generate(
        self,
        request: LocalGenerationRequest,
        *,
        cancel_event: threading.Event | None = None,
    ) -> LlmGeneration:
        """`cancel_event` lets the HTTP layer stop the owned thread on disconnect."""
        self.validate_generation_request(request)
        cancel_event = cancel_event if cancel_event is not None else threading.Event()
        deadline = asyncio.get_running_loop().time() + request.timeout_ms / 1000
        await self.ensure_available(deadline=deadline)
        # One active generation and one FIFO waiter accommodate concurrent workers
        # without an unbounded in-process queue.
        if self._generation_waiters:
            raise LlmRuntimeError("LLM_BUSY", "LLM inference queue is full")
        self._generation_waiters += 1
        try:
            async with asyncio.timeout_at(deadline):
                await self._generation_lock.acquire()
        except TimeoutError:
            raise LlmRuntimeError(
                "LLM_BUSY", "LLM inference queue wait timed out"
            ) from None
        finally:
            self._generation_waiters -= 1
        try:
            remaining = deadline - asyncio.get_running_loop().time()
            if remaining <= 0:
                raise LlmRuntimeError("LLM_TIMEOUT", "LLM inference timed out")
            task = self._tasks.start(
                self._generate_owned(request, deadline, cancel_event),
                cancel_event=cancel_event,
            )
        except BaseException:
            self._generation_lock.release()
            raise
        # A waiter that is cancelled or times out sets cancel_event; the slot is
        # still released only by the owned task after the thread exits.
        try:
            return await self._tasks.wait(task, deadline=deadline)
        except TimeoutError:
            raise LlmRuntimeError("LLM_TIMEOUT", "LLM inference timed out") from None

    async def _generate_owned(
        self,
        request: LocalGenerationRequest,
        deadline: float,
        cancel_event: threading.Event,
    ) -> LlmGeneration:
        try:
            provider, _ = self._ready_provider()
            remaining = deadline - asyncio.get_running_loop().time()
            if remaining <= 0 or cancel_event.is_set():
                raise LlmRuntimeError("LLM_TIMEOUT", "LLM inference timed out")
            with self.metrics.measure_model("llm_generate"):
                return await asyncio.to_thread(
                    self._generate_blocking,
                    provider,
                    request,
                    time.monotonic() + remaining,
                    cancel_event,
                )
        finally:
            # Only this owned task releases the slot, after the blocking thread ends.
            self._generation_lock.release()

    @staticmethod
    def _generate_blocking(
        provider: LlmProvider,
        request: LocalGenerationRequest,
        deadline_monotonic: float,
        cancel_event: threading.Event,
    ) -> LlmGeneration:
        try:
            # The same render path as /token-count.
            prompt = provider.render_prompt(request.messages, request.assistant_prefix)
            identity = provider.describe_identity()
            if (
                provider.count_tokens(prompt) + request.max_new_tokens
                > identity.max_context_length
            ):
                raise LlmRuntimeError(
                    "LLM_CONTEXT_TOO_LARGE",
                    "Prompt and output budget exceed the model context",
                )
            result = provider.generate(
                prompt,
                max_new_tokens=request.max_new_tokens,
                temperature=request.temperature,
                json_schema=request.json_schema,
                deadline_monotonic=deadline_monotonic,
                cancel_event=cancel_event,
            )
        except LlmRuntimeError:
            raise
        except Exception:  # noqa: BLE001  model backends can raise anything; mapped to a typed error
            # Never interpolate provider exceptions: they may contain input text.
            raise LlmRuntimeError(
                "LLM_GENERATION_FAILED", "LLM generation failed"
            ) from None
        if result.finish_reason == "timeout":
            raise LlmRuntimeError("LLM_TIMEOUT", "LLM inference timed out")
        # Identity after generation: a CPU fallback or reload is reported as it is.
        return LlmGeneration(result=result, identity=provider.describe_identity())

    def _create_provider(self, profile: ResolvedLlmProfile) -> LlmProvider:
        if profile.provider == "fake":
            return FakeLlmProvider(profile)
        if profile.provider == "huggingface":
            return HuggingFaceLlmProvider(profile)
        raise LlmProfileError("Unsupported LLM provider")

    def _set_state(self, state: LlmRuntimeState) -> None:
        self.state = state
        self._publish_runtime_state()

    def _publish_runtime_state(self) -> None:
        ready = self.state is LlmRuntimeState.READY
        self.metrics.set_llm_runtime_state(
            ready=ready, model_loaded=ready and self.provider is not None
        )
