#!/usr/bin/env python3
"""HTTP contract tests for the vkara TinyASR service."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = os.environ.get("STT_BASE_URL", "http://stt:7860").rstrip("/")
API_KEY = os.environ.get("STT_API_KEY", "")
LID_MIN_PROB = float(os.environ.get("STT_LID_MIN_PROB", "0.5"))

FIXTURES = Path(__file__).resolve().parent / "fixtures"
FIXTURES.mkdir(parents=True, exist_ok=True)


def run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


VI_ESPEAK_TEXT = (
    "một hai ba bốn năm sáu bảy tám chín mười tìm bài karaoke hát"
)
EN_ESPEAK_TEXT = (
    "one two three four five six seven eight nine ten hello blue moon karaoke sing"
)
ES_ESPEAK_TEXT = (
    "uno dos tres cuatro cinco seis siete ocho nueve diez hola karaoke cantar"
)


def ensure_fixtures() -> None:
    vi_wav = FIXTURES / "vi-short.wav"
    en_wav = FIXTURES / "en-short.wav"
    es_wav = FIXTURES / "es-short.wav"
    run(
        [
            "espeak-ng",
            "-v",
            "vi",
            "-s",
            "100",
            VI_ESPEAK_TEXT,
            "-w",
            str(vi_wav),
        ]
    )
    run(
        [
            "espeak-ng",
            "-v",
            "en",
            "-s",
            "100",
            EN_ESPEAK_TEXT,
            "-w",
            str(en_wav),
        ]
    )
    run(
        [
            "espeak-ng",
            "-v",
            "es",
            "-s",
            "100",
            ES_ESPEAK_TEXT,
            "-w",
            str(es_wav),
        ]
    )

    pairs = [
        (vi_wav, FIXTURES / "vi-short.webm", ["-c:a", "libopus"]),
        (vi_wav, FIXTURES / "vi-short.m4a", ["-c:a", "aac"]),
        (en_wav, FIXTURES / "en-short.webm", ["-c:a", "libopus"]),
        (en_wav, FIXTURES / "en-short.m4a", ["-c:a", "aac"]),
        (es_wav, FIXTURES / "es-short.webm", ["-c:a", "libopus"]),
        (es_wav, FIXTURES / "es-short.m4a", ["-c:a", "aac"]),
    ]
    for src, dest, codec in pairs:
        run(
            [
                "ffmpeg",
                "-y",
                "-nostdin",
                "-i",
                str(src),
                *codec,
                str(dest),
            ]
        )

    if not (FIXTURES / "es-short.wav").exists():
        run(["cp", str(es_wav), str(FIXTURES / "es-short.wav")])

    silence = FIXTURES / "silence.wav"
    if not silence.exists():
        run(
            [
                "ffmpeg",
                "-y",
                "-nostdin",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=16000:cl=mono",
                "-t",
                "1.5",
                str(silence),
            ]
        )


def multipart(
    fields: dict[str, str],
    *,
    file_field: str,
    filename: str,
    content: bytes,
    content_type: str,
) -> tuple[bytes, str]:
    boundary = "vkara-stt-test-boundary"
    body = bytearray()
    for key, value in fields.items():
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode())
        body.extend(value.encode())
        body.extend(b"\r\n")
    body.extend(f"--{boundary}\r\n".encode())
    body.extend(
        f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'.encode()
    )
    body.extend(f"Content-Type: {content_type}\r\n\r\n".encode())
    body.extend(content)
    body.extend(b"\r\n")
    body.extend(f"--{boundary}--\r\n".encode())
    return bytes(body), boundary


def request(
    method: str,
    path: str,
    *,
    body: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    url = f"{BASE}{path}"
    req = urllib.request.Request(url, data=body, method=method)
    for key, value in (headers or {}).items():
        req.add_header(key, value)
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            raw_headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, raw_headers, resp.read()
    except urllib.error.HTTPError as exc:
        raw_headers = {k.lower(): v for k, v in exc.headers.items()}
        return exc.code, raw_headers, exc.read()


def post_transcribe(
    path: Path,
    *,
    language: str,
    api_key: str | None = API_KEY,
    prompt: str | None = None,
) -> tuple[int, dict]:
    content = path.read_bytes()
    fields = {"language": language}
    if prompt:
        fields["prompt"] = prompt
    content_type = "audio/webm" if path.suffix == ".webm" else "audio/mp4"
    if path.suffix == ".wav":
        content_type = "audio/wav"
    body, boundary = multipart(
        fields,
        file_field="file",
        filename=path.name,
        content=content,
        content_type=content_type,
    )
    headers = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
    if api_key:
        headers["X-STT-API-Key"] = api_key
    status, resp_headers, payload = request("POST", "/v1/audio/transcriptions", body=body, headers=headers)
    data = json.loads(payload.decode() or "{}")
    return status, {**data, "_headers": resp_headers}


def assert_ok(cond: bool, message: str) -> None:
    if not cond:
        print(f"FAIL: {message}", file=sys.stderr)
        sys.exit(1)


def read_health_rss() -> int | None:
    status, _, payload = request("GET", "/health")
    if status != 200:
        return None
    health = json.loads(payload.decode())
    value = health.get("vm_rss_kib")
    return int(value) if value is not None else None


def wait_for_health(timeout_sec: int = 180) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            status, _, _ = request("GET", "/health")
            if status == 200:
                return
        except (urllib.error.URLError, TimeoutError):
            pass
        time.sleep(1)
    assert_ok(False, f"STT service did not become healthy within {timeout_sec}s")


def test_concurrency_cap() -> None:
    barrier = threading.Barrier(6)
    clip = FIXTURES / "vi-short.webm"

    def worker() -> tuple[int, dict]:
        barrier.wait(timeout=60)
        return post_transcribe(clip, language="vi")

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda _: worker(), range(6)))

    statuses = [status for status, _ in results]
    assert_ok(503 in statuses, f"expected 503 when queue is full, got {statuses}")
    throttled = [data for status, data in results if status == 503]
    assert_ok(
        all(data.get("_headers", {}).get("retry-after") for data in throttled),
        "503 responses must include Retry-After",
    )
    assert_ok(sum(1 for s in statuses if s == 200) >= 1, "expected at least one 200")


def main() -> None:
    ensure_fixtures()
    wait_for_health()

    rss_loaded = read_health_rss()
    print(f"VmRSS after models loaded: {rss_loaded} KiB" if rss_loaded else "VmRSS after models loaded: unavailable")

    status, _, payload = request("GET", "/health")
    assert_ok(status == 200, f"health status {status}")
    health = json.loads(payload.decode())
    assert_ok(
        set(health.get("languages") or []) == {"vi", "en", "es", "it", "pt"},
        f"languages {health.get('languages')}",
    )

    _, cors_headers, _ = request("GET", "/health")
    assert_ok("access-control-allow-origin" not in cors_headers, "unexpected CORS header")

    if API_KEY:
        status, _ = post_transcribe(FIXTURES / "vi-short.webm", language="vi", api_key=None)
        assert_ok(status == 401, f"missing key expected 401, got {status}")
        status, _ = post_transcribe(FIXTURES / "vi-short.webm", language="vi", api_key="wrong")
        assert_ok(status == 401, f"wrong key expected 401, got {status}")

    speech_cases = [
        (FIXTURES / "vi-short.webm", "vi"),
        (FIXTURES / "vi-short.m4a", "vi"),
        (FIXTURES / "vi-short.wav", "vi"),
        (FIXTURES / "en-short.webm", "en"),
        (FIXTURES / "en-short.m4a", "en"),
        (FIXTURES / "en-short.wav", "en"),
    ]
    for clip, lang in speech_cases:
        status, data = post_transcribe(clip, language=lang)
        assert_ok(status == 200, f"{clip.name} status {status} {data}")
        text = (data.get("text") or "").strip()
        print(
            f"transcript {clip.name} ({lang}): {text!r} "
            f"[used={data.get('language')!r}, lidProb={data.get('lidProb')!r}]"
        )
        assert_ok(bool(text), f"expected non-empty transcript for {clip.name} ({lang})")
        assert_ok("language" in data, f"missing language field for {clip.name}")
        if lang == "vi":
            assert_ok("lidProb" in data, "vi hint response must include lidProb key")
            assert_ok(
                data.get("lidProb") is None,
                f"vi hint must skip LID (lidProb null), got {data.get('lidProb')}",
            )
            assert_ok(data.get("language") == "vi", f"expected vi language, got {data}")

    status, data = post_transcribe(FIXTURES / "vi-short.webm", language="fr")
    assert_ok(status == 200, f"unsupported UI locale should run LID, got {status} {data}")
    assert_ok(data.get("language") == "vi", f"expected vi from LID on vi clip, got {data}")

    for label, clip, hint in [
        ("vi", FIXTURES / "vi-short.webm", "vi"),
        ("en", FIXTURES / "en-short.webm", "en"),
        ("es", FIXTURES / "es-short.webm", "es"),
    ]:
        status, data = post_transcribe(clip, language=hint)
        assert_ok(status == 200, f"{label} routing status {status} {data}")
        print(
            f"routing {label}: used={data.get('language')!r}, lidProb={data.get('lidProb')!r}, "
            f"text={(data.get('text') or '')[:40]!r}"
        )
        assert_ok(data.get("language") == label, f"expected {label} routing, got {data}")
        rss = read_health_rss()
        print(f"VmRSS after {label} transcription: {rss} KiB" if rss else f"VmRSS after {label}: unavailable")

    status, data = post_transcribe(FIXTURES / "silence.wav", language="fr")
    assert_ok(status == 200, "silence wav should decode")
    assert_ok(data.get("language") == "en", f"fr hint without speech should fall back to en, got {data}")

    status, data = post_transcribe(FIXTURES / "en-short.webm", language="fr")
    assert_ok(status == 200, f"low-probability fallback {data}")
    assert_ok(
        data.get("language") == "en",
        f"fr hint with English audio should fall back to en when lidProb < STT_LID_MIN_PROB, got {data}",
    )
    prob = data.get("lidProb")
    assert_ok(
        prob is not None and prob < LID_MIN_PROB,
        f"expected lidProb below threshold {LID_MIN_PROB}, got {prob}",
    )

    status, _ = post_transcribe(FIXTURES / "silence.wav", language="vi")
    assert_ok(status == 200, "silence wav should decode")

    corrupt = FIXTURES / "corrupt.webm"
    corrupt.write_bytes(b"not audio")
    status, _ = post_transcribe(corrupt, language="vi")
    assert_ok(status == 400, f"corrupt audio expected 400, got {status}")

    oversized = FIXTURES / "oversized.webm"
    oversized.write_bytes(b"0" * (12 * 1024 * 1024 + 1))
    status, _ = post_transcribe(oversized, language="vi")
    assert_ok(status == 413, f"oversized upload expected 413, got {status}")

    status, data = post_transcribe(
        FIXTURES / "vi-short.webm",
        language="vi",
        prompt="karaoke\nblue moon",
    )
    assert_ok(status == 200, f"prompt handling failed {data}")

    test_concurrency_cap()

    rss_after = read_health_rss()
    print(f"VmRSS after all transcriptions: {rss_after} KiB" if rss_after else "VmRSS after traffic: unavailable")

    print("All STT contract checks passed.")


if __name__ == "__main__":
    main()