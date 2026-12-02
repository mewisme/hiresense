# Targets: runner-cpu (default, last stage) and runner-cuda.
#   docker build -f apps/ai-rust/Dockerfile -t hiresense-ai-rust .
#   docker build -f apps/ai-rust/Dockerfile --target runner-cuda -t hiresense-ai-rust:cuda .
FROM rust:1.100-slim-bookworm@sha256:e7e97f5b70b6b2ddad4aa07a235d2cf56863618ea254483aebf9e93fbac6f3bc AS toolchain

FROM toolchain AS builder-cpu
RUN apt-get update \
  && apt-get install -y --no-install-recommends build-essential pkg-config \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
# Dependencies first, so a source change does not rebuild them.
COPY apps/ai-rust/Cargo.toml apps/ai-rust/Cargo.lock apps/ai-rust/rustfmt.toml ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && echo '' > src/lib.rs \
  && cargo build --release --locked \
  && rm -rf src target/release/hiresense-ai* target/release/deps/hiresense_ai* target/release/.fingerprint/hiresense-ai*
COPY apps/ai-rust/src ./src
# Copied files can be older than the placeholder build; force the real sources to rebuild.
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

FROM nvidia/cuda:13.0.2-devel-ubuntu24.04@sha256:5dc1bca23d05bd37b011be68ec470c03b403a5da07ec3a86e41af9470e9d0cc6 AS builder-cuda
# The kernels are compiled to PTX for this architecture and JIT-compiled by the driver on newer GPUs.
ARG CUDA_COMPUTE_CAP=80
ENV CUDA_COMPUTE_CAP=${CUDA_COMPUTE_CAP}
ENV RUSTUP_HOME=/usr/local/rustup
ENV CARGO_HOME=/usr/local/cargo
ENV PATH=/usr/local/cargo/bin:$PATH
COPY --from=toolchain /usr/local/rustup /usr/local/rustup
COPY --from=toolchain /usr/local/cargo /usr/local/cargo
RUN apt-get update \
  && apt-get install -y --no-install-recommends build-essential pkg-config \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY apps/ai-rust/Cargo.toml apps/ai-rust/Cargo.lock apps/ai-rust/rustfmt.toml ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && echo '' > src/lib.rs \
  && cargo build --release --locked --features cuda \
  && rm -rf src target/release/hiresense-ai* target/release/deps/hiresense_ai* target/release/.fingerprint/hiresense-ai*
COPY apps/ai-rust/src ./src
RUN touch src/main.rs src/lib.rs && cargo build --release --locked --features cuda

FROM nvidia/cuda:13.0.2-runtime-ubuntu24.04@sha256:6a0e31b59e70890446f2c17356d6efc0d54260090a8c63d6ca7c2ad049db95d2 AS runner-cuda
ARG PDFIUM_TAG=chromium%2F8193
ARG PDFIUM_SHA256=36c4e0662cd8189e43a67632dc39ed895ff80d68d51213058f17cc2d186845d3
ENV HF_HOME=/models/huggingface
ENV AI_PDFIUM_LIBRARY_PATH=/opt/pdfium/lib
ENV AI_HOST=0.0.0.0
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl tesseract-ocr tesseract-ocr-eng tesseract-ocr-vie \
  && mkdir -p /opt/pdfium \
  && curl -fsSL -o /tmp/pdfium.tgz "https://github.com/bblanchon/pdfium-binaries/releases/download/${PDFIUM_TAG}/pdfium-linux-x64.tgz" \
  && echo "${PDFIUM_SHA256}  /tmp/pdfium.tgz" | sha256sum -c - \
  && tar -xzf /tmp/pdfium.tgz -C /opt/pdfium \
  && rm /tmp/pdfium.tgz \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --system hiresense && useradd --system --uid 10001 --gid hiresense --home-dir /app hiresense \
  && mkdir -p /app /models/huggingface \
  && chown -R hiresense:hiresense /app /models
COPY --from=builder-cuda /src/target/release/hiresense-ai /usr/local/bin/hiresense-ai
USER hiresense
WORKDIR /app
EXPOSE 8000
CMD ["hiresense-ai"]

FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS runner-cpu
ARG PDFIUM_TAG=chromium%2F8193
ARG PDFIUM_SHA256=36c4e0662cd8189e43a67632dc39ed895ff80d68d51213058f17cc2d186845d3
ENV HF_HOME=/models/huggingface
ENV AI_PDFIUM_LIBRARY_PATH=/opt/pdfium/lib
ENV AI_HOST=0.0.0.0
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl tesseract-ocr tesseract-ocr-eng tesseract-ocr-vie \
  && mkdir -p /opt/pdfium \
  && curl -fsSL -o /tmp/pdfium.tgz "https://github.com/bblanchon/pdfium-binaries/releases/download/${PDFIUM_TAG}/pdfium-linux-x64.tgz" \
  && echo "${PDFIUM_SHA256}  /tmp/pdfium.tgz" | sha256sum -c - \
  && tar -xzf /tmp/pdfium.tgz -C /opt/pdfium \
  && rm /tmp/pdfium.tgz \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --system hiresense && useradd --system --uid 10001 --gid hiresense --home-dir /app hiresense \
  && mkdir -p /app /models/huggingface \
  && chown -R hiresense:hiresense /app /models
COPY --from=builder-cpu /src/target/release/hiresense-ai /usr/local/bin/hiresense-ai
USER hiresense
WORKDIR /app
EXPOSE 8000
CMD ["hiresense-ai"]
