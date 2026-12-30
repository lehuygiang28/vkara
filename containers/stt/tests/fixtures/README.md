# STT contract test fixtures

Audio used by `containers/stt/tests/test_contract.py` is generated at test time with **eSpeak NG** (software synthesizer, permissive licensing) so we do not redistribute third-party speech recordings.

During `stt-test`, eSpeak regenerates:

- `vi-short.wav` — Vietnamese counting phrase plus *tìm bài karaoke hát* (long enough for TinyASR to return non-empty text).
- `en-short.wav` — English counting phrase plus *hello blue moon karaoke sing*.

WAV sources are converted with **ffmpeg** to exercise browser-like containers:

| File | Format |
|------|--------|
| `vi-short.webm` | WebM + Opus |
| `vi-short.m4a` | MP4 + AAC |
| `en-short.webm` | WebM + Opus |
| `en-short.m4a` | MP4 + AAC |

`silence.wav` is synthesized with ffmpeg `anullsrc` for decode-only checks (transcript may be empty).