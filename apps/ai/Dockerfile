FROM ghcr.io/astral-sh/uv:0.12.7@sha256:95f2aa1fe59274951cfe9b0cbc7972e879ff1004bc8945d130a32eb0dbd85945 AS uv
FROM python:3.14-slim@sha256:cad9a2c871761c413caa6fdd6441c783451e740a48aaeba60ae62a8b53525ef6 AS runner
ARG INFRA_AI_TORCH_EXTRA=cpu
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV UV_PROJECT_ENVIRONMENT=/opt/venv
ENV PATH=/opt/venv/bin:$PATH
ENV HF_HOME=/models/huggingface
ENV HUGGINGFACE_HUB_CACHE=/models/huggingface/hub
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-vie \
  && rm -rf /var/lib/apt/lists/*
COPY --from=uv /uv /uvx /bin/
COPY apps/ai/pyproject.toml apps/ai/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --extra "$INFRA_AI_TORCH_EXTRA"
ARG INFRA_AI_EMBEDDING_MODEL_BAKE=true
RUN if [ "$INFRA_AI_EMBEDDING_MODEL_BAKE" = "true" ]; then python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-m3', revision='e1f456861c4ba62db1cf7fc31093d04e66b5040f')"; fi
RUN python -c "import torch; print(f'torch={torch.__version__} cuda_runtime={torch.version.cuda}')"
RUN groupadd --system hiresense && useradd --system --uid 10001 --gid hiresense --home-dir /app hiresense \
  && mkdir -p /models/huggingface \
  && chown -R hiresense:hiresense /app /models
COPY --chown=hiresense:hiresense apps/ai/app ./app
USER hiresense
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
