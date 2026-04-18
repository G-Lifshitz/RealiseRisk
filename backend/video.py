# backend/video.py
from __future__ import annotations

import asyncio
import os
import shutil
import sys
import tempfile
from typing import Optional, Tuple

import httpx

from .llm import LlmConfig, _SSL_CTX


def _yt_dlp_bin() -> str:
    """Return the yt-dlp executable path, preferring the same venv as this Python."""
    # Look next to the current Python executable first
    candidate = os.path.join(os.path.dirname(sys.executable), "yt-dlp")
    if os.path.isfile(candidate):
        return candidate
    found = shutil.which("yt-dlp")
    if found:
        return found
    raise FileNotFoundError("yt-dlp not found. Run: pip install yt-dlp")


_VIDEO_DOMAINS = (
    "tiktok.com",
    "youtube.com",
    "youtu.be",
    "instagram.com",
    "fb.watch",
    "facebook.com",
    "reddit.com",
    "twitch.tv",
    "vimeo.com",
)


def is_video_url(url: str) -> bool:
    lower = url.lower()
    return any(d in lower for d in _VIDEO_DOMAINS)


def platform_from_url(url: str) -> str:
    lower = url.lower()
    for domain in _VIDEO_DOMAINS:
        if domain in lower:
            return domain.split(".")[0]
    return "video"


async def download_and_transcribe(
    url: str, cfg: LlmConfig, timeout_s: float = 120.0
) -> Tuple[str, Optional[str]]:
    """Download video audio with yt-dlp and transcribe with Whisper.
    Returns (transcript, error)."""
    with tempfile.TemporaryDirectory() as tmpdir:
        audio_path = os.path.join(tmpdir, "audio.%(ext)s")

        # Download best video format Whisper can accept (mp4/webm) — no ffmpeg needed
        video_path = os.path.join(tmpdir, "video.%(ext)s")
        try:
            proc = await asyncio.create_subprocess_exec(
                _yt_dlp_bin(),
                "--no-playlist",
                "--max-filesize", "50M",
                "-f", "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
                "-o", video_path,
                url,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                stdout, stderr = await asyncio.wait_for(
                    proc.communicate(), timeout=timeout_s
                )
            except asyncio.TimeoutError:
                proc.kill()
                return "", "Video download timed out (>120s)."

            if proc.returncode != 0:
                err = stderr.decode(errors="replace")[-600:]
                return "", f"Video download failed: {err}"

        except FileNotFoundError as e:
            return "", str(e)

        # Find the downloaded file
        dl_path = None
        for fname in os.listdir(tmpdir):
            if fname.startswith("video"):
                dl_path = os.path.join(tmpdir, fname)
                break

        if not dl_path or not os.path.exists(dl_path):
            return "", "Downloaded video file not found."

        try:
            with open(dl_path, "rb") as f:
                video_bytes = f.read()
        except Exception as e:
            return "", f"Failed to read video: {e}"

        if not video_bytes:
            return "", "Downloaded video file is empty."

        ext = os.path.splitext(dl_path)[1] or ".mp4"
        return await _whisper_transcribe(video_bytes, cfg, ext=ext)


async def _whisper_transcribe(
    video_bytes: bytes, cfg: LlmConfig, ext: str = ".mp4"
) -> Tuple[str, Optional[str]]:
    """Transcribe video/audio bytes via Whisper API."""
    api_url = cfg.base_url.rstrip("/") + "/v1/audio/transcriptions"
    headers = {"Authorization": f"Bearer {cfg.api_key}"}
    mime = "video/mp4" if ext in (".mp4", ".m4a", ".m4v") else "video/webm"
    filename = f"video{ext}"

    try:
        async with httpx.AsyncClient(timeout=120.0, verify=_SSL_CTX) as client:
            resp = await client.post(
                api_url,
                headers=headers,
                files={"file": (filename, video_bytes, mime)},
                data={"model": "whisper-1", "response_format": "text"},
            )
            if resp.status_code >= 400:
                return "", f"Whisper API error {resp.status_code}: {resp.text[:400]}"
            return resp.text.strip(), None
    except Exception as e:
        return "", f"Whisper API exception: {e}"
