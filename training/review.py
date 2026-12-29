"""
Review a sample of the drafts in the browser. You rate the text before you see what the model said, so that its answer
doesn't influence yours.

    python -m training.review              # 50 texts, then open http://127.0.0.1:8770
    python -m training.review --count 20

Every answer is saved to training/data/reviews.jsonl right away, so you can stop at any time.
"""
from __future__ import annotations

import argparse
import json
import random
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List

from . import store

PORT = 8770
PAGE = Path(__file__).with_name("review.html")
LEVELS = ("low", "medium", "high", "unknown")
VERDICTS = ("good", "small_fixes", "bad")


def pick(texts: List[Dict[str, Any]], drafts: Dict[str, Dict[str, Any]], count: int) -> List[Dict[str, Any]]:
    """A random sample with the same mix of groups as the whole set, and always the same one for the same drafts."""
    ready = [t for t in texts if (drafts.get(t["id"]) or {}).get("answer")]
    groups: Dict[str, List[Dict[str, Any]]] = {}
    for text in sorted(ready, key=lambda t: t["id"]):
        groups.setdefault(text["group"], []).append(text)
    rng = random.Random(1)
    places = []
    for members in groups.values():
        rng.shuffle(members)
        places += [((i + 0.5) / len(members), text["id"], text) for i, text in enumerate(members)]
    chosen = [text for _, _, text in sorted(places, key=lambda p: p[:2])[:count]]
    rng.shuffle(chosen)
    return chosen


def check_review(row: Any, ids: List[str]) -> Dict[str, Any]:
    """Only what the page should send. Raises ValueError otherwise."""
    if not isinstance(row, dict) or row.get("id") not in ids:
        raise ValueError("unknown text")
    if row.get("level") not in LEVELS or row.get("verdict") not in VERDICTS:
        raise ValueError("unknown answer")
    wrong = row.get("wrong_claims")
    if not isinstance(wrong, list) or not all(isinstance(c, str) for c in wrong):
        raise ValueError("wrong_claims must be a list of claim ids")
    return {
        "id": row["id"], "level": row["level"], "verdict": row["verdict"], "wrong_claims": wrong,
        "missing_claim": bool(row.get("missing_claim")), "note": str(row.get("note") or "")[:2000],
    }


def reviewed(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The items with your saved answers. An answer about an older draft doesn't count for a newer one."""
    saved = store.latest(store.REVIEWS)
    return [
        {**item, "review": review if (review := saved.get(item["id"])) and same_draft(review, item) else None} for item in items
    ]


def same_draft(review: Dict[str, Any], draft: Dict[str, Any]) -> bool:
    return review.get("prompt_version") == draft["prompt_version"]


def handler(items: List[Dict[str, Any]], port: int) -> type[BaseHTTPRequestHandler]:
    versions = {item["id"]: item["prompt_version"] for item in items}
    hosts = (f"127.0.0.1:{port}", f"localhost:{port}")

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status: int, body: bytes, kind: str = "application/json") -> None:
            self.send_response(status)
            self.send_header("Content-Type", f"{kind}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def is_local(self) -> bool:
            """Other websites open in the same browser must not read the texts or send answers."""
            origin = self.headers.get("Origin")
            return self.headers.get("Host") in hosts and (origin is None or origin.removeprefix("http://") in hosts)

        def do_GET(self) -> None:
            if not self.is_local():
                self.reply(403, b"{}")
            elif self.path == "/":
                self.reply(200, PAGE.read_bytes(), "text/html")
            elif self.path == "/items":
                self.reply(200, json.dumps(reviewed(items), ensure_ascii=False).encode())
            else:
                self.reply(404, b"{}")

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            if not self.is_local() or self.path != "/reviews" or length > 20_000:
                self.reply(403, b"{}")
                return
            try:
                row = check_review(json.loads(self.rfile.read(length)), list(versions))
            except ValueError as e:
                self.reply(400, json.dumps({"error": str(e)}).encode())
                return
            store.append(store.REVIEWS, {**row, "prompt_version": versions[row["id"]]})
            self.reply(200, b"{}")

        def log_message(self, *args: Any) -> None:
            pass

    return Handler


def main() -> None:
    parser = argparse.ArgumentParser(description="Review drafts in the browser.")
    parser.add_argument("--count", type=int, default=50)
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args()

    drafts = store.latest(store.DRAFTS)
    chosen = pick(store.read(store.TEXTS), drafts, args.count)
    if not chosen:
        print("No drafts yet. Run training.draft first.")
        return
    keep = ("id", "text", "source", "url")
    items = [
        {**{k: t[k] for k in keep}, **{k: drafts[t["id"]][k] for k in ("answer", "prompt_version")}} for t in chosen
    ]
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler(items, args.port))
    print(f"{len(items)} texts to review: http://127.0.0.1:{args.port}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
