# backend/video.py
from __future__ import annotations

import asyncio
import os
import re
import shutil
import sys
import tempfile

from .providers.base import ProviderError
from .providers.client import ProviderClient
from .utils import matching_domain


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


# These sites also have plain posts, so their page text is still worth analyzing without the video.
_MIXED_DOMAINS = ("instagram.com", "facebook.com", "reddit.com")

_MIME = {".m4a": "audio/m4a", ".webm": "audio/webm", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".mp4": "video/mp4"}


def may_be_text_post(url: str) -> bool:
    return matching_domain(url, _MIXED_DOMAINS) is not None


def is_video_url(url: str) -> bool:
    return matching_domain(url, _VIDEO_DOMAINS) is not None


def platform_from_url(url: str) -> str:
    domain = matching_domain(url, _VIDEO_DOMAINS)
    return domain.split(".")[0] if domain else "video"


async def download_and_transcribe(url: str, client: ProviderClient, timeout_s: float = 120.0) -> str:
    """Download a video's sound with yt-dlp and return what is said in it. Raises ProviderError."""
    info = client.info
    if not info.transcribe_model:
        return await client.transcribe(b"", "", "")  # raises the "can't transcribe" message without downloading
    if not re.match(r"https?://", url, re.IGNORECASE):
        raise _failed("Video links must start with http:// or https://.")

    with tempfile.TemporaryDirectory() as tmpdir:
        # A single audio or mp4 file, so ffmpeg is not needed.
        try:
            proc = await asyncio.create_subprocess_exec(
                _yt_dlp_bin(),
                "--ignore-config",
                "--no-playlist",
                "--max-filesize", f"{info.transcribe_max_mb}M",
                "-f", "bestaudio[ext=m4a]/bestaudio[ext=webm]/best[ext=mp4]/best",
                "-o", os.path.join(tmpdir, "video.%(ext)s"),
                "--",  # everything after this is a URL, even if it looks like an option
                url,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
        except FileNotFoundError:
            raise _failed("Video support needs yt-dlp. Install it with: pip install yt-dlp") from None
        try:
            await asyncio.wait_for(proc.wait(), timeout=timeout_s)
        except asyncio.TimeoutError:
            raise _failed("Downloading the video took too long.") from None
        finally:
            if proc.returncode is None:  # too slow, or nobody is waiting for it any more
                proc.kill()
                await proc.wait()

        files = [f for f in os.listdir(tmpdir) if not f.endswith(".part")]
        if proc.returncode != 0 or not files:
            raise _failed(
                "The video could not be downloaded. It may be private, blocked, or have a sound track over "
                f"{info.transcribe_max_mb} MB."
            )
        ext = os.path.splitext(files[0])[1].lower()
        with open(os.path.join(tmpdir, files[0]), "rb") as f:
            data = f.read()

    if not data or len(data) > info.transcribe_max_mb * 1024 * 1024:
        raise _failed(f"The video is empty or larger than {info.transcribe_max_mb} MB.")
    try:
        transcript = await client.transcribe(data, f"video{ext}", _MIME.get(ext, "video/mp4"))
    except ProviderError as e:
        if e.code not in ("model_not_found", "bad_request"):
            raise
        raise ProviderError("unsupported", f"{info.name} could not transcribe this video.", 422) from None
    if not transcript.strip():
        raise _failed("No speech was found in this video.")
    return transcript


def _failed(message: str) -> ProviderError:
    return ProviderError("video_failed", message, 422)
