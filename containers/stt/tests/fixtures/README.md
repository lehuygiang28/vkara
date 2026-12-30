# STT contract test fixtures

Audio used by `containers/stt/tests/test_contract.py` is generated at test time with **eSpeak NG** (software synthesizer, permissive licensing) so we do not redistribute third-party speech recordings.

During `stt-test`:

- `fixtures/vi-short.wav` — Vietnamese phrase *"tìm bài karaoke"* (used to build WebM/Opus and MP4/AAC).
- `fixtures/en-short.wav` — English phrase *"play blue moon karaoke"*.

WAV sources are converted with **ffmpeg** to exercise browser-like containers:

| File | Format |
|------|--------|
| `vi-short.webm` | WebM + Opus |
| `vi-short.m4a` | MP4 + AAC |
| `en-short.webm` | WebM + Opus |
| `en-short.m4a` | MP4 + AAC |

Silence-only clips are synthesized with ffmpeg `anullsrc` for empty-transcript checks.