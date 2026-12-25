# scripts/sample_requests.py
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
from typing import Any, Dict, Optional

import httpx


SAMPLE_TEXT = """BREAKING: Doctors confirm a "miracle" new supplement cures diabetes in 7 days.
Share this immediately before it gets deleted. A whistleblower says Big Pharma is hiding the truth.
The government will announce it next week. Buy now at example dot com.
"""

SAMPLE_HTML = """<!doctype html>
<html>
<head>
  <title>Example Article</title>
  <meta name="author" content="Jane Doe">
  <meta property="article:published_time" content="2024-01-15">
</head>
<body>
  <article>
    <h1>Example Article</h1>
    <p>Officials said a new policy will reduce prices by 30% nationwide starting next month.</p>
    <p>No primary documents were linked.</p>
  </article>
</body>
</html>
"""


async def post_json(url: str, payload: Dict[str, Any], headers: Dict[str, str]) -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=300.0, headers=headers) as client:
        r = await client.post(url, json=payload)
        return {"status": r.status_code, "json": r.json()}


async def post_image(
    url: str, image_path: Path, metadata: Optional[Dict[str, Any]], headers: Dict[str, str]
) -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=300.0, headers=headers) as client:
        files = {"file": (image_path.name, image_path.read_bytes(), "application/octet-stream")}
        data = {}
        if metadata is not None:
            data["metadata"] = json.dumps(metadata)
        r = await client.post(url, files=files, data=data)
        return {"status": r.status_code, "json": r.json()}


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8000")
    ap.add_argument("--mode", choices=["text", "url", "image"], default="text")
    ap.add_argument("--url", default="https://example.com")
    ap.add_argument("--image", default="")
    ap.add_argument("--provider", default="", help="for example anthropic; the default is the backend's own setting")
    ap.add_argument("--model", default="")
    ap.add_argument(
        "--key-env", default="", metavar="NAME",
        help="environment variable that holds your API key, so the key stays out of your shell history",
    )
    args = ap.parse_args()

    headers = {"X-AI-Provider": args.provider, "X-AI-Model": args.model}
    if args.key_env:
        headers["X-AI-Key"] = os.environ[args.key_env]
    headers = {k: v for k, v in headers.items() if v}

    if args.mode == "text":
        res = await post_json(
            f"{args.base}/analyze/text",
            {"text": SAMPLE_TEXT, "metadata": {"platform": "clipboard", "language": "en"}},
            headers,
        )
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return

    if args.mode == "url":
        # Use a live URL if available; for offline testing, paste the SAMPLE_HTML into /analyze/text.
        res = await post_json(
            f"{args.base}/analyze/url",
            {"url": args.url, "metadata": {"platform": "web", "language": "en"}},
            headers,
        )
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return

    if args.mode == "image":
        if not args.image:
            raise SystemExit("--image PATH is required for mode=image")
        img_path = Path(args.image)
        res = await post_image(
            f"{args.base}/analyze/image",
            img_path,
            {"platform": "screenshot", "language": "en"},
            headers,
        )
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return


if __name__ == "__main__":
    asyncio.run(main())
