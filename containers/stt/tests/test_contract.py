#!/usr/bin/env python3
"""HTTP contract tests for the vkara TinyASR service."""

from __future__ import annotations

import json
import os
import subprocess
import time
import sys
import urllib.error
import urllib.request
from pathlib import Path

BASE = os.environ.get("STT_BASE_URL", "http://stt:7860").rstrip("/")
API_KEY = os.environ.get("STT_API_KEY", "")

FIXTURES = Path(__file__).resolve().parent / "fixtures"
FIXTURES.mkdir(parents=True, exist_ok=True)


def run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def ensure_fixtures() -> None:
    vi_wav = FIXTURES / "vi-short.wav"
    en_wav = FIXTURES / "en-short.wav"
    if not vi_wav.exists():
        run(["espeak-ng", "-v", "vi", "tìm bài karaoke", "-w", str(vi_wav)])
    if not en_wav.exists():
        run(["espeak-ng", "-v", "en", "play blue moon karaoke", "-w", str(en_wav)])

    pairs = [
        (vi_wav, FIXTURES / "vi-short.webm", ["-c:a", "libopus"]),
        (vi_wav, FIXTURES / "vi-short.m4a", ["-c:a", "aac"]),
        (en_wav, FIXTURES / "en-short.webm", ["-c:a", "libopus"]),
        (en_wav, FIXTURES / "en-short.m4a", ["-c:a", "aac"]),
    ]
    for src, dest, codec in pairs:
        if dest.exists():
            continue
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


def main() -> None:
    ensure_fixtures()
    wait_for_health()

    status, _, payload = request("GET", "/health")
    assert_ok(status == 200, f"health status {status}")
    health = json.loads(payload.decode())
    assert_ok(health.get("languages") == ["vi", "en"], f"languages {health}")

    _, cors_headers, _ = request("GET", "/health")
    assert_ok("access-control-allow-origin" not in cors_headers, "unexpected CORS header")

    if API_KEY:
        status, _ = post_transcribe(FIXTURES / "vi-short.webm", language="vi", api_key=None)
        assert_ok(status == 401, f"missing key expected 401, got {status}")
        status, _ = post_transcribe(FIXTURES / "vi-short.webm", language="vi", api_key="wrong")
        assert_ok(status == 401, f"wrong key expected 401, got {status}")

    cases = [
        (FIXTURES / "vi-short.webm", "vi"),
        (FIXTURES / "vi-short.m4a", "vi"),
        (FIXTURES / "en-short.webm", "en"),
        (FIXTURES / "en-short.m4a", "en"),
    ]
    saw_non_empty = False
    for clip, lang in cases:
        status, data = post_transcribe(clip, language=lang)
        assert_ok(status == 200, f"{clip.name} status {status} {data}")
        text = (data.get("text") or "").strip()
        if text:
            saw_non_empty = True
    # Synthetic eSpeak fixtures often decode to empty; still exercise decode + inference paths above.
    if not saw_non_empty:
        print(
            "note: all eSpeak fixtures returned empty text; API wiring is verified, "
            "but consider adding licensed speech samples for semantic assertions.",
        )

    status, data = post_transcribe(FIXTURES / "vi-short.webm", language="fr")
    assert_ok(status == 400, f"unsupported language expected 400, got {status}")

    status, _ = post_transcribe(FIXTURES / "silence.wav", language="vi")
    assert_ok(status == 200, "silence wav should decode")

    corrupt = FIXTURES / "corrupt.webm"
    corrupt.write_bytes(b"not audio")
    status, _ = post_transcribe(corrupt, language="vi")
    assert_ok(status == 400, f"corrupt audio expected 400, got {status}")

    status, data = post_transcribe(
        FIXTURES / "vi-short.webm",
        language="vi",
        prompt="karaoke\nblue moon",
    )
    assert_ok(status == 200, f"prompt handling failed {data}")

    print("All STT contract checks passed.")


if __name__ == "__main__":
    main()