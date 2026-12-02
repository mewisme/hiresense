//! Embedding runtime: lazy or eager model load, bounded admission (one request owns
//! initialisation and encoding, two may wait, the rest get `EMBEDDING_BUSY`), a 25 s
//! budget per request, and validation of every vector before it leaves the process.

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};

use futures_util::{FutureExt, future::Shared};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    task::JoinHandle,
    time::{Instant, timeout_at},
};
use tokio_util::task::TaskTracker;

use super::{
    EmbeddingProvider, EmbeddingRuntimeError, EncodeFailure, EncodeParams,
    candle_provider::CandleEmbeddingProvider,
    fake::FakeEmbeddingProvider,
    profiles::{EmbeddingProfileError, ResolvedEmbeddingProfile, resolve_embedding_profile},
};
use crate::{config::EmbeddingSettings, logging, metrics::AiMetrics, schemas::EmbeddingTask, util::sha256_hex};

pub const MAX_WAITING: usize = 2;
pub const REQUEST_BUDGET: Duration = Duration::from_secs(25);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EmbeddingRuntimeState {
    Disabled,
    Uninitialized,
    Loading,
    Ready,
    Failed,
}

pub struct EmbeddingRuntimeResult {
    pub profile: ResolvedEmbeddingProfile,
    pub config_hash: String,
    pub input_hashes: Vec<String>,
    pub vectors: Vec<Vec<f32>>,
}

type InitFuture = Shared<futures_util::future::BoxFuture<'static, Result<(), EmbeddingRuntimeError>>>;

struct Inner {
    settings: EmbeddingSettings,
    metrics: Arc<AiMetrics>,
    state: Mutex<EmbeddingRuntimeState>,
    profile: Mutex<Option<ResolvedEmbeddingProfile>>,
    provider: Mutex<Option<Arc<dyn EmbeddingProvider>>>,
    failure: Mutex<Option<String>>,
    init: Mutex<Option<InitFuture>>,
    slot: Arc<Semaphore>,
    waiting: AtomicUsize,
    tasks: TaskTracker,
    closing: AtomicBool,
}

#[derive(Clone)]
pub struct EmbeddingRuntime {
    inner: Arc<Inner>,
}

/// Sets the flag when the waiter gives up (timeout or dropped request).
struct CancelOnDrop(Arc<AtomicBool>, bool);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        if self.1 {
            self.0.store(true, Ordering::SeqCst);
        }
    }
}

fn timeout_error() -> EmbeddingRuntimeError {
    EmbeddingRuntimeError::new("EMBEDDING_TIMEOUT", "Embedding request timed out")
}

fn closing_error() -> EmbeddingRuntimeError {
    EmbeddingRuntimeError::new("EMBEDDING_RUNTIME_UNAVAILABLE", "Embedding runtime is closing")
}

impl EmbeddingRuntime {
    pub fn new(settings: EmbeddingSettings, metrics: Arc<AiMetrics>) -> Self {
        let state =
            if settings.enabled { EmbeddingRuntimeState::Uninitialized } else { EmbeddingRuntimeState::Disabled };
        let runtime = Self {
            inner: Arc::new(Inner {
                settings,
                metrics,
                state: Mutex::new(state),
                profile: Mutex::new(None),
                provider: Mutex::new(None),
                failure: Mutex::new(None),
                init: Mutex::new(None),
                slot: Arc::new(Semaphore::new(1)),
                waiting: AtomicUsize::new(0),
                tasks: TaskTracker::new(),
                closing: AtomicBool::new(false),
            }),
        };
        runtime.publish_state();
        runtime
    }

    pub fn settings(&self) -> &EmbeddingSettings {
        &self.inner.settings
    }

    pub fn state(&self) -> EmbeddingRuntimeState {
        *self.inner.state.lock().expect("poisoned")
    }

    fn set_state(&self, state: EmbeddingRuntimeState) {
        *self.inner.state.lock().expect("poisoned") = state;
        self.publish_state();
    }

