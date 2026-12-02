//! Generic local text generation. It knows nothing about recruitment prompts, schemas
//! or fallback policy: callers send messages and an optional JSON schema. One active
//! generation and one FIFO waiter accommodate concurrent workers without an unbounded
//! in-process queue.

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};

use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore},
    time::{Instant, timeout_at},
};
use tokio_util::task::TaskTracker;

use super::{
    GenParams, GenerationResult, GenerationStop, LlmProvider, ProviderError,
    candle_provider::CandleLlmProvider,
    fake::FakeLlmProvider,
    json_schema::validate_decoding_schema,
    profiles::{configured_fingerprint, resolve_llm_profile},
};
use crate::{
    config::LlmSettings,
    logging,
    metrics::AiMetrics,
    schemas::{
        FinishReason, InferenceMessage, LocalGenerationRequest, LocalModelIdentity, LocalModelProfileResponse,
        LocalModelState, Role,
    },
    support::{CancelOnDrop, OwnedInit},
};

#[derive(Debug, Clone, thiserror::Error)]
#[error("{message}")]
pub struct LlmRuntimeError {
    pub code: String,
    pub message: String,
}

impl LlmRuntimeError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_owned(), message: message.into() }
    }
}

pub struct LlmGeneration {
    pub result: GenerationResult,
    pub identity: LocalModelIdentity,
}

struct Inner {
    settings: LlmSettings,
    metrics: Arc<AiMetrics>,
    fingerprint: String,
    state: Mutex<LocalModelState>,
    provider: Mutex<Option<Arc<dyn LlmProvider>>>,
    identity: Mutex<Option<LocalModelIdentity>>,
    failure: Mutex<Option<(String, String)>>,
    init: OwnedInit<LlmRuntimeError>,
    generation_slot: Arc<Semaphore>,
    generation_waiters: AtomicUsize,
    tasks: TaskTracker,
    closing: AtomicBool,
}

#[derive(Clone)]
pub struct LlmRuntime {
    inner: Arc<Inner>,
}

impl LlmRuntime {
    pub fn new(settings: LlmSettings, metrics: Arc<AiMetrics>) -> Self {
        let state = if settings.enabled { LocalModelState::Uninitialized } else { LocalModelState::Disabled };
        let runtime = Self {
            inner: Arc::new(Inner {
                fingerprint: configured_fingerprint(&settings),
                settings,
                metrics,
                state: Mutex::new(state),
                provider: Mutex::new(None),
                identity: Mutex::new(None),
                failure: Mutex::new(None),
                init: OwnedInit::default(),
                generation_slot: Arc::new(Semaphore::new(1)),
                generation_waiters: AtomicUsize::new(0),
                tasks: TaskTracker::new(),
                closing: AtomicBool::new(false),
            }),
        };
        runtime.publish_state();
        runtime
    }

    pub fn settings(&self) -> &LlmSettings {
        &self.inner.settings
    }

    pub fn state(&self) -> LocalModelState {
        *self.inner.state.lock().expect("poisoned")
    }

    fn set_state(&self, state: LocalModelState) {
        *self.inner.state.lock().expect("poisoned") = state;
        self.publish_state();
    }

    fn publish_state(&self) {
        let ready = self.is_ready();
        let loaded = ready && self.inner.provider.lock().expect("poisoned").is_some();
        self.inner.metrics.set_llm_runtime_state(ready, loaded);
    }

    pub fn is_ready(&self) -> bool {
        self.state() == LocalModelState::Ready
    }

    fn failure(&self) -> (String, String) {
        self.inner
            .failure
            .lock()
            .expect("poisoned")
            .clone()
            .unwrap_or_else(|| ("LLM_MODEL_LOAD_FAILED".into(), "LLM initialization failed".into()))
    }

