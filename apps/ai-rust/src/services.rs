//! The service container: everything with a lifetime in one application instance. Two
//! containers share nothing, so two applications in one process cannot see or unload
//! each other's models.

use std::sync::Arc;

use tokio_util::task::TaskTracker;

use crate::{
    config::AiSettings, embeddings::runtime::EmbeddingRuntime, llm::runtime::LlmRuntime, metrics::AiMetrics,
    ocr::runtime::OcrRuntime, pdf::service::PdfToolService,
};

pub struct AiServices {
    pub settings: AiSettings,
    pub metrics: Arc<AiMetrics>,
    pub embeddings: EmbeddingRuntime,
    pub llm: LlmRuntime,
    pub ocr: OcrRuntime,
    pub pdf: PdfToolService,
    startup: TaskTracker,
}

impl AiServices {
    /// Constructs state only: no model is loaded and no process is started.
    pub fn build(settings: AiSettings) -> Arc<Self> {
        let metrics = Arc::new(AiMetrics::new());
        let pdf = PdfToolService::new(&settings.ocr, metrics.clone());
        Arc::new(Self {
            embeddings: EmbeddingRuntime::new(settings.embedding.clone(), metrics.clone()),
            llm: LlmRuntime::new(settings.llm.clone(), metrics.clone()),
            ocr: OcrRuntime::new(settings.ocr.clone(), pdf.clone()),
            pdf,
            metrics,
            settings,
            startup: TaskTracker::new(),
        })
    }

    /// Schedules eager loads without awaiting them, so startup returns at once and
    /// readiness reports the loading state.
    pub fn start(self: &Arc<Self>) {
        let settings = &self.settings;
        if settings.embedding.enabled && settings.embedding.eager_load {
            let runtime = self.embeddings.clone();
            // A failed load is reported by readiness.
            self.startup.spawn(async move {
                let _ = runtime.initialize(None).await;
            });
        }
        if settings.llm.enabled && settings.llm.eager_load {
            let runtime = self.llm.clone();
            self.startup.spawn(async move {
                let _ = runtime.initialize(None).await;
            });
        }
        if settings.ocr.enabled && settings.ocr.eager_load {
            let runtime = self.ocr.clone();
            self.startup.spawn(async move {
                let _ = runtime.initialize(None).await;
            });
        }
    }

    /// Stop admission everywhere, wait for the real work to end, release models. Valid
    /// after a partial start and safe to call more than once.
    pub async fn aclose(&self) {
        // OCR uses the PDF worker, so it drains before the worker is ended.
        tokio::join!(self.embeddings.aclose(), self.llm.aclose(), self.ocr.aclose());
        self.pdf.aclose().await;
        self.startup.close();
        self.startup.wait().await;
    }
}
