import json
import logging
import os
import sys
from datetime import UTC, datetime
from typing import Any

_REDACTED = "[REDACTED]"
_SENSITIVE_KEYS = {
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
}


def redact_log_data(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(key): _REDACTED
            if str(key).lower() in _SENSITIVE_KEYS
            else redact_log_data(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact_log_data(item) for item in value]
    if isinstance(value, tuple):
        return [redact_log_data(item) for item in value]
    return value


class JsonLogFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname.lower(),
            "service": "hiresense-ai",
            "logger": record.name,
            "message": record.getMessage(),
        }
        event_data = getattr(record, "event_data", None)
        if isinstance(event_data, dict):
            payload.update(redact_log_data(event_data))
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def configure_logging() -> None:
    if os.getenv("NODE_ENV", "development").lower() != "production":
        return
    level_name = os.getenv("LOG_LEVEL", "INFO").upper()
    level = getattr(logging, level_name, logging.INFO)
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
