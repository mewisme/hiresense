# @hiresense/ai-rust

Rust implementation of the HireSense local AI service (same `/v2` contract as `apps/ai`), configured by the
root `config.yml`. See [docs/AI_RUST.md](../../docs/AI_RUST.md) for configuration, commands, design and the
differences from the Python service.

```sh
pnpm --filter @hiresense/ai-rust pdfium   # once: downloads the PDFium library
pnpm dev:ai-rust                          # CUDA build, settings from config.yml
```
