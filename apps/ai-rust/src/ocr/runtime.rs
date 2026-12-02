//! OCR runtime: lazy or eager provider load, one non-waiting document slot, one budget
//! (`AI_OCR_TIMEOUT_SECONDS`) for validation, load, decoding, providers and fallback.
//! The primary provider is the vision model; Tesseract is the fallback when the primary
//! fails to load or to read (a stop is never a failure: no fallback runs after it).

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use tokio::time::{Instant, timeout_at};
use tokio_util::task::TaskTracker;

use super::{
    OcrFailure, OcrPageText, OcrProvider, OcrResult, OcrRuntimeError, fake::FakeOcrProvider,
    tesseract::TesseractOcrProvider, vlm::VisionVlmOcrProvider,
};
use crate::{
    config::OcrSettings,
    llm::GenerationStop,
    logging,
    pdf::{PdfDocumentError, service::PdfToolService},
    schemas::ImageSelection,
    support::{CancelOnDrop, OwnedInit},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OcrRuntimeState {
    Disabled,
    Uninitialized,
    Loading,
    Ready,
    Failed,
}

fn timeout() -> OcrRuntimeError {
    OcrRuntimeError::new("OCR_TIMEOUT", "OCR extraction timed out")
}

/// Image-stage rejections of the PDF worker that are OCR errors, not PDF input errors.
const IMAGE_STAGE_CODES: [&str; 3] = ["PDF_IMAGE_BUDGET_EXCEEDED", "OCR_PDF_UNREADABLE", "OCR_NO_IMAGES"];

/// An OCR failure is either an OCR error or a PDF input error the route maps itself.
#[derive(Debug, Clone)]
pub enum ExtractError {
    Pdf(PdfDocumentError),
    Ocr(OcrRuntimeError),
}

impl From<OcrRuntimeError> for ExtractError {
    fn from(error: OcrRuntimeError) -> Self {
        Self::Ocr(error)
    }
}

/// Primary and fallback provider.
type ProviderPair = (Option<Arc<dyn OcrProvider>>, Option<Arc<dyn OcrProvider>>);

#[derive(Default)]
struct Providers {
    primary: Option<Arc<dyn OcrProvider>>,
    fallback: Option<Arc<dyn OcrProvider>>,
}

struct Inner {
    settings: OcrSettings,
    pdf: PdfToolService,
    state: Mutex<OcrRuntimeState>,
    providers: Mutex<Providers>,
    init: OwnedInit<OcrRuntimeError>,
    slot_busy: AtomicBool,
    tasks: TaskTracker,
    closing: AtomicBool,
}

#[derive(Clone)]
pub struct OcrRuntime {
    inner: Arc<Inner>,
}

impl OcrRuntime {
    pub fn new(settings: OcrSettings, pdf: PdfToolService) -> Self {
        let state = if settings.enabled { OcrRuntimeState::Uninitialized } else { OcrRuntimeState::Disabled };
        Self {
            inner: Arc::new(Inner {
                settings,
                pdf,
                state: Mutex::new(state),
                providers: Mutex::new(Providers::default()),
                init: OwnedInit::default(),
                slot_busy: AtomicBool::new(false),
                tasks: TaskTracker::new(),
                closing: AtomicBool::new(false),
            }),
        }
    }

    pub fn settings(&self) -> &OcrSettings {
        &self.inner.settings
    }

    pub fn state(&self) -> OcrRuntimeState {
        *self.inner.state.lock().expect("poisoned")
    }

    fn set_state(&self, state: OcrRuntimeState) {
        *self.inner.state.lock().expect("poisoned") = state;
    }

    pub fn readiness_error(&self) -> Option<(String, String)> {
        let settings = &self.inner.settings;
        if !settings.enabled {
            return None;
        }
        match self.state() {
            OcrRuntimeState::Ready => None,
            OcrRuntimeState::Uninitialized if !settings.eager_load => None,
            OcrRuntimeState::Failed => Some(("OCR_RUNTIME_FAILED".into(), "OCR runtime failed to load".into())),
            _ => Some(("OCR_RUNTIME_LOADING".into(), "OCR runtime is loading".into())),
        }
    }

    pub async fn initialize(&self, deadline: Option<Instant>) -> Result<(), OcrRuntimeError> {
        if !self.inner.settings.enabled {
            self.set_state(OcrRuntimeState::Disabled);
            return Ok(());
        }
        match self.state() {
            OcrRuntimeState::Ready => return Ok(()),
            OcrRuntimeState::Failed => {
                return Err(OcrRuntimeError::new("OCR_RUNTIME_FAILED", "OCR runtime failed to load"));
            }
            _ => {}
        }
        let this = self.clone();
        let starter = self.clone();
        self.inner
            .init
            .wait(
                &self.inner.tasks,
                deadline,
                move || starter.set_state(OcrRuntimeState::Loading),
                move || async move { this.initialize_owned().await },
                OcrRuntimeError::new("OCR_INIT_FAILED", "OCR runtime failed to load"),
                timeout(),
            )
            .await
    }

    async fn initialize_owned(&self) -> Result<(), OcrRuntimeError> {
        let settings = self.inner.settings.clone();
        let loaded = tokio::task::spawn_blocking(move || load_providers(&settings)).await.unwrap_or(None);
        self.inner.init.clear();
        let Some(providers) = loaded else {
            self.set_state(OcrRuntimeState::Failed);
            logging::error("hiresense.ai.ocr", "OCR runtime initialization failed");
            return Err(OcrRuntimeError::new("OCR_INIT_FAILED", "OCR runtime failed to load"));
        };
        if self.inner.closing.load(Ordering::SeqCst) {
            // Teardown began while loading: never publish READY for a dying runtime.
            return Ok(());
        }
        *self.inner.providers.lock().expect("poisoned") = providers;
        self.set_state(OcrRuntimeState::Ready);
        logging::info("hiresense.ai.ocr", "OCR runtime successfully initialized (ready)");
        Ok(())
    }

    async fn ensure_available(&self, deadline: Instant) -> Result<(), OcrRuntimeError> {
        let settings = &self.inner.settings;
        if !settings.enabled {
            return Err(OcrRuntimeError::new("OCR_DISABLED", "OCR extraction is disabled"));
        }
        match self.state() {
            OcrRuntimeState::Failed => Err(OcrRuntimeError::new("OCR_RUNTIME_FAILED", "OCR runtime failed to load")),
            OcrRuntimeState::Loading => Err(OcrRuntimeError::new("OCR_RUNTIME_LOADING", "OCR runtime is loading")),
            OcrRuntimeState::Uninitialized if settings.eager_load => {
                Err(OcrRuntimeError::new("OCR_RUNTIME_LOADING", "OCR runtime is loading"))
            }
            OcrRuntimeState::Uninitialized => {
                self.initialize(Some(deadline)).await?;
                if self.state() == OcrRuntimeState::Ready {
                    Ok(())
                } else {
                    Err(OcrRuntimeError::new("OCR_RUNTIME_LOADING", "OCR runtime is loading"))
                }
            }
            _ => Ok(()),
        }
    }

    /// OCR a scanned PDF. The PDF input gate runs before the runtime state is considered
    /// (an invalid PDF is a PDF error even when OCR is disabled). `page_numbers`
    /// (absolute, 1-based, unique) limits OCR to those pages; an empty list reads nothing
    /// and returns an empty result without loading OCR.
    pub async fn extract_text_from_pdf_bytes(
        &self,
        data: Vec<u8>,
        selection: ImageSelection,
        page_numbers: Option<Vec<u32>>,
    ) -> Result<OcrResult, ExtractError> {
        let deadline = Instant::now() + Duration::from_secs_f64(self.inner.settings.timeout_seconds);
        match self.inner.pdf.validate(data.clone(), Some(deadline)).await {
            Ok(()) => {}
            Err(error) if error.code == "PDF_WORKER_TIMEOUT" => return Err(timeout().into()),
            Err(error) => return Err(ExtractError::Pdf(error)),
        }
        if page_numbers.as_ref().is_some_and(Vec::is_empty) {
            return Ok(OcrResult {
                text: String::new(),
                provider: "none".into(),
                warnings: Vec::new(),
                pages: Vec::new(),
            });
        }
        self.ensure_available(deadline).await?;

        // One non-waiting document slot, claimed before any work starts.
        if self.inner.slot_busy.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err() {
            return Err(OcrRuntimeError::new("OCR_BUSY", "OCR is processing another document").into());
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let mut guard = CancelOnDrop::new(cancel.clone());
        let this = self.clone();
        let owner_cancel = cancel.clone();
        let owner = self.inner.tasks.spawn(async move {
            let outcome = this.extract_owned(data, selection, page_numbers, deadline, owner_cancel).await;
            this.inner.slot_busy.store(false, Ordering::SeqCst);
            outcome
        });
        match timeout_at(deadline, owner).await {
            Ok(Ok(result)) => {
                guard.disarm();
                result
            }
            Ok(Err(_)) => {
                guard.disarm();
                Err(OcrRuntimeError::new(
                    "OCR_ALL_PROVIDERS_FAILED",
                    "OCR providers could not extract text from the document",
                )
                .into())
            }
            Err(_) => Err(timeout().into()),
        }
    }

    async fn extract_owned(
        &self,
        data: Vec<u8>,
        selection: ImageSelection,
        page_numbers: Option<Vec<u32>>,
        deadline: Instant,
        cancel: Arc<AtomicBool>,
    ) -> Result<OcrResult, ExtractError> {
        let pages = match self.inner.pdf.ocr_images(data, selection, page_numbers, Some(deadline)).await {
            Ok(pages) => pages,
            Err(error) if error.code == "PDF_WORKER_TIMEOUT" => return Err(timeout().into()),
            Err(error) if IMAGE_STAGE_CODES.contains(&error.code.as_str()) => {
                return Err(OcrRuntimeError::new(&error.code, error.message).into());
            }
            Err(error) => return Err(ExtractError::Pdf(error)),
        };
        let providers = {
            let guard = self.inner.providers.lock().expect("poisoned");
            (guard.primary.clone(), guard.fallback.clone())
        };
        let until = deadline.into_std();
        tokio::task::spawn_blocking(move || extract_pages(providers, pages, cancel, until))
            .await
            .map_err(|_| {
                OcrRuntimeError::new(
                    "OCR_ALL_PROVIDERS_FAILED",
                    "OCR providers could not extract text from the document",
                )
            })?
            .map_err(ExtractError::Ocr)
    }

    /// Stop admission, wait for the real load/OCR work, then release the models.
    pub async fn aclose(&self) {
        self.inner.closing.store(true, Ordering::SeqCst);
        self.inner.tasks.close();
        self.inner.tasks.wait().await;
        *self.inner.providers.lock().expect("poisoned") = Providers::default();
    }
}

fn load_providers(settings: &OcrSettings) -> Option<Providers> {
    match settings.mode.as_str() {
        "fake" => Some(Providers { primary: Some(Arc::new(FakeOcrProvider)), fallback: None }),
        "lightweight" => match TesseractOcrProvider::load(settings) {
            Ok(provider) => Some(Providers { primary: Some(Arc::new(provider)), fallback: None }),
            Err(_) => None,
        },
        // `auto` and `vision_vlm` keep Vision primary + Tesseract fallback.
        _ => {
            let primary: Option<Arc<dyn OcrProvider>> = match VisionVlmOcrProvider::load(settings) {
                Ok(provider) => Some(Arc::new(provider)),
                Err(_) => {
                    logging::warn("hiresense.ai.ocr", "Vision VLM initialization failed; loading lightweight fallback");
                    None
                }
            };
            let fallback: Option<Arc<dyn OcrProvider>> = match TesseractOcrProvider::load(settings) {
                Ok(provider) => Some(Arc::new(provider)),
                Err(_) => {
                    logging::warn("hiresense.ai.ocr", "Lightweight OCR fallback initialization failed");
                    None
                }
            };
            if primary.is_none() && fallback.is_none() {
                return None;
            }
            Some(Providers { primary, fallback })
        }
    }
}

fn extract_pages(
    providers: ProviderPair,
    pages: Vec<(u32, Vec<u8>)>,
    cancel: Arc<AtomicBool>,
    until: std::time::Instant,
) -> Result<OcrResult, OcrRuntimeError> {
    let stop = GenerationStop::new(cancel, until);
    let (numbers, images): (Vec<u32>, Vec<Vec<u8>>) = pages.into_iter().unzip();
    let result = run_providers(&providers, &images, &stop)?;
    // The page of each transcription is its image's page, never its order.
    if result.pages.len() != numbers.len() {
        return Err(OcrRuntimeError::new("OCR_INVALID_RESPONSE", "OCR page mapping is incomplete"));
    }
    let mut grouped: Vec<(u32, Vec<String>)> = Vec::new();
    for (number, page) in numbers.iter().zip(result.pages) {
        match grouped.iter_mut().find(|(n, _)| n == number) {
            Some((_, texts)) => texts.push(page.text),
            None => grouped.push((*number, vec![page.text])),
        }
    }
    let merged: Vec<OcrPageText> = grouped
        .into_iter()
        .map(|(page, texts)| OcrPageText {
            page,
            text: texts.into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n\n").trim().to_owned(),
        })
        .collect();
    let text = merged.iter().filter(|p| !p.text.is_empty()).map(|p| p.text.as_str()).collect::<Vec<_>>().join("\n\n");
    Ok(OcrResult { text, provider: result.provider, warnings: result.warnings, pages: merged })
}

fn run_providers(
    providers: &ProviderPair,
    images: &[Vec<u8>],
    stop: &GenerationStop,
) -> Result<OcrResult, OcrRuntimeError> {
    let mut warnings: Vec<String> = Vec::new();
    if let Some(primary) = &providers.0 {
        match primary.extract_text(images, stop) {
            Ok(result) => {
                warnings.extend(result.warnings.iter().cloned());
                return Ok(OcrResult { warnings, ..result });
            }
            // A stop is not a provider failure: no fallback runs after it.
            Err(OcrFailure::Interrupted) => return Err(timeout()),
            Err(OcrFailure::Failed { kind }) => {
                logging::warn("hiresense.ai.ocr", "OCR primary provider failed; attempting fallback");
                warnings.push(format!("PRIMARY_OCR_FAILED_{kind}"));
            }
        }
    }
    if stop.check().is_some() {
        return Err(timeout());
    }
    if let Some(fallback) = &providers.1 {
        match fallback.extract_text(images, stop) {
            Ok(result) => {
                warnings.push("FALLBACK_OCR_USED".into());
                return Ok(OcrResult { warnings, ..result });
            }
            Err(OcrFailure::Interrupted) => return Err(timeout()),
            Err(OcrFailure::Failed { kind }) => {
                logging::error("hiresense.ai.ocr", "OCR fallback provider also failed");
                warnings.push(format!("FALLBACK_OCR_FAILED_{kind}"));
            }
        }
    }
    Err(OcrRuntimeError::new("OCR_ALL_PROVIDERS_FAILED", "OCR providers could not extract text from the document"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ocr::fake::FIXTURE_TEXT;

    fn stop() -> GenerationStop {
        GenerationStop::new(Arc::default(), std::time::Instant::now() + Duration::from_secs(5))
    }

    struct Failing;
    impl OcrProvider for Failing {
        fn extract_text(&self, _: &[Vec<u8>], _: &GenerationStop) -> Result<OcrResult, OcrFailure> {
            Err(OcrFailure::Failed { kind: "RuntimeError" })
        }
    }

    struct Interrupting;
    impl OcrProvider for Interrupting {
        fn extract_text(&self, _: &[Vec<u8>], _: &GenerationStop) -> Result<OcrResult, OcrFailure> {
            Err(OcrFailure::Interrupted)
        }
    }

    fn pair(primary: Option<Arc<dyn OcrProvider>>, fallback: Option<Arc<dyn OcrProvider>>) -> ProviderPair {
        (primary, fallback)
    }

    #[test]
    fn primary_failure_falls_back_and_is_reported_in_warnings() {
        let providers = pair(Some(Arc::new(Failing)), Some(Arc::new(FakeOcrProvider)));
        let result = run_providers(&providers, &[vec![1]], &stop()).unwrap();
        assert_eq!(result.provider, "fake_ocr");
        assert_eq!(result.warnings, ["PRIMARY_OCR_FAILED_RuntimeError", "FALLBACK_OCR_USED"]);
    }

    #[test]
    fn an_interruption_never_triggers_the_fallback() {
        let providers = pair(Some(Arc::new(Interrupting)), Some(Arc::new(FakeOcrProvider)));
        assert_eq!(run_providers(&providers, &[vec![1]], &stop()).unwrap_err().code, "OCR_TIMEOUT");
    }

    #[test]
    fn all_providers_failing_is_a_typed_error() {
        let providers = pair(Some(Arc::new(Failing)), Some(Arc::new(Failing)));
        assert_eq!(run_providers(&providers, &[vec![1]], &stop()).unwrap_err().code, "OCR_ALL_PROVIDERS_FAILED");
    }

    #[test]
    fn pages_are_grouped_by_their_pdf_page_not_by_order() {
        let providers = pair(Some(Arc::new(FakeOcrProvider)), None);
        // Two images on page 3 and one on page 5: the fixture text belongs to the first image.
        let result = extract_pages(
            providers,
            vec![(3, vec![1]), (3, vec![2]), (5, vec![3])],
            Arc::default(),
            std::time::Instant::now() + Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(result.pages.iter().map(|p| p.page).collect::<Vec<_>>(), [3, 5]);
        assert_eq!(result.pages[0].text, FIXTURE_TEXT);
        assert_eq!(result.pages[1].text, "");
        assert_eq!(result.text, FIXTURE_TEXT);
    }

    #[test]
    fn expired_deadline_stops_before_any_provider_runs() {
        let providers = pair(Some(Arc::new(FakeOcrProvider)), None);
        let error = extract_pages(
            providers,
            vec![(1, vec![1])],
            Arc::default(),
            std::time::Instant::now() - Duration::from_secs(1),
        )
        .unwrap_err();
        assert_eq!(error.code, "OCR_TIMEOUT");
    }
}
