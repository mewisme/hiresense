//! BERT / XLM-RoBERTa encoder on candle, written for inference throughput:
//! fused Q/K/V projection, attention mask in the activation dtype (half precision works,
//! unlike the stock candle XLM-R which pins an f32 mask), RoBERTa position ids built on the
//! host, one upload per batch.

use candle_core::{D, DType, Device, Module, Result, Tensor};
use candle_nn::{Embedding, LayerNorm, Linear, VarBuilder, embedding, layer_norm, ops::softmax_last_dim};
use serde::Deserialize;

/// Query rows per attention block (bounds the score matrix to heads x block x seq values).
pub const ATTENTION_BLOCK: usize = 1024;

fn default_eps() -> f64 {
    1e-12
}

fn default_act() -> String {
    "gelu".to_owned()
}

#[derive(Debug, Clone, Deserialize)]
pub struct EncoderConfig {
    pub hidden_size: usize,
    pub num_hidden_layers: usize,
    pub num_attention_heads: usize,
    pub intermediate_size: usize,
    #[serde(default = "default_eps")]
    pub layer_norm_eps: f64,
    pub max_position_embeddings: usize,
    pub vocab_size: usize,
    #[serde(default)]
    pub type_vocab_size: usize,
    #[serde(default)]
    pub pad_token_id: Option<u32>,
    #[serde(default = "default_act")]
    pub hidden_act: String,
    #[serde(default)]
    pub model_type: String,
}

impl EncoderConfig {
    pub fn is_roberta(&self) -> bool {
        self.model_type == "xlm-roberta" || self.model_type == "roberta"
    }

    pub fn padding_idx(&self) -> u32 {
        self.pad_token_id.unwrap_or(if self.is_roberta() { 1 } else { 0 })
    }
}

struct Embeddings {
    word: Embedding,
    position: Embedding,
    token_type: Option<Embedding>,
    norm: LayerNorm,
}

struct Layer {
    qkv: Linear,
    attention_out: Linear,
    attention_norm: LayerNorm,
    intermediate: Linear,
    output: Linear,
    output_norm: LayerNorm,
    heads: usize,
    head_dim: usize,
    gelu_tanh: bool,
}

pub struct Encoder {
    embeddings: Embeddings,
    layers: Vec<Layer>,
    cfg: EncoderConfig,
    device: Device,
    dtype: DType,
}

fn load_linear(vb: &VarBuilder, in_dim: usize, out_dim: usize) -> Result<Linear> {
    let weight = vb.get((out_dim, in_dim), "weight")?;
    let bias = vb.get(out_dim, "bias")?;
    Ok(Linear::new(weight, Some(bias)))
}

fn fused_qkv(vb: &VarBuilder, hidden: usize) -> Result<Linear> {
    let (q, k, v) = (vb.pp("query"), vb.pp("key"), vb.pp("value"));
    let weight = Tensor::cat(
        &[q.get((hidden, hidden), "weight")?, k.get((hidden, hidden), "weight")?, v.get((hidden, hidden), "weight")?],
        0,
    )?;
    let bias = Tensor::cat(&[q.get(hidden, "bias")?, k.get(hidden, "bias")?, v.get(hidden, "bias")?], 0)?;
    Ok(Linear::new(weight.contiguous()?, Some(bias)))
}

impl Layer {
    fn attend(&self, q: &Tensor, k_t: &Tensor, v: &Tensor, mask: Option<&Tensor>) -> Result<Tensor> {
        let scores = q.matmul(k_t)?;
        let probs = match mask {
            Some(mask) => softmax_last_dim(&scores.broadcast_add(mask)?)?,
            None => softmax_last_dim(&scores)?,
        };
        probs.matmul(v)
    }

    fn load(vb: VarBuilder, cfg: &EncoderConfig) -> Result<Self> {
        let hidden = cfg.hidden_size;
        let attention = vb.pp("attention");
        Ok(Self {
            qkv: fused_qkv(&attention.pp("self"), hidden)?,
            attention_out: load_linear(&attention.pp("output").pp("dense"), hidden, hidden)?,
            attention_norm: layer_norm(hidden, cfg.layer_norm_eps, attention.pp("output").pp("LayerNorm"))?,
            intermediate: load_linear(&vb.pp("intermediate").pp("dense"), hidden, cfg.intermediate_size)?,
            output: load_linear(&vb.pp("output").pp("dense"), cfg.intermediate_size, hidden)?,
            output_norm: layer_norm(hidden, cfg.layer_norm_eps, vb.pp("output").pp("LayerNorm"))?,
            heads: cfg.num_attention_heads,
            head_dim: hidden / cfg.num_attention_heads,
            gelu_tanh: matches!(cfg.hidden_act.as_str(), "gelu_new" | "gelu_pytorch_tanh" | "gelu_fast"),
        })
    }