    fn publish_state(&self) {
        self.inner.metrics.set_embedding_runtime_state(self.is_ready(), self.state() == EmbeddingRuntimeState::Ready);
    }

    pub fn is_ready(&self) -> bool {
        if !self.inner.settings.enabled {
            return true;
        }
        match self.state() {
            EmbeddingRuntimeState::Ready => true,
            EmbeddingRuntimeState::Uninitialized => !self.inner.settings.eager_load,
            _ => false,
        }
    }

    pub fn readiness_error(&self) -> Option<(String, String)> {
        if self.is_ready() {
            return None;
        }
        if self.state() == EmbeddingRuntimeState::Failed {
            let failure = self.inner.failure.lock().expect("poisoned").clone();
            return Some((
                "EMBEDDING_RUNTIME_FAILED".into(),
                failure.unwrap_or_else(|| "Embedding runtime initialization failed".into()),
            ));
        }
        Some(("EMBEDDING_RUNTIME_LOADING".into(), "Embedding runtime is loading".into()))
    }

    /// `deadline` bounds this waiter only, never the shared load: a timeout is reported
    /// and the load keeps going for the next caller.
    pub async fn initialize(&self, deadline: Option<Instant>) -> Result<(), EmbeddingRuntimeError> {
        if !self.inner.settings.enabled {
            self.set_state(EmbeddingRuntimeState::Disabled);
            return Ok(());
        }
        if self.state() == EmbeddingRuntimeState::Ready {
            return Ok(());
        }
        let shared = {
            let mut slot = self.inner.init.lock().expect("poisoned");
            match slot.as_ref() {
                Some(existing) => existing.clone(),
                None => {
                    self.set_state(EmbeddingRuntimeState::Loading);
                    *self.inner.failure.lock().expect("poisoned") = None;
                    let this = self.clone();
                    let handle: JoinHandle<Result<(), EmbeddingRuntimeError>> =
                        self.inner.tasks.spawn(async move { this.initialize_owned().await });
                    let shared: InitFuture = async move {
                        handle.await.unwrap_or_else(|_| {
                            Err(EmbeddingRuntimeError::new(
                                "EMBEDDING_MODEL_LOAD_FAILED",
                                "Embedding model failed to load",
                            ))
                        })
                    }
                    .boxed()
                    .shared();
                    *slot = Some(shared.clone());
                    shared
                }
            }
        };
        // Waiting never cancels the owned load if this HTTP waiter goes away.
        match deadline {
            Some(deadline) => timeout_at(deadline, shared).await.map_err(|_| timeout_error())?,
            None => shared.await,
        }
    }

    async fn initialize_owned(&self) -> Result<(), EmbeddingRuntimeError> {
        let started = std::time::Instant::now();
        let outcome = self.load_provider().await;
        let result = match &outcome {
            Ok(_) => "success",
            Err(_) => "failure",
        };
        self.inner.metrics.observe_embedding_load(started.elapsed().as_secs_f64(), result);
        // A later initialize() may retry after an actual load failure.
        *self.inner.init.lock().expect("poisoned") = None;
        outcome
    }

