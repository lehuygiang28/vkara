# vkara server STT (TinyASR)

OpenAI-compatible speech-to-text service for vkara voice search. The Next.js app proxies `/api/speech/*`; browsers never see `STT_URL` or `STT_API_KEY`.

## Run locally

```bash
docker compose --profile stt up --build
curl -s http://127.0.0.1:7860/health
```

Set on the web app (server env only):

```bash
STT_URL=http://127.0.0.1:7860
STT_API_KEY=your-secret
```

## Environment

| Variable | Default | Description |
|----------|---------|-------------|
| `STT_PORT` | `7860` | HTTP listen port |
| `STT_THREADS` | `2` | TinyASR worker threads per language model |
| `STT_API_KEY` | _(empty)_ | Shared secret; clients send `X-STT-API-Key` |
| `STT_MODELS_DIR` | `/models` | Directory with `vi.tzf`, `en-es-it-pt.tzf`, `silero_vad.onnx`, `tinylid.bin` |
| `STT_PACKS` | `vi,en-es-it-pt` | Comma-separated `.tzf` pack ids to load at startup |
| `STT_LID_MIN_PROB` | `0.5` | Minimum tinylid confidence before falling back to the UI locale pack (or `en`) |

## Contract tests

```bash
docker compose --profile stt-test up --build --abort-on-container-exit --exit-code-from stt-test
```

Or from the repo root: `bun run test:stt`