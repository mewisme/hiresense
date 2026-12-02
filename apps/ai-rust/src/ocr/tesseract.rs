//! Local Tesseract through its command line. Pages are read by several short-lived
//! processes in parallel (one OpenMP thread each), every one killed at the deadline.

use std::{
    io::{Read, Write},
    process::{Command, Stdio},
    sync::atomic::{AtomicUsize, Ordering},
    thread,
    time::Duration,
};

use super::{OcrFailure, OcrPageText, OcrProvider, OcrResult};
use crate::{config::OcrSettings, llm::GenerationStop, logging};

pub const OCR_LANGUAGES: [&str; 2] = ["vie", "eng"];
const POLL: Duration = Duration::from_millis(15);
const MAX_PARALLEL_PAGES: usize = 4;

pub struct TesseractOcrProvider {
    command: String,
}

fn run_capture(command: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(command).args(args).stdin(Stdio::null()).output().ok()?;
    if !output.status.success() {
        return None;
    }
    // `--list-langs` prints to stdout, `--version` historically to stderr.
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Some(text)
}

impl TesseractOcrProvider {
    pub fn load(settings: &OcrSettings) -> Result<Self, String> {
        let command = settings.tesseract_cmd.clone().unwrap_or_else(|| "tesseract".to_owned());
        let version = run_capture(&command, &["--version"]).ok_or("Lightweight OCR requires the Tesseract binary")?;
        let languages =
            run_capture(&command, &["--list-langs"]).ok_or("Lightweight OCR requires the Tesseract binary")?;
        let missing: Vec<&str> = OCR_LANGUAGES
            .into_iter()
            .filter(|language| !languages.lines().any(|line| line.trim() == *language))
            .collect();
        if !missing.is_empty() {
            return Err(format!("Lightweight OCR requires Tesseract language data: {}", missing.join(", ")));
        }
        logging::info(
            "hiresense.ai.ocr",
            &format!("Lightweight OCR loaded Tesseract ({})", version.lines().next().unwrap_or("")),
        );
        Ok(Self { command })
    }

    fn read_page(&self, png: &[u8], stop: &GenerationStop, single_thread: bool) -> Result<String, OcrFailure> {
        if stop.check().is_some() {
            return Err(OcrFailure::Interrupted);
        }
        let mut command = Command::new(&self.command);
        command
            .args(["stdin", "stdout", "-l", &OCR_LANGUAGES.join("+")])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if single_thread {
            command.env("OMP_THREAD_LIMIT", "1");
        }
        let mut child = command.spawn().map_err(|_| OcrFailure::Failed { kind: "OSError" })?;
        let mut stdin = child.stdin.take().ok_or(OcrFailure::Failed { kind: "OSError" })?;
        let mut stdout = child.stdout.take().ok_or(OcrFailure::Failed { kind: "OSError" })?;
        let image = png.to_vec();
        let writer = thread::spawn(move || {
            let _ = stdin.write_all(&image);
        });
        let reader = thread::spawn(move || {
            let mut text = Vec::new();
            let _ = stdout.read_to_end(&mut text);
            text
        });
        let status = loop {
            if stop.check().is_some() {
                let _ = child.kill();
                let _ = child.wait();
                let _ = writer.join();
                let _ = reader.join();
                return Err(OcrFailure::Interrupted);
            }
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => thread::sleep(POLL),
                Err(_) => return Err(OcrFailure::Failed { kind: "OSError" }),
            }
        };
        let _ = writer.join();
        let text = reader.join().map_err(|_| OcrFailure::Failed { kind: "OSError" })?;
        if !status.success() {
            // A deadline/cancel stop ends the document; an engine error is a provider failure.
            if stop.check().is_some() {
                return Err(OcrFailure::Interrupted);
            }
            return Err(OcrFailure::Failed { kind: "TesseractError" });
        }
        Ok(String::from_utf8_lossy(&text).trim().to_owned())
    }
}

impl OcrProvider for TesseractOcrProvider {
    fn extract_text(&self, images: &[Vec<u8>], stop: &GenerationStop) -> Result<OcrResult, OcrFailure> {
        let workers = thread::available_parallelism()
            .map_or(1, |n| (n.get() / 2).max(1))
            .min(MAX_PARALLEL_PAGES)
            .min(images.len().max(1));
        let single_thread = workers > 1;
        let next = AtomicUsize::new(0);
        let mut slots: Vec<Option<Result<String, OcrFailure>>> = (0..images.len()).map(|_| None).collect();

        thread::scope(|scope| {
            let (sender, receiver) = std::sync::mpsc::channel::<(usize, Result<String, OcrFailure>)>();
            for _ in 0..workers {
                let sender = sender.clone();
                let next = &next;
                scope.spawn(move || {
                    loop {
                        let index = next.fetch_add(1, Ordering::SeqCst);
                        let Some(image) = images.get(index) else { break };
                        let outcome = self.read_page(image, stop, single_thread);
                        let failed = outcome.is_err();
                        if sender.send((index, outcome)).is_err() || failed {
                            break;
                        }
                    }
                });
            }
            drop(sender);
            for (index, outcome) in receiver {
                slots[index] = Some(outcome);
            }
        });

        let mut texts = Vec::with_capacity(images.len());
        for slot in slots {
            match slot {
                Some(Ok(text)) => texts.push(text),
                Some(Err(failure)) => return Err(failure),
                // A worker stopped early after a failure elsewhere.
                None => return Err(OcrFailure::Failed { kind: "TesseractError" }),
            }
        }
        let text = texts.iter().filter(|t| !t.is_empty()).cloned().collect::<Vec<_>>().join("\n\n").trim().to_owned();
        let pages = texts.into_iter().enumerate().map(|(i, text)| OcrPageText { page: i as u32 + 1, text }).collect();
        Ok(OcrResult { text, provider: "tesseract".into(), warnings: Vec::new(), pages })
    }
}
