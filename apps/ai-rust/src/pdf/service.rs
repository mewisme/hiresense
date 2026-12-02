//! PDF tools that load no model: native text, image manifest, raster rendering and the
//! images OCR reads.
//!
//! One worker process runs one operation at a time. Admission is bounded: one running
//! operation and at most `MAX_WAITING` waiters; anything beyond fails at once with
//! `PDF_BUSY`. Every operation carries a deadline from admission that covers the wait
//! too. The task that talks to the worker is owned by the service, so the slot is freed
//! only by that owner: when the worker finished, or when the deadline hit while it ran,
//! in which case the owner kills the process first.

use std::{
    process::Stdio,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};

use serde::de::DeserializeOwned;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::{OwnedSemaphorePermit, Semaphore},
    time::{Instant, timeout_at},
};
use tokio_util::task::TaskTracker;

use super::{
    PdfDocumentError,
    protocol::{Request, Response, unpack_pages, write_frame},
};
use crate::{
    config::OcrSettings,
    logging,
    metrics::AiMetrics,
    schemas::{ImageSelection, PdfImageEntry, PdfNativeTextResponse},
};

pub const MAX_WAITING: usize = 2;
pub const OPERATION_BUDGET: Duration = Duration::from_secs(25);
const PROBE_BUDGET: Duration = Duration::from_secs(5);
const MAX_FRAME: u32 = 512 * 1024 * 1024;

fn unavailable(code: &str, message: &str) -> PdfDocumentError {
    PdfDocumentError::unavailable(code, message)
}

fn timeout_error() -> PdfDocumentError {
    unavailable("PDF_WORKER_TIMEOUT", "PDF processing timed out")
}

fn closed_error() -> PdfDocumentError {
    unavailable("PDF_UNAVAILABLE", "PDF tools are shutting down")
}

struct WorkerProcess {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl WorkerProcess {
    fn spawn() -> std::io::Result<Self> {
        // The service re-executes itself as the worker; tests and unusual layouts can point at the binary.
        let exe = match std::env::var_os("AI_PDF_WORKER_EXE") {
            Some(path) => std::path::PathBuf::from(path),
            None => std::env::current_exe()?,
        };
        let mut child = Command::new(exe)
            .arg("--pdf-worker")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let stdin = child.stdin.take().ok_or_else(|| std::io::Error::other("no stdin"))?;
        let stdout = child.stdout.take().ok_or_else(|| std::io::Error::other("no stdout"))?;
        Ok(Self { child, stdin, stdout: BufReader::new(stdout) })
    }

    async fn exchange(&mut self, request: &Request, data: &[u8]) -> std::io::Result<(Response, Vec<u8>)> {
        let mut frame = Vec::with_capacity(data.len() + 128);
        write_frame(&mut frame, request, data)?;
        self.stdin.write_all(&frame).await?;
        self.stdin.flush().await?;
        let header = read_chunk(&mut self.stdout).await?;
        let payload = read_chunk(&mut self.stdout).await?;
        let response = serde_json::from_slice(&header).map_err(std::io::Error::other)?;
        Ok((response, payload))
    }