    async fn load_provider(&self) -> Result<(), EmbeddingRuntimeError> {
        let profile = match resolve_embedding_profile(&self.inner.settings) {
            Ok(profile) => profile,
            Err(EmbeddingProfileError(message)) => {
                self.set_state(EmbeddingRuntimeState::Failed);
                *self.inner.failure.lock().expect("poisoned") = Some(message.clone());
                return Err(EmbeddingRuntimeError::new("EMBEDDING_CONFIG_INVALID", message));
            }
        };
        let for_load = profile.clone();
        let loaded =
            tokio::task::spawn_blocking(move || -> Result<Arc<dyn EmbeddingProvider>, EmbeddingRuntimeError> {
                match for_load.provider.as_str() {
                    "fake" => Ok(Arc::new(FakeEmbeddingProvider)),
                    "candle" => Ok(Arc::new(CandleEmbeddingProvider::load(&for_load)?)),
                    other => Err(EmbeddingRuntimeError::new(
                        "EMBEDDING_PROVIDER_UNSUPPORTED",
                        format!("Unsupported embedding provider: {other}"),
                    )),
                }
            })
            .await
            .unwrap_or_else(|_| {
                Err(EmbeddingRuntimeError::new("EMBEDDING_MODEL_LOAD_FAILED", "Embedding model failed to load"))
            });

        match loaded {
            Ok(provider) => {
                if self.inner.closing.load(Ordering::SeqCst) {
                    // Teardown began while loading: never publish READY for a dying runtime.
                    return Ok(());
                }
                let mut profile = profile;
                if let Some(identity) = provider.identity() {
                    profile.device = identity.device;
                    profile.dtype = identity.dtype;
                }
                *self.inner.profile.lock().expect("poisoned") = Some(profile);
                *self.inner.provider.lock().expect("poisoned") = Some(provider);
                self.set_state(EmbeddingRuntimeState::Ready);
                Ok(())
            }
            Err(error) => {
                self.set_state(EmbeddingRuntimeState::Failed);
                *self.inner.failure.lock().expect("poisoned") = Some(error.message.clone());
                if error.code == "EMBEDDING_MODEL_LOAD_FAILED" {
                    logging::warn("hiresense.ai.embeddings", "Embedding model load failed");
                }
                Err(error)
            }
        }
    }

    pub fn describe_profile(&self) -> Result<(ResolvedEmbeddingProfile, String), EmbeddingRuntimeError> {
        if !self.inner.settings.enabled {
            return Err(EmbeddingRuntimeError::new("EMBEDDINGS_DISABLED", "Embedding runtime is disabled"));
        }
        let profile = match self.inner.profile.lock().expect("poisoned").clone() {
            Some(profile) => profile,
            None => resolve_embedding_profile(&self.inner.settings)
                .map_err(|e| EmbeddingRuntimeError::new("EMBEDDING_CONFIG_INVALID", e.0))?,
        };
        let hash = profile.config_hash();
        Ok((profile, hash))
    }

