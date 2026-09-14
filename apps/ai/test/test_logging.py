import json
import logging
import unittest
from unittest.mock import patch

from app.core.logging import JsonLogFormatter, configure_logging, redact_log_data


class LoggingTests(unittest.TestCase):
    def test_redacts_nested_secrets_and_ai_content(self) -> None:
        redacted = redact_log_data(
            {
                "requestId": "req-1",
                "password": "secret",
                "nested": {"authorization": "Bearer secret", "raw_text": "private CV"},
            }
        )
        self.assertEqual(redacted["requestId"], "req-1")
        self.assertEqual(redacted["password"], "[REDACTED]")
        self.assertEqual(redacted["nested"]["authorization"], "[REDACTED]")
        self.assertEqual(redacted["nested"]["raw_text"], "[REDACTED]")

    def test_formatter_emits_structured_json(self) -> None:
        record = logging.LogRecord(
            "hiresense.ai", logging.INFO, __file__, 1, "http_request", (), None
        )
        record.event_data = {"requestId": "req-1", "statusCode": 200}
        payload = json.loads(JsonLogFormatter().format(record))
        self.assertEqual(payload["service"], "hiresense-ai")
        self.assertEqual(payload["message"], "http_request")
        self.assertEqual(payload["requestId"], "req-1")
        self.assertEqual(payload["statusCode"], 200)

    def test_development_keeps_framework_logging_configuration(self) -> None:
        root = logging.getLogger()
        original_handlers = root.handlers[:]
        original_level = root.level
        sentinel = logging.NullHandler()
        root.handlers = [sentinel]
        root.setLevel(logging.WARNING)
        try:
            with patch.dict("os.environ", {"NODE_ENV": "development"}, clear=False):
                configure_logging()
            self.assertEqual(root.handlers, [sentinel])
            self.assertEqual(root.level, logging.WARNING)
        finally:
            root.handlers = original_handlers
            root.setLevel(original_level)

    def test_production_enables_structured_json_logging(self) -> None:
        root = logging.getLogger()
        original_handlers = root.handlers[:]
        original_level = root.level
        uvicorn_states = {
            name: (
                logging.getLogger(name).handlers[:],
                logging.getLogger(name).propagate,
                logging.getLogger(name).disabled,
            )
            for name in ("uvicorn", "uvicorn.error", "uvicorn.access")
        }
        try:
            with patch.dict(
                "os.environ",
                {"NODE_ENV": "production", "LOG_LEVEL": "INFO"},
                clear=False,
            ):
                configure_logging()
            self.assertEqual(len(root.handlers), 1)
            self.assertIsInstance(root.handlers[0].formatter, JsonLogFormatter)
            self.assertEqual(root.level, logging.INFO)
        finally:
            root.handlers = original_handlers
            root.setLevel(original_level)
            for name, (handlers, propagate, disabled) in uvicorn_states.items():
                logger = logging.getLogger(name)
                logger.handlers = handlers
                logger.propagate = propagate
                logger.disabled = disabled


if __name__ == "__main__":
    unittest.main()