    async fn terminate(mut self) {
        let _ = self.child.kill().await;
    }
}

async fn read_chunk(input: &mut BufReader<ChildStdout>) -> std::io::Result<Vec<u8>> {
    let mut len = [0u8; 4];
    input.read_exact(&mut len).await?;
    let len = u32::from_le_bytes(len);
    if len > MAX_FRAME {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut buffer = vec![0u8; len as usize];
    input.read_exact(&mut buffer).await?;
    Ok(buffer)
}

struct Inner {
    max_image_pixels: u64,
    max_document_pixels: u64,
    metrics: Arc<AiMetrics>,
    slot: Arc<Semaphore>,
    waiting: AtomicUsize,
    tasks: TaskTracker,
    closing: AtomicBool,
    recycling: AtomicBool,
    failed: AtomicBool,
    // Held only by the one task that owns the slot, so never contended.
    worker: tokio::sync::Mutex<Option<WorkerProcess>>,
    last_error: Mutex<Option<String>>,
}

#[derive(Clone)]
pub struct PdfToolService {
    inner: Arc<Inner>,
}

impl PdfToolService {
    pub fn new(settings: &OcrSettings, metrics: Arc<AiMetrics>) -> Self {
        Self {
            inner: Arc::new(Inner {
                max_image_pixels: settings.max_image_pixels as u64,
                max_document_pixels: settings.max_document_pixels as u64,
                metrics,
                slot: Arc::new(Semaphore::new(1)),
                waiting: AtomicUsize::new(0),
                tasks: TaskTracker::new(),
                closing: AtomicBool::new(false),
                recycling: AtomicBool::new(false),
                failed: AtomicBool::new(false),
                worker: tokio::sync::Mutex::new(None),
                last_error: Mutex::new(None),
            }),
        }
    }

    // ---- operations ----------------------------------------------------------

    /// Raises for invalid, encrypted, empty or oversized PDFs.
    pub async fn validate(&self, data: Vec<u8>, deadline: Option<Instant>) -> Result<(), PdfDocumentError> {
        self.run(Request::Validate, data, deadline).await.map(|_| ())
    }

    pub async fn extract_native(&self, data: Vec<u8>) -> Result<PdfNativeTextResponse, PdfDocumentError> {
        let this = self.clone();
        self.inner
            .metrics
            .measure_parser("pdf_native_text", async move {
                let (value, _) = this.run(Request::NativeText, data, None).await?;
                serde_json::from_value(value).map_err(|_| unavailable("PDF_WORKER_FAILED", "PDF worker failed"))
            })
            .await
    }

    pub async fn image_manifest(&self, data: Vec<u8>) -> Result<Vec<PdfImageEntry>, PdfDocumentError> {
        let request = Request::ListImages {
            max_image_pixels: self.inner.max_image_pixels,
            max_document_pixels: self.inner.max_document_pixels,
        };
        let (value, _) = self.run(request, data, None).await?;
        decode(value)
    }

    pub async fn render_image(&self, data: Vec<u8>, page: u32, image_index: u32) -> Result<Vec<u8>, PdfDocumentError> {
        let request = Request::RenderImage {
            page,
            image_index,
            max_image_pixels: self.inner.max_image_pixels,
            max_document_pixels: self.inner.max_document_pixels,
        };
        Ok(self.run(request, data, None).await?.1)
    }

    /// (absolute page, lossless RGB PNG) for the images OCR reads.
    pub async fn ocr_images(
        &self,
        data: Vec<u8>,
        selection: ImageSelection,
        page_numbers: Option<Vec<u32>>,
        deadline: Option<Instant>,
    ) -> Result<Vec<(u32, Vec<u8>)>, PdfDocumentError> {
        let request = Request::OcrImages {
            selection,
            page_numbers,
            max_image_pixels: self.inner.max_image_pixels,
            max_document_pixels: self.inner.max_document_pixels,
        };
        let (_, payload) = self.run(request, data, deadline).await?;
        unpack_pages(&payload).ok_or_else(|| unavailable("PDF_WORKER_FAILED", "PDF worker failed"))
    }

    // ---- admission and worker process ----------------------------------------

    /// `deadline` can only shorten the 25 s operation budget; it covers the wait for
    /// the worker and the operation.
    async fn run(
        &self,
        request: Request,
        data: Vec<u8>,
        deadline: Option<Instant>,
    ) -> Result<(serde_json::Value, Vec<u8>), PdfDocumentError> {
        let budget_end = Instant::now() + OPERATION_BUDGET;
        let deadline = deadline.map_or(budget_end, |d| d.min(budget_end));
        let permit = self.admit(deadline).await?;
        if Instant::now() >= deadline {
            // Waited out the whole budget: the worker was never started.
            return Err(timeout_error());
        }
        let this = self.clone();
        // The owner enforces the deadline; a caller that goes away never frees the slot.
        let owner = self.inner.tasks.spawn(async move { this.worker_owned(permit, request, data, deadline).await });
        match owner.await {
            Ok(outcome) => outcome,
            Err(_) => Err(unavailable("PDF_WORKER_FAILED", "PDF worker failed")),
        }
    }

    async fn admit(&self, deadline: Instant) -> Result<OwnedSemaphorePermit, PdfDocumentError> {
        if self.inner.closing.load(Ordering::SeqCst) {
            return Err(closed_error());
        }
        match self.inner.slot.clone().try_acquire_owned() {
            Ok(permit) => return Ok(permit),
            Err(tokio::sync::TryAcquireError::Closed) => return Err(closed_error()),
            Err(tokio::sync::TryAcquireError::NoPermits) => {}
        }
        if self.inner.waiting.fetch_add(1, Ordering::SeqCst) >= MAX_WAITING {
            self.inner.waiting.fetch_sub(1, Ordering::SeqCst);
            return Err(unavailable("PDF_BUSY", "PDF processing is busy"));
        }
        let waited = timeout_at(deadline, self.inner.slot.clone().acquire_owned()).await;
        self.inner.waiting.fetch_sub(1, Ordering::SeqCst);
        match waited {
            Ok(Ok(permit)) => Ok(permit),
            Ok(Err(_)) => Err(closed_error()),
            Err(_) => Err(timeout_error()),
        }
    }

    async fn worker_owned(
        &self,
        permit: OwnedSemaphorePermit,
        request: Request,
        data: Vec<u8>,
        deadline: Instant,
    ) -> Result<(serde_json::Value, Vec<u8>), PdfDocumentError> {
        // Released last, after the worker really finished or was killed.
        let _permit = permit;
        let mut guard = self.inner.worker.lock().await;
        if guard.is_none() {
            match WorkerProcess::spawn() {
                Ok(process) => *guard = Some(process),
                Err(error) => {
                    self.inner.failed.store(true, Ordering::SeqCst);
                    *self.inner.last_error.lock().expect("poisoned") = Some(error.to_string());
                    return Err(unavailable("PDF_WORKER_FAILED", "PDF worker failed"));
                }
            }
        }
        let process = guard.as_mut().expect("spawned above");
        match timeout_at(deadline, process.exchange(&request, &data)).await {
            Ok(Ok((response, payload))) => {
                self.inner.failed.store(false, Ordering::SeqCst);
                match response {
                    Response::Ok { value } => Ok((value, payload)),
                    Response::Rejected { code, message, status } => Err(PdfDocumentError { code, message, status }),
                    Response::Failed => {
                        // PDFium could not even load or panicked; the process is still usable.
                        Err(unavailable("PDF_WORKER_FAILED", "PDF worker failed"))
                    }
                }
            }
            Ok(Err(_)) => {
                // The worker died mid-operation: the next request gets a new one.
                self.inner.failed.store(true, Ordering::SeqCst);
                if let Some(process) = guard.take() {
                    process.terminate().await;
                }
                Err(unavailable("PDF_WORKER_FAILED", "PDF worker failed"))
            }
            Err(_) => {
                // Stuck mid-operation: only killing the process frees it.
                self.inner.recycling.store(true, Ordering::SeqCst);
                if let Some(process) = guard.take() {
                    process.terminate().await;
                }
                self.inner.recycling.store(false, Ordering::SeqCst);
                logging::warn("hiresense.ai.pdf", "PDF worker recycled after timeout");
                Err(timeout_error())
            }
        }
    }

    // ---- readiness -----------------------------------------------------------

    /// Why PDF tools cannot serve right now. A worker that was never started is ready:
    /// it is made lazily by the first operation.
    pub fn readiness_error(&self) -> Option<(String, String)> {
        let inner = &self.inner;
        if inner.closing.load(Ordering::SeqCst) {
            return Some(("PDF_UNAVAILABLE".into(), "PDF tools are shutting down".into()));
        }
        if inner.recycling.load(Ordering::SeqCst) {
            return Some(("PDF_WORKER_RECYCLING".into(), "PDF worker is being recycled".into()));
        }
        if inner.failed.load(Ordering::SeqCst) {
            return Some(("PDF_WORKER_FAILED".into(), "PDF worker failed".into()));
        }
        None
    }

    /// `readiness_error`, after a failed worker had the chance to start again: an idle
    /// failed service runs a no-document probe in a fresh worker.
    pub async fn check_ready(&self) -> Option<(String, String)> {
        let error = self.readiness_error();
        if error.is_none() || !self.inner.failed.load(Ordering::SeqCst) || self.inner.slot.available_permits() == 0 {
            return error;
        }
        if let Some(process) = self.inner.worker.lock().await.take() {
            process.terminate().await;
        }
        match self.run(Request::Probe, Vec::new(), Some(Instant::now() + PROBE_BUDGET)).await {
            Ok(_) => {
                self.inner.failed.store(false, Ordering::SeqCst);
                self.readiness_error()
            }
            Err(_) => self.readiness_error(),
        }
    }

    // ---- lifetime ------------------------------------------------------------

    /// Stop admitting work, fail the waiters, wait for the running operation (its own
    /// deadline bounds it), then end the worker process.
    pub async fn aclose(&self) {
        self.inner.closing.store(true, Ordering::SeqCst);
        self.inner.slot.close();
        self.inner.tasks.close();
        self.inner.tasks.wait().await;
        if let Some(mut process) = self.inner.worker.lock().await.take() {
            // Closing stdin ends the worker loop; give it a moment before the kill.
            let _ = process.stdin.shutdown().await;
            drop(process.stdin);
            if timeout_at(Instant::now() + Duration::from_secs(2), process.child.wait()).await.is_err() {
                let _ = process.child.kill().await;
            }
        }
    }
}

fn decode<T: DeserializeOwned>(value: serde_json::Value) -> Result<T, PdfDocumentError> {
    serde_json::from_value(value).map_err(|_| unavailable("PDF_WORKER_FAILED", "PDF worker failed"))
}
