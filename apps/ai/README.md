# HireSense AI Service

FastAPI service for CV parsing, job-description parsing, and CV–JD matching. Called by the NestJS API (`AI_SERVICE_URL`), which owns persistence — this service stays stateless.

## Stack

- Python 3.14, managed with [uv](https://docs.astral.sh/uv/)
- FastAPI + Pydantic
- Sentence Transformers + PyTorch for local/self-hosted multilingual embeddings

## Layout

```text
app/
├── main.py         # FastAPI app, /health endpoint
├── api/            # HTTP routes
├── parsers/        # CV / JD text extraction and structured parsing
├── matching/       # scoring engine (skill / experience / education)
└── embeddings/     # embedding adapters for the semantic phase
```

## Commands

```bash
uv sync                                              # install dependencies
uv run uvicorn app.main:app --reload --port 8000     # dev server on http://localhost:8000
pnpm test                                            # deterministic tests, no real model download
pnpm profile:embedding                               # real configured-model profile
```

## Embeddings

The runtime is disabled by default. `BAAI/bge-m3` is the primary production profile and is pinned to a specific model revision. The public `jinaai/jina-embeddings-v3` profile requires `EMBEDDING_ALLOW_RESTRICTED_LICENSE=true` in addition to its required remote-code setting.

Important settings:

```text
EMBEDDING_ENABLED=true
EMBEDDING_EAGER_LOAD=true
EMBEDDING_MODEL=BAAI/bge-m3
EMBEDDING_DEVICE=cpu|cuda|auto
EMBEDDING_DTYPE=float32|float16|bfloat16|auto
EMBEDDING_BATCH_SIZE=8
EMBEDDING_MAX_LENGTH=8192
EMBEDDING_OUTPUT_DIMENSION=1024
```

Windows development resolves the CPU PyTorch 2.13 wheel. Linux production resolves the CUDA 13.2 PyTorch 2.13 wheel from the official PyTorch index; the same Linux image can still run with `EMBEDDING_DEVICE=cpu` as a degraded fallback. `compose.gpu.yaml` requests the NVIDIA GPU and defaults to eager CUDA/float16 loading.

Real-model integration is opt-in so ordinary CI never downloads model weights:

```powershell
$env:HIRESENSE_REAL_MODEL_TESTS='1'
$env:EMBEDDING_DEVICE='cpu'
$env:EMBEDDING_MAX_LENGTH='512'
pnpm test:embedding:real
pnpm profile:embedding -- --repeats 3 --batch-items 8
```

The embedding runtime resolves the pinned model revision from local Hugging Face cache first. Only a missing snapshot is downloaded; later starts load that local snapshot without contacting the Hub. The Hugging Face cache is mounted at `/models` in production Compose so container recreation does not require re-downloading model weights.

Every AI result is produced by a versioned pipeline (see `ai_pipeline_versions` in [`../../docs/DATABASE.md`](../../docs/DATABASE.md)) so outputs stay reproducible per CV version, JD version, and pipeline version.
