//! Prometheus metrics with the exact names of the Python service so existing
//! dashboards keep working.

use std::time::Instant;

use prometheus::{Encoder, Gauge, Histogram, HistogramOpts, HistogramVec, IntCounterVec, Opts, Registry, TextEncoder};

pub const CONTENT_TYPE: &str = "text/plain; version=0.0.4; charset=utf-8";

const LATENCY_BUCKETS_SECONDS: [f64; 14] =
    [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0];

pub struct AiMetrics {
    registry: Registry,
    parser_duration: HistogramVec,
    parse_runs: IntCounterVec,
    match_runs: IntCounterVec,
    model_duration: HistogramVec,
    model_load_duration: HistogramVec,
    embedding_runtime_ready: Gauge,
    embedding_model_loaded: Gauge,
    llm_load_duration: HistogramVec,
    llm_runtime_ready: Gauge,
    llm_model_loaded: Gauge,
}

fn histogram_vec(registry: &Registry, name: &str, help: &str, label: &str) -> HistogramVec {
    let opts = HistogramOpts::new(name, help).buckets(LATENCY_BUCKETS_SECONDS.to_vec());
    let metric = HistogramVec::new(opts, &[label]).expect("static histogram definition");
    registry.register(Box::new(metric.clone())).expect("unique metric name");
    metric
}

fn counter_vec(registry: &Registry, name: &str, help: &str) -> IntCounterVec {
    let metric = IntCounterVec::new(Opts::new(name, help), &["operation", "result"]).expect("static counter");
    registry.register(Box::new(metric.clone())).expect("unique metric name");
    metric
}

fn gauge(registry: &Registry, name: &str, help: &str) -> Gauge {
    let metric = Gauge::new(name, help).expect("static gauge");
    registry.register(Box::new(metric.clone())).expect("unique metric name");
    metric
}

impl Default for AiMetrics {
    fn default() -> Self {
        Self::new()
    }
}

impl AiMetrics {
    pub fn new() -> Self {
        let registry = Registry::new();
        Self {
            parser_duration: histogram_vec(
                &registry,
                "hiresense_ai_parser_duration_seconds",
                "AI parser operation latency in seconds.",
                "operation",
            ),
            parse_runs: counter_vec(
                &registry,
                "hiresense_ai_parse_runs_total",
                "Completed AI parser operations by result.",
            ),
            match_runs: counter_vec(
                &registry,
                "hiresense_ai_match_runs_total",
                "Completed AI matching operations by result.",
            ),
            model_duration: histogram_vec(
                &registry,
                "hiresense_ai_model_duration_seconds",
                "AI model inference latency in seconds.",
                "operation",
            ),
            model_load_duration: histogram_vec(
                &registry,
                "hiresense_ai_embedding_model_load_duration_seconds",
                "Embedding model cold-load latency in seconds.",
                "result",
            ),
            embedding_runtime_ready: gauge(
                &registry,
                "hiresense_ai_embedding_runtime_ready",
                "Whether the embedding runtime can currently serve requests.",
            ),
            embedding_model_loaded: gauge(
                &registry,
                "hiresense_ai_embedding_model_loaded",
                "Whether the embedding model is currently loaded and warm.",
            ),
            llm_load_duration: histogram_vec(
                &registry,
                "hiresense_ai_llm_load_duration_seconds",
                "LLM cold-load latency in seconds.",
                "result",
            ),
            llm_runtime_ready: gauge(
                &registry,
                "hiresense_ai_llm_runtime_ready",
                "Whether the LLM runtime can currently serve requests.",
            ),
            llm_model_loaded: gauge(
                &registry,
                "hiresense_ai_llm_model_loaded",
                "Whether the LLM model is currently loaded and warm.",
            ),
            registry,
        }
    }

    /// Times `work`, counting a success or failure run of the parser operation.
    pub async fn measure_parser<T, E>(
        &self,
        operation: &str,
        work: impl Future<Output = Result<T, E>>,
    ) -> Result<T, E> {
        let started = Instant::now();
        let result = work.await;
        self.parser_duration.with_label_values(&[operation]).observe(started.elapsed().as_secs_f64());
        let label = if result.is_ok() { "success" } else { "failure" };
        self.parse_runs.with_label_values(&[operation, label]).inc();
        result
    }

    pub fn model_timer(&self, operation: &str) -> Histogram {
        self.model_duration.with_label_values(&[operation])
    }

    pub fn observe_model(&self, operation: &str, started: Instant) {
        self.model_timer(operation).observe(started.elapsed().as_secs_f64());
    }

    pub fn record_match(&self, operation: &str, ok: bool) {
        let label = if ok { "success" } else { "failure" };
        self.match_runs.with_label_values(&[operation, label]).inc();
    }

    pub fn observe_embedding_load(&self, seconds: f64, result: &str) {
        self.model_load_duration.with_label_values(&[result]).observe(seconds);
    }

    pub fn set_embedding_runtime_state(&self, ready: bool, model_loaded: bool) {
        self.embedding_runtime_ready.set(f64::from(u8::from(ready)));
        self.embedding_model_loaded.set(f64::from(u8::from(model_loaded)));
    }

    pub fn observe_llm_load(&self, seconds: f64, result: &str) {
        self.llm_load_duration.with_label_values(&[result]).observe(seconds);
    }

    pub fn set_llm_runtime_state(&self, ready: bool, model_loaded: bool) {
        self.llm_runtime_ready.set(f64::from(u8::from(ready)));
        self.llm_model_loaded.set(f64::from(u8::from(model_loaded)));
    }

    pub fn render(&self) -> Vec<u8> {
        let mut buffer = Vec::new();
        TextEncoder::new().encode(&self.registry.gather(), &mut buffer).expect("text encoding cannot fail");
        buffer
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn parser_measurement_counts_success_and_failure() {
        let metrics = AiMetrics::new();
        let _ = metrics.measure_parser::<(), ()>("pdf_native_text", async { Ok(()) }).await;
        let _ = metrics.measure_parser::<(), ()>("pdf_native_text", async { Err(()) }).await;
        let text = String::from_utf8(metrics.render()).unwrap();
        assert!(text.contains("hiresense_ai_parse_runs_total{operation=\"pdf_native_text\",result=\"success\"} 1"));
        assert!(text.contains("hiresense_ai_parse_runs_total{operation=\"pdf_native_text\",result=\"failure\"} 1"));
        assert!(text.contains("hiresense_ai_parser_duration_seconds_count{operation=\"pdf_native_text\"} 2"));
    }

    #[test]
    fn runtime_gauges_are_exported() {
        let metrics = AiMetrics::new();
        metrics.set_llm_runtime_state(true, true);
        let text = String::from_utf8(metrics.render()).unwrap();
        assert!(text.contains("hiresense_ai_llm_runtime_ready 1"));
        assert!(text.contains("hiresense_ai_embedding_runtime_ready 0"));
    }
}
