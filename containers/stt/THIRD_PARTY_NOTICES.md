# Third-party notices — vkara STT

## TinyASR models (`TelegramMessenger/TinyASR`)

- **License:** Apache License 2.0 (revision `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239`)
- **Artifacts baked into the image:** `vi.tzf`, `en-es-it-pt.tzf`, `silero_vad.onnx` (decompressed from upstream `.gz` archives with SHA-256 verification at build time)

## Silero VAD

- **License:** MIT (bundled inside TinyASR model distribution as `silero_vad.onnx`)

## TinyASR runtime (`github.com/dkaraush/tinyasr`)

- Pinned commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`
- Linked at build time as a Rust git dependency