    /// Admission comes before the model load. The whole request has 25 s
    /// (`EMBEDDING_TIMEOUT`). Cancelling a waiter that has not started removes it; an
    /// owner whose blocking work started keeps the slot until that work ended.
    pub async fn embed(
        &self,
        texts: Vec<String>,
        task: EmbeddingTask,
    ) -> Result<EmbeddingRuntimeResult, EmbeddingRuntimeError> {
        if !self.inner.settings.enabled {
            return Err(EmbeddingRuntimeError::new("EMBEDDINGS_DISABLED", "Embedding runtime is disabled"));
        }
        let deadline = Instant::now() + REQUEST_BUDGET;
        let permit = self.admit(deadline).await?;
        let cancel = Arc::new(AtomicBool::new(false));
        let mut guard = CancelOnDrop(cancel.clone(), true);
        let this = self.clone();
        let owner_cancel = cancel.clone();
        let owner =
            self.inner.tasks.spawn(async move { this.embed_owned(permit, texts, task, deadline, owner_cancel).await });
        let outcome = match timeout_at(deadline, owner).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(EmbeddingRuntimeError::new("EMBEDDING_INFERENCE_FAILED", "Embedding inference failed")),
            Err(_) => Err(timeout_error()),
        };
        guard.1 = outcome.is_err() && matches!(&outcome, Err(e) if e.code == "EMBEDDING_TIMEOUT");
        outcome
    }

    async fn admit(&self, deadline: Instant) -> Result<OwnedSemaphorePermit, EmbeddingRuntimeError> {
        if self.inner.closing.load(Ordering::SeqCst) {
            return Err(closing_error());
        }
        match self.inner.slot.clone().try_acquire_owned() {
            Ok(permit) => return Ok(permit),
            Err(tokio::sync::TryAcquireError::Closed) => return Err(closing_error()),
            Err(tokio::sync::TryAcquireError::NoPermits) => {}
        }
        if self.inner.waiting.fetch_add(1, Ordering::SeqCst) >= MAX_WAITING {
            self.inner.waiting.fetch_sub(1, Ordering::SeqCst);
            return Err(EmbeddingRuntimeError::new("EMBEDDING_BUSY", "Embedding runtime is processing other requests"));
        }
        let waited = timeout_at(deadline, self.inner.slot.clone().acquire_owned()).await;
        self.inner.waiting.fetch_sub(1, Ordering::SeqCst);
        match waited {
            Ok(Ok(permit)) => Ok(permit),
            Ok(Err(_)) => Err(closing_error()),
            Err(_) => Err(timeout_error()),
        }
    }

    async fn embed_owned(
        &self,
        permit: OwnedSemaphorePermit,
        texts: Vec<String>,
        task: EmbeddingTask,
        deadline: Instant,
        cancel: Arc<AtomicBool>,
    ) -> Result<EmbeddingRuntimeResult, EmbeddingRuntimeError> {
        // Only this owner releases the slot, after the encode work has really finished
        // and its result has been validated.
        let _permit = permit;
        if self.state() != EmbeddingRuntimeState::Ready {
            self.initialize(Some(deadline)).await?;
        }
        // Past the deadline or abandoned while the shared load ran: never encode.
        if cancel.load(Ordering::SeqCst) {
            return Err(EmbeddingRuntimeError::new("EMBEDDING_CANCELLED", "Embedding request was cancelled"));
        }
        if Instant::now() >= deadline {
            return Err(timeout_error());
        }
        self.encode(texts, task, cancel).await
    }

    async fn encode(
        &self,
        texts: Vec<String>,
        task: EmbeddingTask,
        cancel: Arc<AtomicBool>,
    ) -> Result<EmbeddingRuntimeResult, EmbeddingRuntimeError> {
        let (profile, provider) = {
            let profile = self.inner.profile.lock().expect("poisoned").clone();
            let provider = self.inner.provider.lock().expect("poisoned").clone();
            match (profile, provider) {
                (Some(profile), Some(provider)) => (profile, provider),
                _ => {
                    return Err(EmbeddingRuntimeError::new(
                        "EMBEDDING_RUNTIME_UNAVAILABLE",
                        "Embedding runtime is not initialized",
                    ));
                }
            }
        };
        let params = EncodeParams {
            task,
            batch_size: profile.batch_size as usize,
            max_length: profile.max_length as usize,
            output_dimension: profile.output_dimension as usize,
            normalize: profile.normalize,
        };
        let started = std::time::Instant::now();
        let texts = Arc::new(texts);
        let work_texts = texts.clone();
        let outcome = tokio::task::spawn_blocking(move || provider.encode(&work_texts, &params, &cancel))
            .await
            .unwrap_or_else(|_| Err(EncodeFailure::Failed("encode task panicked".into())));
        self.inner.metrics.observe_model("embedding_encode", started);
        let result = match outcome {
            Ok(result) => result,
            Err(EncodeFailure::Cancelled) => {
                return Err(EmbeddingRuntimeError::new("EMBEDDING_CANCELLED", "Embedding request was cancelled"));
            }
            Err(EncodeFailure::Failed(_)) => {
                logging::warn("hiresense.ai.embeddings", "Embedding inference failed");
                return Err(EmbeddingRuntimeError::new("EMBEDDING_INFERENCE_FAILED", "Embedding inference failed"));
            }
        };
        let mut used = profile;
        if let Some(identity) = result.identity {
            used.device = identity.device;
            used.dtype = identity.dtype;
        }
        validate_vectors(texts.len(), &result.vectors, used.output_dimension as usize)?;
        *self.inner.profile.lock().expect("poisoned") = Some(used.clone());
        let input_hashes = texts.iter().map(|t| sha256_hex(t.as_bytes())).collect();
        Ok(EmbeddingRuntimeResult {
            config_hash: used.config_hash(),
            profile: used,
            input_hashes,
            vectors: result.vectors,
        })
    }

    /// Stop admission, wait for real load/encode work, then release the model.
    pub async fn aclose(&self) {
        self.inner.closing.store(true, Ordering::SeqCst);
        self.inner.slot.close();
        self.inner.tasks.close();
        self.inner.tasks.wait().await;
        *self.inner.provider.lock().expect("poisoned") = None;
        self.publish_state();
    }
}

