//! Device and dtype selection shared by every candle-backed runtime. CUDA is preferred
//! (`cuda`/`auto`); an unavailable or failing GPU falls back to CPU with float32, the
//! same policy as the Python service.

use candle_core::{DType, Device};

use crate::logging;

pub struct Selected {
    pub device: Device,
    pub name: &'static str,
}

pub fn cuda_compiled() -> bool {
    cfg!(feature = "cuda")
}

pub fn select_device(requested: &str, logger: &str) -> Selected {
    if matches!(requested, "cuda" | "auto") {
        if !cuda_compiled() {
            logging::warn(logger, "CUDA requested but this build has no CUDA support; using CPU");
        } else {
            match Device::new_cuda(0) {
                Ok(device) => return Selected { device, name: "cuda" },
                Err(_) => logging::warn(logger, "CUDA requested but unavailable; falling back to CPU"),
            }
        }
    }
    Selected { device: Device::Cpu, name: "cpu" }
}

/// Explicit dtype names win on CUDA; half precision is never used on CPU.
pub fn resolve_dtype(requested: &str, on_cuda: bool, auto: DType) -> DType {
    let explicit = match requested {
        "float32" => Some(DType::F32),
        "float16" => Some(DType::F16),
        "bfloat16" => Some(DType::BF16),
        _ => None,
    };
    match (explicit, on_cuda) {
        (_, false) => DType::F32,
        (Some(dtype), true) => dtype,
        (None, true) => auto,
    }
}

pub fn dtype_name(dtype: DType) -> &'static str {
    match dtype {
        DType::F16 => "float16",
        DType::BF16 => "bfloat16",
        DType::F32 => "float32",
        DType::F64 => "float64",
        DType::U8 => "uint8",
        DType::U32 => "uint32",
        DType::I64 => "int64",
        _ => "unknown",
    }
}

/// A failure that justifies re-running the work on CPU.
pub fn is_cuda_failure(message: &str) -> bool {
    let lowered = message.to_lowercase();
    lowered.contains("cuda") || lowered.contains("out of memory") || lowered.contains("cublas")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn half_precision_is_never_used_on_cpu() {
        assert_eq!(resolve_dtype("float16", false, DType::F16), DType::F32);
        assert_eq!(resolve_dtype("bfloat16", true, DType::F16), DType::BF16);
        assert_eq!(resolve_dtype("auto", true, DType::F16), DType::F16);
        assert_eq!(resolve_dtype("auto", false, DType::F16), DType::F32);
    }

    #[test]
    fn cuda_failures_are_recognised() {
        assert!(is_cuda_failure("CUDA_ERROR_OUT_OF_MEMORY"));
        assert!(is_cuda_failure("DriverError(CUDA_ERROR_...)"));
        assert!(!is_cuda_failure("shape mismatch"));
    }
}
