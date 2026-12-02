FROM rust:1.100-slim-bookworm@sha256:e7e97f5b70b6b2ddad4aa07a235d2cf56863618ea254483aebf9e93fbac6f3bc AS builder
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

FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS runner
ARG PDFIUM_TAG=chromium%2F8193
ARG PDFIUM_SHA256=36c4e0662cd8189e43a67632dc39ed895ff80d68d51213058f17cc2d186845d3
ENV HF_HOME=/models/huggingface
ENV AI_PDFIUM_LIBRARY_PATH=/opt/pdfium/lib
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl tesseract-ocr tesseract-ocr-eng tesseract-ocr-vie \
  && mkdir -p /opt/pdfium \
  && curl -fsSL -o /tmp/pdfium.tgz "https://github.com/bblanchon/pdfium-binaries/releases/download/${PDFIUM_TAG}/pdfium-linux-x64.tgz" \
  && echo "${PDFIUM_SHA256}  /tmp/pdfium.tgz" | sha256sum -c - \
  && tar -xzf /tmp/pdfium.tgz -C /opt/pdfium \
  && rm /tmp/pdfium.tgz \
  && apt-get purge -y --auto-remove curl \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --system hiresense && useradd --system --uid 10001 --gid hiresense --home-dir /app hiresense \
  && mkdir -p /app /models/huggingface \
  && chown -R hiresense:hiresense /app /models
COPY --from=builder /src/target/release/hiresense-ai /usr/local/bin/hiresense-ai
USER hiresense
WORKDIR /app
EXPOSE 8000
ENV AI_HOST=0.0.0.0
CMD ["hiresense-ai"]
