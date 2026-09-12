import unittest

from app.core.metrics import AiMetrics


class MetricsTests(unittest.TestCase):
    def test_exports_parser_and_model_latency_by_fixed_operation(self) -> None:
        metrics = AiMetrics()
        with metrics.measure_parser("resume_intelligence"):
            pass
        with metrics.measure_model("embedding_encode"):
            pass

        output = metrics.render().decode("utf-8")
        self.assertIn("hiresense_ai_parser_duration_seconds_bucket", output)
        self.assertIn('operation="resume_intelligence"', output)
        self.assertIn("hiresense_ai_model_duration_seconds_bucket", output)
        self.assertIn('operation="embedding_encode"', output)
        self.assertNotIn("resume-id", output)


if __name__ == "__main__":
    unittest.main()