    pub fn readiness_error(&self) -> Option<(String, String)> {
        let settings = &self.inner.settings;
        if self.is_ready() || !settings.enabled {
            return None;
        }
        match self.state() {
            LocalModelState::Uninitialized if !settings.eager_load => None,
            LocalModelState::Failed => Some(self.failure()),
            _ => Some(("LLM_RUNTIME_LOADING".into(), "LLM runtime is loading".into())),
        }
    }

    /// Metadata only. In particular this never initialises the model.
    pub fn describe_profile(&self) -> LocalModelProfileResponse {
        let profile = if self.is_ready() { self.inner.identity.lock().expect("poisoned").clone() } else { None };
        LocalModelProfileResponse {
            state: self.state(),
            configured_fingerprint: self.inner.fingerprint.clone(),
            profile,
        }
    }

    /// `deadline` bounds this waiter, never the owned load.
    pub async fn initialize(&self, deadline: Option<Instant>) -> Result<(), LlmRuntimeError> {
        if !self.inner.settings.enabled {
            self.set_state(LocalModelState::Disabled);
            return Ok(());
        }
        if self.is_ready() {
            return Ok(());
        }
        if self.state() == LocalModelState::Failed {
            let (code, message) = self.failure();
            return Err(LlmRuntimeError { code, message });
        }
        let this = self.clone();
        let starter = self.clone();
        self.inner
            .init
            .wait(
                &self.inner.tasks,
                deadline,
                move || starter.set_state(LocalModelState::Loading),
                move || async move { this.initialize_owned().await },
                LlmRuntimeError::new("LLM_MODEL_LOAD_FAILED", "LLM model failed to load"),
                LlmRuntimeError::new("LLM_TIMEOUT", "LLM runtime initialization timed out"),
            )
            .await
    }

    async fn initialize_owned(&self) -> Result<(), LlmRuntimeError> {
        let started = std::time::Instant::now();
        let outcome = self.load_provider().await;
        self.inner
            .metrics
            .observe_llm_load(started.elapsed().as_secs_f64(), if outcome.is_ok() { "success" } else { "failure" });
        self.inner.init.clear();
        outcome
    }

    async fn load_provider(&self) -> Result<(), LlmRuntimeError> {
        let profile = resolve_llm_profile(&self.inner.settings);
        let for_load = profile.clone();
        let loaded = tokio::task::spawn_blocking(move || -> Result<Arc<dyn LlmProvider>, ProviderError> {
            match for_load.provider.as_str() {
                "fake" => Ok(Arc::new(FakeLlmProvider::new(&for_load))),
                _ => Ok(Arc::new(CandleLlmProvider::load(&for_load)?)),
            }
        })
        .await
        .unwrap_or(Err(ProviderError::Failed));

        let provider = match loaded {
            Ok(provider) => provider,
            Err(error) => return Err(self.fail(error)),
        };
        if self.inner.settings.warmup && !self.inner.closing.load(Ordering::SeqCst) {
            // LOADING rejects all callers, so warmup shares the same exclusive lifetime.
            let warm = provider.clone();
            let limit = Duration::from_secs_f64(self.inner.settings.max_request_timeout_seconds);
            let warmed = tokio::task::spawn_blocking(move || -> Result<(), ProviderError> {
                let prompt =
                    warm.render_prompt(&[InferenceMessage { role: Role::User, content: "Hi".into() }], None)?;
                let stop = GenerationStop::new(Arc::new(AtomicBool::new(false)), std::time::Instant::now() + limit);
                warm.generate(&prompt, &GenParams { max_new_tokens: 10, temperature: 0.0, json_schema: None }, &stop)?;
                Ok(())
            })
            .await
            .unwrap_or(Err(ProviderError::Failed));
            if let Err(error) = warmed {
                return Err(self.fail(error));
            }
        }
        if self.inner.closing.load(Ordering::SeqCst) {
            // Teardown began while loading: never publish READY for a dying runtime.
            return Ok(());
        }
        let identity = provider.describe_identity();
        *self.inner.provider.lock().expect("poisoned") = Some(provider);
        *self.inner.identity.lock().expect("poisoned") = Some(identity);
        self.set_state(LocalModelState::Ready);
        Ok(())
    }

