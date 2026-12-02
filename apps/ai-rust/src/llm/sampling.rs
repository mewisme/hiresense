//! Logit post-processing with the semantics of Transformers' `generate`: repetition
//! penalty over everything seen, constraint mask, temperature, top-k, top-p, then a
//! greedy pick (temperature 0) or a multinomial draw.

use std::{
    collections::HashSet,
    time::{SystemTime, UNIX_EPOCH},
};

pub const NEG_INF: f32 = f32::NEG_INFINITY;

/// HF `RepetitionPenaltyLogitsProcessor`: seen tokens are penalised multiplicatively.
pub fn apply_repetition_penalty(logits: &mut [f32], seen: &HashSet<u32>, penalty: f32) {
    if (penalty - 1.0).abs() < f32::EPSILON {
        return;
    }
    for token in seen {
        if let Some(score) = logits.get_mut(*token as usize) {
            *score = if *score < 0.0 { *score * penalty } else { *score / penalty };
        }
    }
}

pub struct SplitMix64(u64);

impl SplitMix64 {
    pub fn from_entropy() -> Self {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
        Self(nanos ^ 0x9E37_79B9_7F4A_7C15 ^ u64::from(std::process::id()))
    }

    pub fn seeded(seed: u64) -> Self {
        Self(seed)
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform in `[0, 1)`.
    pub fn next_f32(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32) / (1u64 << 24) as f32
    }
}

pub struct Sampler {
    pub temperature: f32,
    pub top_k: usize,
    pub top_p: f32,
    rng: SplitMix64,
}

impl Sampler {
    pub fn new(temperature: f32, top_k: usize, top_p: f32, rng: SplitMix64) -> Self {
        Self { temperature, top_k, top_p, rng }
    }

    /// `logits` may contain `-inf` (masked tokens) and is modified in place.
    pub fn sample(&mut self, logits: &mut [f32]) -> Option<u32> {
        if self.temperature <= 0.0 {
            return argmax(logits);
        }
        let inverse = 1.0 / self.temperature;
        logits.iter_mut().for_each(|l| *l *= inverse);

        let mut candidates: Vec<(u32, f32)> =
            logits.iter().enumerate().filter(|(_, l)| l.is_finite()).map(|(i, l)| (i as u32, *l)).collect();
        if candidates.is_empty() {
            return None;
        }
        if self.top_k > 0 && candidates.len() > self.top_k {
            candidates.select_nth_unstable_by(self.top_k - 1, |a, b| b.1.total_cmp(&a.1));
            candidates.truncate(self.top_k);
        }
        candidates.sort_unstable_by(|a, b| b.1.total_cmp(&a.1));
        let max = candidates[0].1;
        let mut weights: Vec<f32> = candidates.iter().map(|(_, l)| (l - max).exp()).collect();
        let total: f32 = weights.iter().sum();
        weights.iter_mut().for_each(|w| *w /= total);

        if self.top_p > 0.0 && self.top_p < 1.0 {
            let mut cumulative = 0.0;
            let mut keep = weights.len();
            for (index, weight) in weights.iter().enumerate() {
                cumulative += weight;
                if cumulative >= self.top_p {
                    keep = index + 1;
                    break;
                }
            }
            weights.truncate(keep);
            candidates.truncate(keep);
            let kept: f32 = weights.iter().sum();
            weights.iter_mut().for_each(|w| *w /= kept);
        }

        let mut draw = self.rng.next_f32();
        for (candidate, weight) in candidates.iter().zip(&weights) {
            if draw < *weight {
                return Some(candidate.0);
            }
            draw -= weight;
        }
        candidates.last().map(|c| c.0)
    }
}

pub fn argmax(logits: &[f32]) -> Option<u32> {
    let mut best: Option<(usize, f32)> = None;
    for (index, value) in logits.iter().enumerate() {
        if value.is_finite() && best.is_none_or(|(_, b)| *value > b) {
            best = Some((index, *value));
        }
    }
    best.map(|(index, _)| index as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repetition_penalty_shrinks_positive_and_grows_negative_scores() {
        let mut logits = vec![2.0, -2.0, 1.0];
        apply_repetition_penalty(&mut logits, &HashSet::from([0, 1]), 2.0);
        assert_eq!(logits, vec![1.0, -4.0, 1.0]);
        let mut untouched = vec![2.0];
        apply_repetition_penalty(&mut untouched, &HashSet::from([0]), 1.0);
        assert_eq!(untouched, vec![2.0]);
    }

    #[test]
    fn greedy_ignores_masked_tokens_and_returns_none_when_all_masked() {
        let mut sampler = Sampler::new(0.0, 0, 1.0, SplitMix64::seeded(1));
        assert_eq!(sampler.sample(&mut [NEG_INF, 0.5, 0.9, NEG_INF]), Some(2));
        assert_eq!(sampler.sample(&mut [NEG_INF, NEG_INF]), None);
    }

    #[test]
    fn sampling_never_picks_masked_tokens_and_respects_top_k() {
        let mut sampler = Sampler::new(1.0, 2, 1.0, SplitMix64::seeded(7));
        for _ in 0..200 {
            let mut logits = vec![NEG_INF, 5.0, 4.9, 4.8, 4.7];
            let token = sampler.sample(&mut logits).unwrap();
            assert!(token == 1 || token == 2, "top-2 only, got {token}");
        }
    }

    #[test]
    fn top_p_truncates_the_tail() {
        let mut sampler = Sampler::new(1.0, 0, 0.5, SplitMix64::seeded(3));
        for _ in 0..200 {
            let mut logits = vec![10.0, 0.0, 0.0, 0.0];
            assert_eq!(sampler.sample(&mut logits), Some(0));
        }
    }

    #[test]
    fn draws_follow_the_distribution() {
        let mut sampler = Sampler::new(1.0, 0, 1.0, SplitMix64::seeded(11));
        let mut hits = 0;
        for _ in 0..2000 {
            let mut logits = vec![(0.75f32).ln(), (0.25f32).ln()];
            if sampler.sample(&mut logits) == Some(0) {
                hits += 1;
            }
        }
        assert!((1350..1650).contains(&hits), "expected ~1500, got {hits}");
    }
}
