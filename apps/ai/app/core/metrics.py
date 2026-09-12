from collections.abc import Iterator
from contextlib import contextmanager

from prometheus_client import (
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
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
        self.model_duration = Histogram(
            "hiresense_ai_model_duration_seconds",
            "AI model inference latency in seconds.",
            ("operation",),
            buckets=_LATENCY_BUCKETS_SECONDS,
            registry=self.registry,
        )

    @contextmanager
    def measure_parser(self, operation: str) -> Iterator[None]:
        with self.parser_duration.labels(operation=operation).time():
            yield

    @contextmanager
    def measure_model(self, operation: str) -> Iterator[None]:
        with self.model_duration.labels(operation=operation).time():
            yield

    def render(self) -> bytes:
        return generate_latest(self.registry)


ai_metrics = AiMetrics()
metrics_content_type = CONTENT_TYPE_LATEST