    fn fail(&self, error: ProviderError) -> LlmRuntimeError {
        let (code, message) = match error {
            ProviderError::Profile(_) => ("LLM_CONFIG_INVALID", "LLM configuration is invalid"),
            ProviderError::Failed => ("LLM_MODEL_LOAD_FAILED", "LLM model failed to load"),
        };
        *self.inner.failure.lock().expect("poisoned") = Some((code.to_owned(), message.to_owned()));
        self.set_state(LocalModelState::Failed);
        LlmRuntimeError::new(code, message)
    }

    pub async fn ensure_available(&self, deadline: Option<Instant>) -> Result<(), LlmRuntimeError> {
        let settings = &self.inner.settings;
        if !settings.enabled {
            return Err(LlmRuntimeError::new("LLM_DISABLED", "Local LLM is disabled"));
        }
        match self.state() {
            LocalModelState::Failed => {
                let (code, message) = self.failure();
                Err(LlmRuntimeError { code, message })
            }
            LocalModelState::Loading => Err(LlmRuntimeError::new("LLM_RUNTIME_LOADING", "LLM runtime is loading")),
            LocalModelState::Uninitialized if settings.eager_load => {
                Err(LlmRuntimeError::new("LLM_RUNTIME_LOADING", "LLM runtime is loading"))
            }
            LocalModelState::Uninitialized => self.initialize(deadline).await,
            _ => Ok(()),
        }
    }

    // ---- request validation (deterministic, before any model work) ----------

    pub fn validate_messages(messages: &[InferenceMessage]) -> Result<(), LlmRuntimeError> {
        if messages.last().is_none_or(|m| m.role == Role::Assistant) {
            return Err(LlmRuntimeError::new(
                "LLM_REQUEST_INVALID",
                "The last message must not be an assistant message; use assistantPrefix to continue the reply",
            ));
        }
        Ok(())
    }

    pub fn validate_generation_request(&self, request: &LocalGenerationRequest) -> Result<(), LlmRuntimeError> {
        Self::validate_messages(&request.messages)?;
        let settings = &self.inner.settings;
        if request.max_new_tokens > settings.max_output_tokens as u64 {
            return Err(LlmRuntimeError::new(
                "LLM_REQUEST_LIMIT_EXCEEDED",
                format!("maxNewTokens exceeds the service limit of {}", settings.max_output_tokens),
            ));
        }
        if request.timeout_ms / 1000.0 > settings.max_request_timeout_seconds {
            return Err(LlmRuntimeError::new(
                "LLM_REQUEST_LIMIT_EXCEEDED",
                format!(
                    "timeoutMs exceeds the service limit of {}",
                    (settings.max_request_timeout_seconds * 1000.0) as u64
                ),
            ));
        }
        if let Some(schema) = &request.json_schema {
            validate_decoding_schema(schema).map_err(|e| LlmRuntimeError::new("LLM_SCHEMA_INVALID", e.0))?;
        }
        Ok(())
    }

    // ---- token counting ------------------------------------------------------

    /// Counts the exact prompt `generate` would render. Holds no generation slot.
    pub async fn count_tokens(
        &self,
        messages: Vec<InferenceMessage>,
        assistant_prefix: Option<String>,
    ) -> Result<(u64, LocalModelIdentity), LlmRuntimeError> {
        Self::validate_messages(&messages)?;
        let deadline = Instant::now() + Duration::from_secs_f64(self.inner.settings.max_request_timeout_seconds);
        self.ensure_available(Some(deadline)).await?;
        let (provider, identity) = self.ready_provider()?;
        let task = self.inner.tasks.spawn_blocking(move || -> Result<u64, ProviderError> {
            let prompt = provider.render_prompt(&messages, assistant_prefix.as_deref())?;
            provider.count_tokens(&prompt)
        });
        match timeout_at(deadline, task).await {
            Ok(Ok(Ok(tokens))) => Ok((tokens, identity)),
            Ok(_) => Err(LlmRuntimeError::new("LLM_CONFIG_INVALID", "LLM tokenizer is unavailable")),
            Err(_) => Err(LlmRuntimeError::new("LLM_TIMEOUT", "LLM tokenizer timed out")),
        }
    }

