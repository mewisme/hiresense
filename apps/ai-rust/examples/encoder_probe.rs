//! Developer probe: times the real encoder on the cached bge-m3 (not part of the service).
use std::time::Instant;

use candle_core::{DType, Device};
use candle_nn::VarBuilder;
use hiresense_ai::embeddings::encoder::{Encoder, EncoderConfig};

fn main() -> anyhow::Result<()> {
    let dir = std::path::PathBuf::from(
        "I:/Project/workspaces/hiresense/apps/ai/.cache/huggingface/models--BAAI--bge-m3/snapshots/e1f456861c4ba62db1cf7fc31093d04e66b5040f",
    );
    let config: EncoderConfig = serde_json::from_slice(&std::fs::read(dir.join("config.json"))?)?;
    let device = Device::new_cuda(0)?;
    let t = Instant::now();
    let vb = unsafe {
        VarBuilder::from_mmaped_safetensors(
            &[std::path::PathBuf::from(
                "I:/Project/workspaces/hiresense/apps/ai/.cache/huggingface/models--BAAI--bge-m3/snapshots/9a0624b896d81da7492a910ffa53731274b6cf3d/model.safetensors",
            )],
            DType::F16,
            &device,
        )?
    };
    let encoder = Encoder::load(vb, &config)?;
    device.synchronize()?;
    println!("load {:.0}ms", t.elapsed().as_secs_f64() * 1000.0);
    for s in [16usize, 17, 128, 129, 500, 501, 500, 2000, 5800, 5800] {
        let ids: Vec<u32> = (0..s as u32).map(|i| 5 + i % 1000).collect();
        let mask = vec![1u32; s];
        device.synchronize()?;
        let t = Instant::now();
        let out = encoder.forward(&ids, &mask, 1, s)?;
        let launch = t.elapsed().as_secs_f64() * 1000.0;
        device.synchronize()?;
        let total = t.elapsed().as_secs_f64() * 1000.0;
        println!("s={s}: launch {launch:.1}ms total {total:.1}ms shape {:?}", out.dims());
    }
    Ok(())
}
