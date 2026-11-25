from collections.abc import Callable
from threading import Lock

_model_load_lock = Lock()


def load_model(load: Callable[[], None]) -> None:
    # Transformers temporarily patches process-wide initialization and weight tying.
    # Per-runtime async locks cannot protect concurrent loads of different models.
    with _model_load_lock:
        load()
