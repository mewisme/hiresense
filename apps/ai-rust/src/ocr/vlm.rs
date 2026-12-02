//! Vision-language OCR with PaddleOCR-VL (ERNIE-4.5-0.3B decoder + NaViT encoder, 109
//! languages incl. Vietnamese) on candle. Dynamic-resolution preprocessing follows the
//! model's `preprocessor_config.json`; decoding is greedy with a cooperative stop and a
//! repetition-loop guard.

use std::{path::PathBuf, sync::Mutex};

use candle_core::{D, DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::paddleocr_vl::{Config, PaddleOCRVLModel};
use image::{RgbImage, imageops::FilterType};
use tokenizers::Tokenizer;

use super::{OcrFailure, OcrPageText, OcrProvider, OcrResult};
use crate::{
    config::OcrSettings,
    device::{resolve_dtype, select_device},
    hub,
    llm::GenerationStop,
    logging,
};

const LOGGER: &str = "hiresense.ai.ocr";
/// Downscale if an image is exceptionally large: bounds resize cost, keeps text legible.
const MAX_DIMENSION: u32 = 1800;
const PATCH_SIZE: usize = 14;
const SPATIAL_MERGE: usize = 2;
const FACTOR: usize = PATCH_SIZE * SPATIAL_MERGE;
// From the model's preprocessor_config.json.
const MIN_PIXELS: usize = 147_384;
const MAX_PIXELS: usize = 2_822_400;
const MAX_NEW_TOKENS: usize = 2048;
const TASK_PROMPT: &str = "OCR:";

pub struct VisionVlmOcrProvider {
    model: Mutex<PaddleOCRVLModel>,
    tokenizer: Tokenizer,
    device: Device,
    dtype: DType,
    image_token_id: u32,
    vision_start_token_id: u32,
    vision_end_token_id: u32,
    bos_token_id: u32,
    eos_token_id: u32,
}

/// Rounds both sides to a multiple of `factor` inside `[min_pixels, max_pixels]`.
pub fn smart_resize(
    height: usize,
    width: usize,
    factor: usize,
    min_pixels: usize,
    max_pixels: usize,
) -> Option<(usize, usize)> {
    let (mut h, mut w) = (height, width);
    if h == 0 || w == 0 {
        return None;
    }
    if h < factor {
        w = (w * factor + h / 2) / h;
        h = factor;
    }
    if w < factor {
        h = (h * factor + w / 2) / w;
        w = factor;
    }
    let aspect = if h > w { h as f64 / w as f64 } else { w as f64 / h as f64 };
    if aspect > 200.0 {
        return None;
    }
    let mut h_bar = ((h + factor / 2) / factor) * factor;
    let mut w_bar = ((w + factor / 2) / factor) * factor;
    if h_bar * w_bar > max_pixels {
        let beta = ((h * w) as f64 / max_pixels as f64).sqrt();
        h_bar = ((h as f64 / beta / factor as f64).floor() as usize) * factor;
        w_bar = ((w as f64 / beta / factor as f64).floor() as usize) * factor;
    } else if h_bar * w_bar < min_pixels {
        let beta = (min_pixels as f64 / (h * w) as f64).sqrt();
        h_bar = ((h as f64 * beta / factor as f64).ceil() as usize) * factor;
        w_bar = ((w as f64 * beta / factor as f64).ceil() as usize) * factor;
    }
    Some((h_bar.max(factor), w_bar.max(factor)))
}

/// True when the tail of `tokens` is a short block repeated many times: a decoding loop.
pub fn is_repetition_loop(tokens: &[u32]) -> bool {
    const REPEATS: usize = 8;
    for block in 1..=24usize {
        let span = block * REPEATS;
        if tokens.len() < span {
            continue;
        }
        let tail = &tokens[tokens.len() - span..];
        if tail.chunks(block).all(|chunk| chunk == &tail[..block]) {
            return true;
        }
    }
    false
}

impl VisionVlmOcrProvider {
    pub fn load(settings: &OcrSettings) -> Result<Self, String> {
        let cache = PathBuf::from(&settings.model_cache_dir);
        let snapshot = hub::fetch(&cache, &settings.vision_model, None, &["config.json", "tokenizer.json"], &[])
            .map_err(|e| e.to_string())?;
        let weights =
            hub::fetch_weights(&cache, &settings.vision_model, Some(&snapshot.revision)).map_err(|e| e.to_string())?;
        let raw = std::fs::read(snapshot.dir.join("config.json")).map_err(|e| e.to_string())?;
        let config: Config = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        let tokenizer = Tokenizer::from_file(snapshot.dir.join("tokenizer.json")).map_err(|e| e.to_string())?;
        let eos_token_id = ["</s>", "<|end_of_sentence|>", "<|endoftext|>"]
            .into_iter()
            .find_map(|token| tokenizer.token_to_id(token))
            .unwrap_or(2);
        let bos_token_id = tokenizer.token_to_id("<|begin_of_sentence|>").unwrap_or(1);

        let selected = select_device(&settings.vision_device, LOGGER);
        let on_cuda = selected.name == "cuda";
        let dtype = resolve_dtype(&settings.vision_dtype, on_cuda, DType::BF16);
        let build = |device: &Device, dtype: DType| -> candle_core::Result<PaddleOCRVLModel> {
            // SAFETY: snapshot files are immutable hub-cache blobs for the process lifetime.
            let vb = if weights.safetensors {
                unsafe { VarBuilder::from_mmaped_safetensors(&weights.paths, dtype, device)? }
            } else {
                VarBuilder::from_pth(&weights.paths[0], dtype, device)?
            };
            PaddleOCRVLModel::new(&config, vb)
        };
        let (model, device, dtype) = match build(&selected.device, dtype) {
            Ok(model) => (model, selected.device.clone(), dtype),
            Err(error) if on_cuda => {
                logging::warn(LOGGER, &format!("Failed to load Vision VLM on CUDA ({error}); falling back to CPU"));
                let model = build(&Device::Cpu, DType::F32).map_err(|e| e.to_string())?;
                (model, Device::Cpu, DType::F32)
            }
            Err(error) => return Err(error.to_string()),
        };
        logging::info(
            LOGGER,
            &format!("Loaded Vision VLM {} on {}", settings.vision_model, if on_cuda { "CUDA" } else { "CPU" }),
        );
        Ok(Self {
            model: Mutex::new(model),
            tokenizer,
            device,
            dtype,
            image_token_id: config.image_token_id,
            vision_start_token_id: config.vision_start_token_id,
            vision_end_token_id: config.vision_end_token_id,
            bos_token_id,
            eos_token_id,
        })
    }

    fn preprocess(&self, png: &[u8]) -> Result<(Tensor, Tensor, usize), OcrFailure> {
        let failed = || OcrFailure::Failed { kind: "ValueError" };
        let decoded = image::load_from_memory(png).map_err(|_| failed())?.to_rgb8();
        let decoded = if decoded.width().max(decoded.height()) > MAX_DIMENSION {
            let scale = f64::from(MAX_DIMENSION) / f64::from(decoded.width().max(decoded.height()));
            let (w, h) = (
                (f64::from(decoded.width()) * scale).round().max(1.0) as u32,
                (f64::from(decoded.height()) * scale).round().max(1.0) as u32,
            );
            image::imageops::resize(&decoded, w, h, FilterType::Lanczos3)
        } else {
            decoded
        };
        let (height, width) = (decoded.height() as usize, decoded.width() as usize);
        let (new_height, new_width) = smart_resize(height, width, FACTOR, MIN_PIXELS, MAX_PIXELS).ok_or_else(failed)?;
        let resized: RgbImage = if (new_height, new_width) == (height, width) {
            decoded
        } else {
            image::imageops::resize(&decoded, new_width as u32, new_height as u32, FilterType::CatmullRom)
        };
        // Planar CHW in [-1, 1] (the processor's effective normalisation).
        let plane = new_height * new_width;
        let mut values = vec![0f32; 3 * plane];
        for (index, pixel) in resized.pixels().enumerate() {
            for channel in 0..3 {
                values[channel * plane + index] = f32::from(pixel[channel]) / 255.0 * 2.0 - 1.0;
            }
        }
        let pixel_values = Tensor::from_vec(values, (1, 3, new_height, new_width), &self.device)
            .and_then(|t| t.to_dtype(self.dtype))
            .map_err(|_| failed())?;
        let (h_patches, w_patches) = ((new_height / PATCH_SIZE) as u32, (new_width / PATCH_SIZE) as u32);
        let grid = Tensor::new(&[[1u32, h_patches, w_patches]], &self.device).map_err(|_| failed())?;
        let image_tokens = (h_patches as usize / SPATIAL_MERGE) * (w_patches as usize / SPATIAL_MERGE);
        Ok((pixel_values, grid, image_tokens))
    }

    fn prompt_ids(&self, image_tokens: usize) -> Result<Vec<u32>, OcrFailure> {
        let encode = |text: &str| -> Result<Vec<u32>, OcrFailure> {
            self.tokenizer
                .encode(text, false)
                .map(|e| e.get_ids().to_vec())
                .map_err(|_| OcrFailure::Failed { kind: "ValueError" })
        };
        // <BOS> "User: " <IMAGE_START> <IMAGE_PLACEHOLDER>*N <IMAGE_END> "OCR:" "\nAssistant: "
        let mut ids = vec![self.bos_token_id];
        ids.extend(encode("User: ")?);
        ids.push(self.vision_start_token_id);
        ids.extend(std::iter::repeat_n(self.image_token_id, image_tokens));
        ids.push(self.vision_end_token_id);
        ids.extend(encode(TASK_PROMPT)?);
        ids.extend(encode("\nAssistant: ")?);
        Ok(ids)
    }

    fn read(&self, model: &mut PaddleOCRVLModel, png: &[u8], stop: &GenerationStop) -> Result<String, OcrFailure> {
        let failed = || OcrFailure::Failed { kind: "RuntimeError" };
        let (pixel_values, grid, image_tokens) = self.preprocess(png)?;
        let ids = self.prompt_ids(image_tokens)?;
        let prompt_len = ids.len();
        if stop.check().is_some() {
            return Err(OcrFailure::Interrupted);
        }
        model.clear_kv_cache();
        let input = Tensor::new(ids.as_slice(), &self.device).and_then(|t| t.unsqueeze(0)).map_err(|_| failed())?;
        let pick = |logits: &Tensor| -> Result<u32, OcrFailure> {
            logits
                .argmax(D::Minus1)
                .and_then(|t| t.to_dtype(DType::U32))
                .and_then(|t| t.flatten_all())
                .and_then(|t| t.to_vec1::<u32>())
                .map_err(|_| failed())?
                .first()
                .copied()
                .ok_or_else(failed)
        };

        let logits = model.forward(&input, Some(&pixel_values), Some(&grid), 0).map_err(|_| failed())?;
        let mut token = pick(&logits)?;
        let mut generated: Vec<u32> = Vec::new();
        let mut offset = prompt_len;
        loop {
            if token == self.eos_token_id {
                break;
            }
            generated.push(token);
            if generated.len() >= MAX_NEW_TOKENS || is_repetition_loop(&generated) {
                break;
            }
            // A stop ends generation on any token: the partial text is never a result.
            if stop.check().is_some() {
                return Err(OcrFailure::Interrupted);
            }
            let next = Tensor::new(&[token], &self.device).and_then(|t| t.unsqueeze(0)).map_err(|_| failed())?;
            let logits = model.forward(&next, None, None, offset).map_err(|_| failed())?;
            offset += 1;
            token = pick(&logits)?;
        }
        model.clear_kv_cache();
        if stop.check().is_some() {
            return Err(OcrFailure::Interrupted);
        }
        let text = self.tokenizer.decode(&generated, true).map_err(|_| failed())?;
        Ok(text.trim().to_owned())
    }
}

impl OcrProvider for VisionVlmOcrProvider {
    fn extract_text(&self, images: &[Vec<u8>], stop: &GenerationStop) -> Result<OcrResult, OcrFailure> {
        let mut model = self.model.lock().map_err(|_| OcrFailure::Failed { kind: "RuntimeError" })?;
        let mut texts = Vec::with_capacity(images.len());
        for png in images {
            if stop.check().is_some() {
                return Err(OcrFailure::Interrupted);
            }
            texts.push(self.read(&mut model, png, stop)?);
        }
        let text = texts.iter().filter(|t| !t.is_empty()).cloned().collect::<Vec<_>>().join("\n\n").trim().to_owned();
        let pages = texts.into_iter().enumerate().map(|(i, text)| OcrPageText { page: i as u32 + 1, text }).collect();
        Ok(OcrResult { text, provider: "vision_vlm".into(), warnings: Vec::new(), pages })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smart_resize_rounds_to_the_factor_and_respects_pixel_bounds() {
        let (h, w) = smart_resize(1000, 700, 28, MIN_PIXELS, MAX_PIXELS).unwrap();
        assert_eq!((h % 28, w % 28), (0, 0));
        assert!(h * w <= MAX_PIXELS && h * w >= MIN_PIXELS);
        let (h, w) = smart_resize(4000, 3000, 28, MIN_PIXELS, MAX_PIXELS).unwrap();
        assert!(h * w <= MAX_PIXELS, "{h}x{w}");
        let (h, w) = smart_resize(100, 100, 28, MIN_PIXELS, MAX_PIXELS).unwrap();
        assert!(h * w >= MIN_PIXELS, "{h}x{w}");
        assert!(smart_resize(10, 5000, 28, MIN_PIXELS, MAX_PIXELS).is_none(), "aspect ratio above 200");
        assert!(smart_resize(0, 10, 28, MIN_PIXELS, MAX_PIXELS).is_none());
    }

    #[test]
    fn repetition_loops_are_detected_but_normal_text_is_not() {
        let looped: Vec<u32> = (0..10).chain([7, 8, 9].repeat(10)).collect();
        assert!(is_repetition_loop(&looped));
        assert!(is_repetition_loop(&[5; 8]));
        let varied: Vec<u32> = (0..200).collect();
        assert!(!is_repetition_loop(&varied));
        assert!(!is_repetition_loop(&[1, 2, 3, 1, 2, 3, 1, 2, 3]));
    }
}
