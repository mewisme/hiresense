import json
import logging
import os
import sys
from datetime import UTC, datetime
from types import TracebackType
from typing import Any

_REDACTED = "[REDACTED]"


def _normalize_key(key: Any) -> str:
    return str(key).lower().replace("_", "").replace("-", "")


_SENSITIVE_KEYS = frozenset(
    _normalize_key(key)
    for key in (
        "access_token",
        "authorization",
        "cookie",
        "email",
        "password",
        "password_hash",
        "raw_output",
        "raw_text",
        "refresh_token",
        "refresh_token_hash",
        "resume_text",
        "set-cookie",
        "token",
        "token_hash",
    )
)


def redact_log_data(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(key): _REDACTED
            if _normalize_key(key) in _SENSITIVE_KEYS
            else redact_log_data(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact_log_data(item) for item in value]
    if isinstance(value, tuple):
        return [redact_log_data(item) for item in value]
    return value


_MAX_EXCEPTION_CHAIN = 8


def _frame_metadata(traceback: TracebackType | None) -> list[dict[str, Any]]:
    # Frame metadata only: no source lines, locals, or exception values.
    frames: list[dict[str, Any]] = []
    while traceback is not None:
        code = traceback.tb_frame.f_code
        frames.append(
            {
                "filename": code.co_filename,
                "function": code.co_name,
                "line": traceback.tb_lineno,
            }
        )
        traceback = traceback.tb_next
    return frames


def serialize_exception(error: BaseException) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "errorType": type(error).__name__,
        "frames": _frame_metadata(error.__traceback__),
    }
    chain: list[dict[str, Any]] = []
    seen = {id(error)}
    current = error
    while len(chain) < _MAX_EXCEPTION_CHAIN:
        linked = current.__cause__
        if linked is None and not current.__suppress_context__:
            linked = current.__context__
        if linked is None or id(linked) in seen:
            break
        seen.add(id(linked))
        chain.append(
            {
                "errorType": type(linked).__name__,
                "frames": _frame_metadata(linked.__traceback__),
            }
        )
        current = linked
    if chain:
        payload["chain"] = chain
    return payload


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname.lower(),
            "service": "hiresense-ai",
            "logger": record.name,
            "message": record.getMessage(),
        }
        exc_info = record.exc_info
        if exc_info and exc_info[1] is not None:
            payload.update(serialize_exception(exc_info[1]))
        event_data = getattr(record, "event_data", None)
        if isinstance(event_data, dict):
            payload.update(redact_log_data(event_data))
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def configure_logging() -> None:
    if os.getenv("NODE_ENV", "development").strip().lower() != "production":
        return
    level_name = os.getenv("AI_LOG_LEVEL", "INFO").upper()
    level = logging.getLevelNamesMapping().get(level_name, logging.INFO)
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonLogFormatter())
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level)
    for name in ("uvicorn", "uvicorn.error"):
        logger = logging.getLogger(name)
        logger.handlers = []
        logger.propagate = True
    access_logger = logging.getLogger("uvicorn.access")
    access_logger.handlers = []
    access_logger.propagate = False
    access_logger.disabled = True


def log_event(logger: logging.Logger, level: int, message: str, **fields: Any) -> None:
    logger.log(level, message, extra={"event_data": fields})
