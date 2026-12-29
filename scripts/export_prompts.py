"""
Copy what the extension needs to know from the backend: the instructions, the wording of messages, the formats of
answers, the prices, the providers it can call itself, the words that show whether a quote was cut off from what changes
its meaning, and what kind of source a site is. Python is the original. Run this after changing any of them:

    python scripts/export_prompts.py            # writes the files that exported() names, in extension/
    python scripts/export_prompts.py --check    # changes nothing, and fails if a copy is out of date
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Dict

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend import crosscheck, pages, prompts, vision  # noqa: E402
from backend.cutoff_words import OTHERS, WORDS  # noqa: E402
from backend.models import ImageDescription, ModelAnalysis, Review, SourceReading  # noqa: E402
from backend.prompts.definitions import SOURCE_TYPE  # noqa: E402
from backend.prompts.wording import WORDING  # noqa: E402
from backend.providers import usage  # noqa: E402
from backend.providers.registry import PROVIDERS  # noqa: E402
from backend.providers.schema import portable_schema  # noqa: E402

_DIRECT = ("openrouter", "openai", "anthropic")  # as in extension/providers.js, in the order that Settings shows them
_FORMATS = {"analysis": ModelAnalysis, "review": Review, "image": ImageDescription, "sources": SourceReading}


def _image_wording() -> Dict[str, str]:
    """vision.py writes the description of an image itself, so this fills it with the names of its parts."""
    names = ("format", "scene", "ai_labels", "ai_artifacts", "limits", "visible_text")
    lists = ("ai_labels", "ai_artifacts", "limits")
    parts = {name: [f"{{{name}}}"] if name in lists else f"{{{name}}}" for name in names}
    return {
        "image": vision.format_description(ImageDescription(**parts)),
        "image_text_heading": vision.VISIBLE_TEXT_HEADING,
        "image_no_text": vision.NO_TEXT,
        "image_nothing_seen": vision._one_line([]),
        "image_question": prompts.VISION_USER,
    }


def exported() -> Dict[str, Any]:
    """What belongs in each file."""
    return {
        "prompts.json": {
            "version": prompts.PROMPT_VERSION,
            "instructions": {
                "analysis": prompts.ANALYSIS_SYSTEM,
                "review": prompts.REVIEW_SYSTEM,
                "image": prompts.VISION_SYSTEM,
                "search": prompts.SEARCH_SYSTEM,
                "sources": prompts.READING_SYSTEM,
            },
            "source_types": SOURCE_TYPE,
            "wording": {**WORDING, **_image_wording()},
            # `ask` goes to the provider. `check` also has the limits, which not every provider accepts, and what may be left out.
            "formats": {
                name: {"ask": portable_schema(model.model_json_schema()), "check": model.model_json_schema()}
                for name, model in _FORMATS.items()
            },
        },
        "prices.json": {"tokens": usage.PRICES, "long": usage.LONG_PRICES, "search": usage.SEARCH_PRICE},
        "providers.json": [{**PROVIDERS[name].public(server_key=False), "server_address": None} for name in _DIRECT],
        "cutoff_words.json": {"words": WORDS, "others": OTHERS},
        "sites.json": {
            "posts": crosscheck._POSTS,
            "kinds": {
                "fact_check": crosscheck._FACT_CHECKERS,
                "research": crosscheck._RESEARCH,
                "official": crosscheck._OFFICIAL,
                "reference": crosscheck._REFERENCE,
            },
            "common_words": sorted(pages._COMMON),
        },
    }


def main(folder: Path = ROOT / "extension") -> int:
    is_check = "--check" in sys.argv[1:]
    old = []
    for name, content in exported().items():
        path = folder / name
        text = json.dumps(content, ensure_ascii=False, indent=1) + "\n"
        if not is_check:
            path.write_text(text, encoding="utf-8")
        elif not path.exists() or path.read_text(encoding="utf-8") != text:
            old.append(f"extension/{name}")
    if old:
        print(f"Out of date: {', '.join(old)}. Run python scripts/export_prompts.py")
    return 1 if old else 0


if __name__ == "__main__":
    sys.exit(main())
