"""Where the pilot keeps its files. Everything in training/data stays on this computer: it is other people's text."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

DATA = Path(__file__).parent / "data"
TEXTS = DATA / "texts.jsonl"
DRAFTS = DATA / "drafts.jsonl"
CACHE = DATA / "downloads"
REVIEWS = DATA / "reviews.jsonl"


def read(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def latest(path: Path) -> Dict[str, Dict[str, Any]]:
    """The newest line for each id, so a text can be drafted or reviewed again without editing the file."""
    return {row["id"]: row for row in read(path)}


def append(path: Path, row: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")


def write(path: Path, rows: List[Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