    fn forward(&self, x: &Tensor, mask: Option<&Tensor>) -> Result<Tensor> {
        let (batch, seq, hidden) = x.dims3()?;
        let qkv = self.qkv.forward(x)?;
        let split = |index: usize| -> Result<Tensor> {
            qkv.narrow(D::Minus1, index * hidden, hidden)?
                .reshape((batch, seq, self.heads, self.head_dim))?
                .transpose(1, 2)?
                .contiguous()
        };
        let (q, k, v) = (split(0)?, split(1)?, split(2)?);
        let q = (q * (1.0 / (self.head_dim as f64).sqrt()))?;
        let k_t = k.transpose(2, 3)?.contiguous()?;
        // Query rows are processed in blocks so the score matrix never exceeds
        // [batch, heads, ATTENTION_BLOCK, seq]: long inputs stay inside a small, fixed
        // memory budget instead of growing with seq^2.
        let context = if seq <= ATTENTION_BLOCK {
            self.attend(&q, &k_t, &v, mask)?
        } else {
            let mut blocks = Vec::with_capacity(seq.div_ceil(ATTENTION_BLOCK));
            let mut start = 0;
            while start < seq {
                let len = ATTENTION_BLOCK.min(seq - start);
                blocks.push(self.attend(&q.narrow(2, start, len)?, &k_t, &v, mask)?);
                start += len;
            }
            Tensor::cat(&blocks, 2)?
        };
        let context = context.transpose(1, 2)?.contiguous()?.reshape((batch, seq, hidden))?;
        let attended = self.attention_norm.forward(&(self.attention_out.forward(&context)? + x)?)?;
        let inner = self.intermediate.forward(&attended)?;
        let inner = if self.gelu_tanh { inner.gelu()? } else { inner.gelu_erf()? };
        self.output_norm.forward(&(self.output.forward(&inner)? + &attended)?)
    }
}

impl Encoder {
    pub fn load(vb: VarBuilder, cfg: &EncoderConfig) -> Result<Self> {
        let device = vb.device().clone();
        let dtype = vb.dtype();
        let embeddings_vb = vb.pp("embeddings");
        let types = cfg.type_vocab_size.max(1);
        let embeddings = Embeddings {
            word: embedding(cfg.vocab_size, cfg.hidden_size, embeddings_vb.pp("word_embeddings"))?,
            position: embedding(cfg.max_position_embeddings, cfg.hidden_size, embeddings_vb.pp("position_embeddings"))?,
            token_type: embedding(types, cfg.hidden_size, embeddings_vb.pp("token_type_embeddings")).ok(),
            norm: layer_norm(cfg.hidden_size, cfg.layer_norm_eps, embeddings_vb.pp("LayerNorm"))?,
        };
        let layers = (0..cfg.num_hidden_layers)
            .map(|index| Layer::load(vb.pp(format!("encoder.layer.{index}")), cfg))
            .collect::<Result<Vec<_>>>()?;
        Ok(Self { embeddings, layers, cfg: cfg.clone(), device, dtype })
    }

    pub fn device(&self) -> &Device {
        &self.device
    }

    pub fn dtype(&self) -> DType {
        self.dtype
    }

    /// Hidden states `[batch, seq, hidden]` for host-side padded ids and mask rows.
    pub fn forward(&self, ids: &[u32], mask: &[u32], batch: usize, seq: usize) -> Result<Tensor> {
        let device = &self.device;
        let input_ids = Tensor::from_slice(ids, (batch, seq), device)?;

        let positions: Vec<u32> = if self.cfg.is_roberta() {
            // RoBERTa position ids count only real tokens and start after the pad index.
            let pad = self.cfg.padding_idx();
            let mut out = Vec::with_capacity(ids.len());
            for row in 0..batch {
                let mut running = 0u32;
                for col in 0..seq {
                    if ids[row * seq + col] != pad {
                        running += 1;
                        out.push(running + pad);
                    } else {
                        out.push(pad);
                    }
                }
            }
            out
        } else {
            (0..batch).flat_map(|_| 0..seq as u32).collect()
        };
        let position_ids = Tensor::from_slice(&positions, (batch, seq), device)?;

        let mut hidden =
            (self.embeddings.word.forward(&input_ids)? + self.embeddings.position.forward(&position_ids)?)?;
        if let Some(token_type) = &self.embeddings.token_type {
            let zeros = Tensor::zeros((batch, seq), DType::U32, device)?;
            hidden = (hidden + token_type.forward(&zeros)?)?;
        }
        hidden = self.embeddings.norm.forward(&hidden)?;

        // Only padded batches need the additive mask; an unpadded one skips two passes over
        // every score matrix.
        let additive = if mask.contains(&0) {
            let mask_f32: Vec<f32> = mask.iter().map(|m| if *m == 0 { -1e9 } else { 0.0 }).collect();
            Some(Tensor::from_slice(&mask_f32, (batch, 1, 1, seq), device)?.to_dtype(self.dtype)?)
        } else {
            None
        };
        for layer in &self.layers {
            hidden = layer.forward(&hidden, additive.as_ref())?;
        }
        Ok(hidden)
    }
}