    fn ready_provider(&self) -> Result<(Arc<dyn LlmProvider>, LocalModelIdentity), LlmRuntimeError> {
        let provider = self.inner.provider.lock().expect("poisoned").clone();
        let identity = self.inner.identity.lock().expect("poisoned").clone();
        match (provider, identity) {
            (Some(provider), Some(identity)) if self.is_ready() => Ok((provider, identity)),
            _ => Err(LlmRuntimeError::new("LLM_RUNTIME_LOADING", "LLM runtime is loading")),
        }
    }

    // ---- generation ----------------------------------------------------------

    /// `cancel` lets the HTTP layer stop the owned blocking work on disconnect.
    pub async fn generate(
        &self,
        request: LocalGenerationRequest,
        cancel: Arc<AtomicBool>,
    ) -> Result<LlmGeneration, LlmRuntimeError> {
        self.validate_generation_request(&request)?;
        let deadline = Instant::now() + Duration::from_secs_f64(request.timeout_ms / 1000.0);
        self.ensure_available(Some(deadline)).await?;
        // One active generation and one FIFO waiter; more fail at once.
        if self.inner.generation_waiters.load(Ordering::SeqCst) > 0 {
            return Err(LlmRuntimeError::new("LLM_BUSY", "LLM inference queue is full"));
        }
        self.inner.generation_waiters.fetch_add(1, Ordering::SeqCst);
        let acquired = timeout_at(deadline, self.inner.generation_slot.clone().acquire_owned()).await;
        self.inner.generation_waiters.fetch_sub(1, Ordering::SeqCst);
        let permit = match acquired {
            Ok(Ok(permit)) => permit,
            Ok(Err(_)) => return Err(LlmRuntimeError::new("LLM_RUNTIME_LOADING", "LLM runtime is closing")),
            Err(_) => return Err(LlmRuntimeError::new("LLM_BUSY", "LLM inference queue wait timed out")),
        };
        if Instant::now() >= deadline {
            return Err(LlmRuntimeError::new("LLM_TIMEOUT", "LLM inference timed out"));
        }
        // A waiter that is cancelled or times out sets the flag; the slot is still
        // released only by the owned task after the blocking work exits.
        let mut guard = CancelOnDrop::new(cancel.clone());
        let this = self.clone();
        let owner = self.inner.tasks.spawn(async move { this.generate_owned(permit, request, deadline, cancel).await });

        match timeout_at(deadline, owner).await {
            Ok(Ok(result)) => {
                guard.disarm();
                result
            }
            Ok(Err(_)) => {
                guard.disarm();
                Err(LlmRuntimeError::new("LLM_GENERATION_FAILED", "LLM generation failed"))
            }
            Err(_) => Err(LlmRuntimeError::new("LLM_TIMEOUT", "LLM inference timed out")),
        }
    }

    async fn generate_owned(
        &self,
        permit: OwnedSemaphorePermit,
        request: LocalGenerationRequest,
        deadline: Instant,
        cancel: Arc<AtomicBool>,
    ) -> Result<LlmGeneration, LlmRuntimeError> {
        // Only this owned task releases the slot, after the blocking thread ends.
        let _permit = permit;
        let (provider, _) = self.ready_provider()?;
        if Instant::now() >= deadline || cancel.load(Ordering::SeqCst) {
            return Err(LlmRuntimeError::new("LLM_TIMEOUT", "LLM inference timed out"));
        }
        let started = std::time::Instant::now();
        let until = deadline.into_std();
        let outcome =
            tokio::task::spawn_blocking(move || generate_blocking(provider.as_ref(), &request, until, cancel))
                .await
                .unwrap_or_else(|_| Err(LlmRuntimeError::new("LLM_GENERATION_FAILED", "LLM generation failed")));
        self.inner.metrics.observe_model("llm_generate", started);
        outcome
    }

