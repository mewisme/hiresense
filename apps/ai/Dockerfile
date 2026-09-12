FROM ghcr.io/astral-sh/uv:0.12.7 AS uv
FROM python:3.14-slim AS runner
ARG AI_TORCH_EXTRA=cpu
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV UV_PROJECT_ENVIRONMENT=/opt/venv
ENV PATH=/opt/venv/bin:$PATH
ENV HF_HOME=/models/huggingface
ENV HUGGINGFACE_HUB_CACHE=/models/huggingface/hub
WORKDIR /app
COPY --from=uv /uv /uvx /bin/
COPY apps/ai/pyproject.toml apps/ai/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --extra "$AI_TORCH_EXTRA"
RUN python -c "import torch; print(f'torch={torch.__version__} cuda_runtime={torch.version.cuda}')"
RUN groupadd --system hiresense && useradd --system --uid 10001 --gid hiresense --home-dir /app hiresense \
  && mkdir -p /models/huggingface \
  && chown -R hiresense:hiresense /app /models
COPY --chown=hiresense:hiresense apps/ai/app ./app
USER hiresense
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
