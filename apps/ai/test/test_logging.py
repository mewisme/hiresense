import json
import logging
import unittest

from app.core.logging import JsonLogFormatter, redact_log_data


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


if __name__ == "__main__":
    unittest.main()
