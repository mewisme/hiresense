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

    def test_exports_cold_load_and_warm_runtime_state(self) -> None:
        metrics = AiMetrics()
        metrics.set_embedding_runtime_state(ready=True, model_loaded=False)
        metrics.observe_model_load(0.25, "success")
        metrics.set_embedding_runtime_state(ready=True, model_loaded=True)

        output = metrics.render().decode("utf-8")
        self.assertIn("hiresense_ai_embedding_runtime_ready 1.0", output)
        self.assertIn("hiresense_ai_embedding_model_loaded 1.0", output)
        self.assertIn(
            'hiresense_ai_embedding_model_load_duration_seconds_count{result="success"} 1.0',
            output,
        )


if __name__ == "__main__":
    unittest.main()
