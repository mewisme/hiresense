//! Deterministic provider for tests and offline development: never loads weights.

use std::sync::atomic::AtomicBool;

use sha2::{Digest, Sha256};

use super::{EmbeddingProvider, EncodeFailure, EncodeParams, ProviderIdentity, ProviderResult};

pub struct FakeEmbeddingProvider;

fn vector(text: &str, task: &str, dimension: usize, normalize: bool) -> Vec<f32> {
    let mut values: Vec<f64> = Vec::with_capacity(dimension + 32);
    let mut counter = 0u32;
    while values.len() < dimension {
        let mut hasher = Sha256::new();
        hasher.update(format!("{task}\0{text}\0{counter}").as_bytes());
        values.extend(hasher.finalize().iter().map(|byte| f64::from(*byte) / 127.5 - 1.0));
        counter += 1;
    }
    values.truncate(dimension);
    if normalize {
        let norm = values.iter().map(|v| v * v).sum::<f64>().sqrt();
        if norm != 0.0 {
            values.iter_mut().for_each(|v| *v /= norm);
        }
    }
    values.into_iter().map(|v| v as f32).collect()
}

impl EmbeddingProvider for FakeEmbeddingProvider {
    fn identity(&self) -> Option<ProviderIdentity> {
        None
    }

    fn encode(
        &self,
        texts: &[String],
        params: &EncodeParams,
        _cancel: &AtomicBool,
    ) -> Result<ProviderResult, EncodeFailure> {
        let vectors = texts
            .iter()
            .map(|text| vector(text, params.task.as_str(), params.output_dimension, params.normalize))
            .collect();
        Ok(ProviderResult { vectors, identity: None })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vectors_are_deterministic_unit_length_and_task_sensitive() {
        let a = vector("hello", "generic", 1024, true);
        assert_eq!(a, vector("hello", "generic", 1024, true));
        assert_ne!(a, vector("hello", "retrieval_query", 1024, true));
        assert_eq!(a.len(), 1024);
        let norm: f32 = a.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-4);
        assert!(vector("hello", "generic", 40, false).iter().all(|v| (-1.0..=1.0).contains(v)));
    }
}
