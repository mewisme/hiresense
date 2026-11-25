"""Cooperative stop shared by every blocking model call (LLM, constrained decoder, OCR)."""

import threading
import time
from functools import lru_cache


class GenerationInterrupted(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class GenerationStop:
    """Thread-safe cooperative stop shared by the criterion and constrained decoder."""

    def __init__(
        self, cancel_event: threading.Event, deadline_monotonic: float
    ) -> None:
        self._cancel_event = cancel_event
        self._deadline_monotonic = deadline_monotonic
        self.reason: str | None = None

    def check(self) -> str | None:
        if self.reason is None:
            if self._cancel_event.is_set():
                self.reason = "cancelled"
            elif time.monotonic() >= self._deadline_monotonic:
                self.reason = "timeout"
        return self.reason

    def raise_if_stopped(self) -> None:
        reason = self.check()
        if reason is not None:
            raise GenerationInterrupted(reason)


@lru_cache(maxsize=1)
def stopping_criteria_class() -> type:
    # Imported lazily so the service does not load Transformers until needed.
    import torch
    from transformers import StoppingCriteria

    class DeadlineStoppingCriteria(StoppingCriteria):
        def __init__(self, stop: GenerationStop) -> None:
            self.stop = stop

        def __call__(self, input_ids, scores, **kwargs):
            return torch.full(
                (input_ids.shape[0],),
                self.stop.check() is not None,
                dtype=torch.bool,
                device=input_ids.device,
            )

        def __deepcopy__(self, memo):
            # Transformers deep-copies criteria lists; the stop must stay shared.
            return self

    return DeadlineStoppingCriteria