    pub fn default_limits(&self) -> (u64, f64, f64) {
        let s = &self.inner.settings;
        (
            (s.default_max_new_tokens as u64).min(s.max_output_tokens as u64),
            s.default_temperature,
            s.default_timeout_seconds.min(s.max_request_timeout_seconds) * 1000.0,
        )
    }

    /// Stop admission, wait for the real load/generation/tokenizer work, then release
    /// the model. Safe to call more than once.
    pub async fn aclose(&self) {
        self.inner.closing.store(true, Ordering::SeqCst);
        self.inner.generation_slot.close();
        self.inner.tasks.close();
        self.inner.tasks.wait().await;
        *self.inner.provider.lock().expect("poisoned") = None;
        *self.inner.identity.lock().expect("poisoned") = None;
        self.publish_state();
    }
}

fn generate_blocking(
    provider: &dyn LlmProvider,
    request: &LocalGenerationRequest,
    deadline: std::time::Instant,
    cancel: Arc<AtomicBool>,
) -> Result<LlmGeneration, LlmRuntimeError> {
    let failed = |error: ProviderError| {
        // Never interpolate provider errors: they may contain input text.
        logging::warn("hiresense.ai.llm", "LLM generation failed");
        let _ = error;
        LlmRuntimeError::new("LLM_GENERATION_FAILED", "LLM generation failed")
    };
    // The same render path as /token-count.
    let prompt = provider.render_prompt(&request.messages, request.assistant_prefix.as_deref()).map_err(failed)?;
    let identity = provider.describe_identity();
    let prompt_tokens = provider.count_tokens(&prompt).map_err(failed)?;
    if prompt_tokens + request.max_new_tokens > identity.max_context_length {
        return Err(LlmRuntimeError::new("LLM_CONTEXT_TOO_LARGE", "Prompt and output budget exceed the model context"));
    }
    let params = GenParams {
        max_new_tokens: request.max_new_tokens as usize,
        temperature: request.temperature as f32,
        json_schema: request.json_schema.clone(),
    };
    let result = provider.generate(&prompt, &params, &GenerationStop::new(cancel, deadline)).map_err(failed)?;
    if result.finish_reason == FinishReason::Timeout {
        return Err(LlmRuntimeError::new("LLM_TIMEOUT", "LLM inference timed out"));
    }
    // Identity after generation: a CPU fallback or reload is reported as it is.
    Ok(LlmGeneration { result, identity: provider.describe_identity() })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn runtime(configure: impl FnOnce(&mut LlmSettings)) -> LlmRuntime {
        let mut settings = LlmSettings { enabled: true, provider: "fake".into(), ..LlmSettings::default() };
        configure(&mut settings);
        LlmRuntime::new(settings, Arc::new(AiMetrics::new()))
    }

    fn request(value: serde_json::Value) -> LocalGenerationRequest {
        serde_json::from_value(value).unwrap()
    }

    fn base() -> serde_json::Value {
        json!({"messages": [{"role": "user", "content": "hi"}], "maxNewTokens": 64, "temperature": 0.0, "timeoutMs": 5000})
    }

    #[tokio::test]
    async fn disabled_runtime_reports_disabled_and_is_ready() {
        let runtime = LlmRuntime::new(LlmSettings::default(), Arc::new(AiMetrics::new()));
        assert!(runtime.readiness_error().is_none());
        let error = runtime.generate(request(base()), Arc::default()).await.err().unwrap();
        assert_eq!(error.code, "LLM_DISABLED");
    }

    #[tokio::test]
    async fn lazy_generation_loads_then_answers_with_the_minimal_schema_instance() {
        let runtime = runtime(|_| {});
        assert_eq!(runtime.describe_profile().state, LocalModelState::Uninitialized);
        let mut body = base();
        body["jsonSchema"] = json!({"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"]});
        let generation = runtime.generate(request(body), Arc::default()).await.unwrap();
        assert_eq!(generation.result.text, "{\"ok\":false}");
        assert_eq!(generation.result.finish_reason, FinishReason::Stop);
        let profile = runtime.describe_profile();
        assert_eq!(profile.state, LocalModelState::Ready);
        assert_eq!(profile.profile.unwrap().config_hash.len(), 64);
    }

    #[tokio::test]
    async fn request_limits_are_rejected_not_clamped() {
        let runtime = runtime(|s| {
            s.max_output_tokens = 100;
            s.max_request_timeout_seconds = 10.0;
        });
        let mut body = base();
        body["maxNewTokens"] = json!(101);
        assert_eq!(
            runtime.generate(request(body), Arc::default()).await.err().unwrap().code,
            "LLM_REQUEST_LIMIT_EXCEEDED"
        );
        let mut body = base();
        body["timeoutMs"] = json!(10_001);
        assert_eq!(
            runtime.generate(request(body), Arc::default()).await.err().unwrap().code,
            "LLM_REQUEST_LIMIT_EXCEEDED"
        );
        let mut body = base();
        body["jsonSchema"] = json!({"type": "date"});
        assert_eq!(runtime.generate(request(body), Arc::default()).await.err().unwrap().code, "LLM_SCHEMA_INVALID");
    }

    #[tokio::test]
    async fn trailing_assistant_message_is_invalid() {
        let runtime = runtime(|_| {});
        let mut body = base();
        body["messages"] = json!([{"role": "assistant", "content": "x"}]);
        assert_eq!(runtime.generate(request(body), Arc::default()).await.err().unwrap().code, "LLM_REQUEST_INVALID");
    }

    #[tokio::test]
    async fn prompt_plus_budget_over_the_context_is_refused() {
        let runtime = runtime(|_| {});
        let mut body = base();
        body["maxNewTokens"] = json!(8000);
        body["messages"] = json!([{"role": "user", "content": "x".repeat(30_000)}]);
        assert_eq!(runtime.generate(request(body), Arc::default()).await.err().unwrap().code, "LLM_CONTEXT_TOO_LARGE");
    }

    #[tokio::test]
    async fn token_count_matches_the_rendered_prompt() {
        let runtime = runtime(|_| {});
        let (tokens, _) = runtime
            .count_tokens(vec![InferenceMessage { role: Role::User, content: "hi".into() }], Some("{".into()))
            .await
            .unwrap();
        assert_eq!(tokens, "<|im_start|>user\nhi<|im_end|>\n<|im_start|>assistant\n{".len() as u64);
    }

    #[tokio::test]
    async fn a_request_cancelled_before_it_starts_never_runs() {
        let runtime = runtime(|_| {});
        let cancel = Arc::new(AtomicBool::new(true));
        let error = runtime.generate(request(base()), cancel).await.err().unwrap();
        assert_eq!(error.code, "LLM_TIMEOUT");
    }

    #[tokio::test]
    async fn eager_runtime_reports_loading_and_refuses_until_ready() {
        let runtime = runtime(|s| s.eager_load = true);
        assert_eq!(runtime.readiness_error().unwrap().0, "LLM_RUNTIME_LOADING");
        assert_eq!(runtime.generate(request(base()), Arc::default()).await.err().unwrap().code, "LLM_RUNTIME_LOADING");
        runtime.initialize(None).await.unwrap();
        assert!(runtime.readiness_error().is_none());
        assert!(runtime.generate(request(base()), Arc::default()).await.is_ok());
    }

    #[tokio::test]
    async fn closed_runtime_accepts_no_new_work() {
        let runtime = runtime(|_| {});
        runtime.initialize(None).await.unwrap();
        runtime.aclose().await;
        assert!(runtime.generate(request(base()), Arc::default()).await.is_err());
    }
}
