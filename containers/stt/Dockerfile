# syntax=docker/dockerfile:1

FROM rustlang/rust:nightly-bookworm AS builder

ARG HF_REVISION=0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239
ARG VI_SHA256=57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe
ARG EN_SHA256=7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20
ARG VAD_SHA256=4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13
ARG TINYLID_SHA256=40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /models-src
RUN set -eux; \
    base="https://huggingface.co/TelegramMessenger/TinyASR/resolve/${HF_REVISION}/models"; \
    curl -fsSL "${base}/vi.tzf.gz" -o vi.tzf.gz; \
    echo "${VI_SHA256}  vi.tzf.gz" | sha256sum -c -; \
    curl -fsSL "${base}/en-es-it-pt.tzf.gz" -o en-es-it-pt.tzf.gz; \
    echo "${EN_SHA256}  en-es-it-pt.tzf.gz" | sha256sum -c -; \
    curl -fsSL "${base}/silero_vad.onnx.gz" -o silero_vad.onnx.gz; \
    echo "${VAD_SHA256}  silero_vad.onnx.gz" | sha256sum -c -; \
    curl -fsSL "${base}/tinylid.bin.gz" -o tinylid.bin.gz; \
    echo "${TINYLID_SHA256}  tinylid.bin.gz" | sha256sum -c -; \
    gunzip -k vi.tzf.gz en-es-it-pt.tzf.gz silero_vad.onnx.gz tinylid.bin.gz

WORKDIR /build
ENV RUSTC_BOOTSTRAP=1
COPY Cargo.toml Cargo.lock* ./
RUN mkdir -p src && echo 'fn main() {}' > src/main.rs \
    && cargo build --release \
    && rm -rf src

COPY src ./src
RUN cargo clean -p vkara-stt --release 2>/dev/null || true && cargo build --release

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home --shell /usr/sbin/nologin stt

COPY --from=builder /models-src/vi.tzf /models/vi.tzf
COPY --from=builder /models-src/en-es-it-pt.tzf /models/en-es-it-pt.tzf
COPY --from=builder /models-src/silero_vad.onnx /models/silero_vad.onnx
COPY --from=builder /models-src/tinylid.bin /models/tinylid.bin
COPY --from=builder /build/target/release/vkara-stt /usr/local/bin/vkara-stt
COPY THIRD_PARTY_NOTICES.md /THIRD_PARTY_NOTICES.md

ENV STT_MODELS_DIR=/models
ENV STT_THREADS=2
ENV STT_PORT=7860
ENV STT_PACKS=vi,en-es-it-pt
ENV STT_LID_MIN_PROB=0.5

USER 1000
EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${STT_PORT}/health" || exit 1

CMD ["vkara-stt"]