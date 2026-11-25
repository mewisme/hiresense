from collections.abc import Iterator
from contextlib import contextmanager

from prometheus_client import (
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
    Counter,
    Gauge,
    Histogram,
    generate_latest,
)

_LATENCY_BUCKETS_SECONDS = (
    0.001,
    0.0025,
    0.005,
    0.01,
    0.025,
    0.05,
    0.1,
    0.25,
    0.5,
    1,
    2.5,
    5,
    10,
    30,
)


class AiMetrics:
    def __init__(self) -> None:
        self.registry = CollectorRegistry()
        self.parser_duration = Histogram(
            "hiresense_ai_parser_duration_seconds",
            "AI parser operation latency in seconds.",
            ("operation",),
            buckets=_LATENCY_BUCKETS_SECONDS,
            registry=self.registry,
        )
        self.parse_runs = Counter(
            "hiresense_ai_parse_runs_total",
            "Completed AI parser operations by result.",
            ("operation", "result"),
            registry=self.registry,
        )
        self.match_runs = Counter(
            "hiresense_ai_match_runs_total",
            "Completed AI matching operations by result.",
            ("operation", "result"),
            registry=self.registry,
        )
        self.model_duration = Histogram(
            "hiresense_ai_model_duration_seconds",
            "AI model inference latency in seconds.",
            ("operation",),
            buckets=_LATENCY_BUCKETS_SECONDS,
            registry=self.registry,
        )
        self.model_load_duration = Histogram(
            "hiresense_ai_embedding_model_load_duration_seconds",
            "Embedding model cold-load latency in seconds.",
            ("result",),
            buckets=_LATENCY_BUCKETS_SECONDS,
            registry=self.registry,
        )
        self.embedding_runtime_ready = Gauge(
            "hiresense_ai_embedding_runtime_ready",
            "Whether the embedding runtime can currently serve requests.",
            registry=self.registry,
        )
        self.embedding_model_loaded = Gauge(
            "hiresense_ai_embedding_model_loaded",
            "Whether the embedding model is currently loaded and warm.",
            registry=self.registry,
        )
        self.llm_load_duration = Histogram(
            "hiresense_ai_llm_load_duration_seconds",
            "LLM cold-load latency in seconds.",
            ("result",),
            buckets=_LATENCY_BUCKETS_SECONDS,
            registry=self.registry,
        )
        self.llm_runtime_ready = Gauge(
            "hiresense_ai_llm_runtime_ready",
            "Whether the LLM runtime can currently serve requests.",
            registry=self.registry,
        )
        self.llm_model_loaded = Gauge(
            "hiresense_ai_llm_model_loaded",
            "Whether the LLM model is currently loaded and warm.",
            registry=self.registry,
        )

    @contextmanager
    def measure_parser(self, operation: str) -> Iterator[None]:
        try:
            with self.parser_duration.labels(operation=operation).time():
                yield
        except Exception:
            self.parse_runs.labels(operation=operation, result="failure").inc()
            raise
        else:
            self.parse_runs.labels(operation=operation, result="success").inc()

    @contextmanager
    def measure_model(self, operation: str) -> Iterator[None]:
        with self.model_duration.labels(operation=operation).time():
            yield

    @contextmanager
    def measure_match(self, operation: str) -> Iterator[None]:
        try:
            yield
        except Exception:
            self.match_runs.labels(operation=operation, result="failure").inc()
            raise
        else:
            self.match_runs.labels(operation=operation, result="success").inc()

    def observe_model_load(self, duration_seconds: float, result: str) -> None:
        self.model_load_duration.labels(result=result).observe(duration_seconds)

    def set_embedding_runtime_state(self, *, ready: bool, model_loaded: bool) -> None:
        self.embedding_runtime_ready.set(1 if ready else 0)
        self.embedding_model_loaded.set(1 if model_loaded else 0)

    def observe_llm_load(self, duration_seconds: float, result: str) -> None:
        self.llm_load_duration.labels(result=result).observe(duration_seconds)

    def set_llm_runtime_state(self, *, ready: bool, model_loaded: bool) -> None:
        self.llm_runtime_ready.set(1 if ready else 0)
        self.llm_model_loaded.set(1 if model_loaded else 0)

    def render(self) -> bytes:
        return generate_latest(self.registry)


metrics_content_type = CONTENT_TYPE_LATEST
