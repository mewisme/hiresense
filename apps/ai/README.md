# HireSense AI Service

Stateless FastAPI service providing local LLM inference (`/v2/inference/*`), PyMuPDF PDF/OCR tools (`/v2/tools/*`), and local embeddings (`/v2/embeddings*`) for the NestJS backend.

All recruitment prompts, schemas, remote AI providers (`BACKEND_AI_*`), and persistence live in `apps/api`.

For full documentation, see:

- [AI System & Lifecycle](../../docs/AI_SYSTEM.md)
- [HTTP API Reference](../../docs/API.md)
- [Development Guide](../../docs/DEVELOPMENT.md)
- [Testing & QA](../../docs/TESTING.md)