fn validate_vectors(expected: usize, vectors: &[Vec<f32>], dimension: usize) -> Result<(), EmbeddingRuntimeError> {
    let invalid = |message: String| EmbeddingRuntimeError::new("EMBEDDING_INVALID_OUTPUT", message);
    if vectors.len() != expected {
        return Err(invalid("Embedding provider returned a different vector count than input count".into()));
    }
    for vector in vectors {
        if vector.len() != dimension {
            return Err(invalid(format!(
                "Embedding provider returned dimension {}; expected {dimension}",
                vector.len()
            )));
        }
        if !vector.iter().all(|v| v.is_finite()) {
            return Err(invalid("Embedding provider returned a non-finite vector value".into()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runtime(configure: impl FnOnce(&mut EmbeddingSettings)) -> EmbeddingRuntime {
        let mut settings = EmbeddingSettings { enabled: true, provider: "fake".into(), ..EmbeddingSettings::default() };
        configure(&mut settings);
        EmbeddingRuntime::new(settings, Arc::new(AiMetrics::new()))
    }

    #[tokio::test]
    async fn disabled_runtime_refuses_requests() {
        let runtime = EmbeddingRuntime::new(EmbeddingSettings::default(), Arc::new(AiMetrics::new()));
        let error = runtime.embed(vec!["a".into()], EmbeddingTask::Generic).await.err().unwrap();
        assert_eq!(error.code, "EMBEDDINGS_DISABLED");
        assert!(runtime.readiness_error().is_none());
    }

    #[tokio::test]
    async fn lazy_load_then_embed_returns_validated_unit_vectors_with_input_hashes() {
        let runtime = runtime(|_| {});
        assert!(runtime.readiness_error().is_none(), "lazy runtime is ready before first use");
        let result =
            runtime.embed(vec!["xin chào".into(), "hello".into()], EmbeddingTask::RetrievalQuery).await.unwrap();
        assert_eq!(result.vectors.len(), 2);
        assert_eq!(result.vectors[0].len(), 1024);
        assert_eq!(result.input_hashes[1], sha256_hex(b"hello"));
        assert_eq!(result.config_hash.len(), 64);
        assert_eq!(runtime.state(), EmbeddingRuntimeState::Ready);
    }

    #[tokio::test]
    async fn eager_runtime_reports_loading_until_ready() {
        let runtime = runtime(|s| s.eager_load = true);
        assert_eq!(runtime.readiness_error().unwrap().0, "EMBEDDING_RUNTIME_LOADING");
        runtime.initialize(None).await.unwrap();
        assert!(runtime.readiness_error().is_none());
    }

    #[tokio::test]
    async fn invalid_configuration_fails_with_a_config_error_and_readiness_failure() {
        let runtime = runtime(|s| s.model = "acme/custom".into());
        let error = runtime.embed(vec!["a".into()], EmbeddingTask::Generic).await.err().unwrap();
        assert_eq!(error.code, "EMBEDDING_CONFIG_INVALID");
        assert_eq!(runtime.readiness_error().unwrap().0, "EMBEDDING_RUNTIME_FAILED");
    }

    #[tokio::test]
    async fn closed_runtime_refuses_new_work() {
        let runtime = runtime(|_| {});
        runtime.aclose().await;
        let error = runtime.embed(vec!["a".into()], EmbeddingTask::Generic).await.err().unwrap();
        assert_eq!(error.code, "EMBEDDING_RUNTIME_UNAVAILABLE");
    }

    #[test]
    fn vector_validation_rejects_wrong_count_dimension_and_nan() {
        assert!(validate_vectors(1, &[vec![0.0; 3]], 3).is_ok());
        assert!(validate_vectors(2, &[vec![0.0; 3]], 3).is_err());
        assert!(validate_vectors(1, &[vec![0.0; 2]], 3).is_err());
        assert!(validate_vectors(1, &[vec![f32::NAN; 3]], 3).is_err());
    }
}
