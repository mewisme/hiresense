import json
import logging
import sys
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

    def test_camel_and_snake_case_secrets_redact_equally(self) -> None:
        redacted = redact_log_data(
            {
                "requestId": "req-1",
                "accessToken": "a",
                "access_token": "b",
                "nested": [
                    {
                        "rawText": "c",
                        "raw_text": "d",
                        "refresh-token": "e",
                        "Set-Cookie": "f",
                        "refreshTokenHash": "g",
                        "resume_text": "h",
                        "resumeText": "i",
                        "safeField": "kept",
                    }
                ],
            }
        )
        self.assertEqual(redacted["requestId"], "req-1")
        self.assertEqual(redacted["accessToken"], "[REDACTED]")
        self.assertEqual(redacted["access_token"], "[REDACTED]")
        item = redacted["nested"][0]
        for key in (
            "rawText",
            "raw_text",
            "refresh-token",
            "Set-Cookie",
            "refreshTokenHash",
            "resume_text",
            "resumeText",
        ):
            self.assertEqual(item[key], "[REDACTED]", key)
        self.assertEqual(item["safeField"], "kept")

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
            for environment, expected_level in (
                ({"AI_LOG_LEVEL": "WARNING", "LOG_LEVEL": "ERROR"}, logging.WARNING),
                ({"LOG_LEVEL": "ERROR"}, logging.INFO),
            ):
                with self.subTest(environment=environment):
                    with patch.dict(
                        "os.environ",
                        {"NODE_ENV": "production", **environment},
                        clear=True,
                    ):
                        configure_logging()
                    self.assertEqual(len(root.handlers), 1)
                    self.assertIsInstance(root.handlers[0].formatter, JsonLogFormatter)
                    self.assertEqual(root.level, expected_level)
        finally:
            root.handlers = original_handlers
            root.setLevel(original_level)
            for name, (handlers, propagate, disabled) in uvicorn_states.items():
                logger = logging.getLogger(name)
                logger.handlers = handlers
                logger.propagate = propagate
                logger.disabled = disabled

    def test_production_environment_name_is_normalized(self) -> None:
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
            with patch.dict("os.environ", {"NODE_ENV": " Production "}, clear=True):
                configure_logging()
            self.assertEqual(len(root.handlers), 1)
            self.assertIsInstance(root.handlers[0].formatter, JsonLogFormatter)
        finally:
            root.handlers = original_handlers
            root.setLevel(original_level)
            for name, (handlers, propagate, disabled) in uvicorn_states.items():
                logger = logging.getLogger(name)
                logger.handlers = handlers
                logger.propagate = propagate
                logger.disabled = disabled

    def test_exception_value_never_reaches_formatted_output(self) -> None:
        private = "PRIVATE CV SENTINEL 0123"

        def parse_private_resume() -> None:
            raise ValueError(private)

        def extract_private_resume() -> None:
            try:
                parse_private_resume()
            except ValueError as inner:
                raise RuntimeError(f"wrapped {private}") from inner

        try:
            extract_private_resume()
        except RuntimeError:
            exc_info = sys.exc_info()
        record = logging.LogRecord(
            "hiresense.ai",
            logging.ERROR,
            __file__,
            1,
            "extraction_failed",
            (),
            exc_info,
        )
        record.event_data = {"requestId": "req-1"}
        output = JsonLogFormatter().format(record)

        self.assertNotIn(private, output)
        payload = json.loads(output)
        self.assertEqual(payload["errorType"], "RuntimeError")
        self.assertEqual(payload["requestId"], "req-1")
        frames = payload["frames"]
        self.assertIn("extract_private_resume", {frame["function"] for frame in frames})
        for frame in frames:
            self.assertEqual(set(frame), {"filename", "function", "line"})
            self.assertIsInstance(frame["line"], int)
        chained = payload["chain"]
        self.assertEqual([item["errorType"] for item in chained], ["ValueError"])
        self.assertIn(
            "parse_private_resume",
            {frame["function"] for frame in chained[0]["frames"]},
        )

    def test_safe_log_messages_keep_exception_class_without_value(self) -> None:
        logger = logging.getLogger("hiresense.ai.test")
        try:
            raise ValueError("PRIVATE CV SENTINEL 4567")
        except ValueError as error:
            with self.assertLogs(logger, logging.WARNING) as captured:
                logger.warning("OCR step failed: %s", type(error).__name__)
        output = JsonLogFormatter().format(captured.records[0])
        self.assertIn("ValueError", output)
        self.assertNotIn("PRIVATE", output)


if __name__ == "__main__":
    unittest.main()
