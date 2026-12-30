"""
Collect the pilot's 270 texts: 200 that could be trained on, and 70 that only check the drafts (see checked.py).

    python -m training.collect            # writes training/data/texts.jsonl
    python -m training.collect --seed 2   # another selection

Labels made by people (tagged phrases, scam or safe) are kept next to each text. The drafting model never sees them,
so they can be used to check its drafts.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import random
import re
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Dict, Iterable, List

from backend.evals.cases import CASES
from backend.grounding import normalize

from . import checked, store
from .gaps import write_gap_texts

ARTICLES, NEWS_EN, NEWS_ES, NEWS_DE, NEWS_HE = 60, 30, 10, 10, 10
MESSAGES = {"scam": 30, "safe": 20, "spam": 10}
HEALTH = {"well supported": 25, "poorly supported": 25}
DEBATES = 20
MIN_ARTICLE, MAX_ARTICLE = 600, 7000  # characters; longer texts make drafting and reviewing slow
MIN_MESSAGE = 40  # shorter ones, such as "ok see you", have nothing to analyze

_AGENT = {"User-Agent": "dataset-pilot/0.1"}
_ROWS = "https://datasets-server.huggingface.co/rows?"
_SEMEVAL = "https://zenodo.org/api/records/3952415/files/datasets-v2.tgz/content"
_HEBREW = "https://he.wikinews.org/w/api.php?"

Text = Dict[str, Any]


def fetch(url: str) -> bytes:
    """Downloads are kept, so running this again doesn't bother the sites."""
    saved = store.CACHE / hashlib.sha256(url.encode()).hexdigest()
    if saved.exists():
        return saved.read_bytes()
    for wait in (5, 15, 45, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=_AGENT), timeout=60) as response:
                body = response.read()
            break
        except (urllib.error.URLError, TimeoutError) as e:
            if not wait:
                raise
            asked = e.headers.get("Retry-After", "") if isinstance(e, urllib.error.HTTPError) else ""
            time.sleep(min(int(asked), 90) if asked.isdigit() else wait)
    store.CACHE.mkdir(parents=True, exist_ok=True)
    saved.write_bytes(body)
    return body


def rows(dataset: str, split: str, offsets: Iterable[int], size: int = 100) -> List[Dict[str, Any]]:
    """Rows from Hugging Face without downloading the whole dataset."""
    def page(offset: int) -> List[Dict[str, Any]]:
        query = {"dataset": dataset, "config": "default", "split": split, "offset": offset, "length": size}
        return [r["row"] for r in json.loads(fetch(_ROWS + urllib.parse.urlencode(query)))["rows"]]

    with ThreadPoolExecutor(4) as pool:
        return [row for found in pool.map(page, offsets) for row in found]


def _fits(text: str) -> bool:
    return MIN_ARTICLE <= len(text) <= MAX_ARTICLE


def tagged_articles(rng: random.Random) -> List[Text]:
    """News articles in which people marked the exact phrases that use a propaganda technique."""
    articles: Dict[str, str] = {}
    spans: Dict[str, List[List[Any]]] = {}
    with tarfile.open(fileobj=io.BytesIO(fetch(_SEMEVAL))) as archive:  # read in memory, nothing is unpacked
        for member in archive.getmembers():
            name = member.name.rsplit("/", 1)[-1]
            file = archive.extractfile(member) if member.isfile() and not name.startswith("._") else None
            if file and "/train-articles/" in member.name:
                articles[name.removeprefix("article").removesuffix(".txt")] = file.read().decode("utf-8")
            elif file and name == "train-task2-TC.labels":
                for line in file.read().decode("utf-8").splitlines():
                    article, technique, start, end = line.split("\t")
                    spans.setdefault(article, []).append([int(start), int(end), technique])
    usable = [key for key in sorted(articles) if key in spans and _fits(articles[key])]
    return [
        {
            "id": f"semeval-{key}", "group": "articles", "source_type": "article", "text": articles[key], "language": "en",
            "source": "SemEval-2020 Task 11", "license": "CC BY 4.0", "url": "https://zenodo.org/records/3952415",
            "human": {"spans": spans[key]},
        }
        for key in rng.sample(usable, len(usable))
    ]


def messages(rng: random.Random) -> List[Text]:
    """Real messages only. The validation split has no translated or AI-written ones."""
    found = rows("rasheq/scam-shield-sms", "validation", range(0, 2126, 100))
    # Enron emails are left out: they are private mail with real names.
    usable = [r for r in found if r["origin"] == "real" and r["source"] != "enron" and MIN_MESSAGE <= len(r["text"]) <= MAX_ARTICLE]
    rng.shuffle(usable)
    # Take each kind of message in turn, because most scams are about parcels and banks.
    seen: Counter[Any] = Counter()
    order = {}
    for i, r in enumerate(usable):
        order[i] = seen[r["label"], r["family"]]
        seen[r["label"], r["family"]] += 1
    return [
        {
            "id": f"message-{i}", "group": "messages", "source_type": "text", "text": usable[i]["text"],
            "language": "", "source": f"Scam Shield SMS ({usable[i]['source']})",
            "license": "MIT" if usable[i]["source"] == "ncsu" else "CC BY 4.0",
            "url": "https://huggingface.co/datasets/rasheq/scam-shield-sms",
            "human": {"label": usable[i]["label"], "family": usable[i]["family"]},
        }
        for i in sorted(order, key=order.__getitem__)
    ]


# The start of the page's own notices, which follow the article.
_FOOTER = re.compile(r"(?:^|^=+ *Sources *=+ *)(?:Share this:|Got a correction\?|This (?:page|article) (?:is|has been) archived|Have an opinion on this story\?)", re.MULTILINE)
_NOT_AN_ARTICLE = re.compile(r"^(?:\w+ talk|User|Category|Wikinews|Template|Talk|Portal|File|Help|Comments|Module|MediaWiki):")
_HEADING = re.compile(r"^=+ *(.+?) *=+$", re.MULTILINE)


def clean_news(text: str) -> str:
    """The article alone. A model would learn to expect whatever is left in."""
    footer = _FOOTER.search(text)
    text = _HEADING.sub(r"\1", text[: footer.start()] if footer else text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _news(key: str, language: str, title: str, text: str, url: str, licence: str) -> Text:
    return {
        "id": f"wikinews-{language}-{key}", "group": "hebrew" if language == "he" else "news", "source_type": "article",
        "text": f"{title}\n\n{text}", "language": language, "source": "Wikinews", "license": licence, "url": url,
        "human": {},
    }


def english_news(rng: random.Random) -> List[Text]:
    found = rows("izumi-lab/wikinews-en-20230728", "train", [rng.randrange(43_000) for _ in range(40)], size=5)
    cleaned = [(r, clean_news(r["text"])) for r in found if not _NOT_AN_ARTICLE.match(r["title"])]
    result = [_news(str(i), "en", r["title"], text, r["url"], "CC BY 2.5") for i, (r, text) in enumerate(cleaned) if _fits(text)]
    return rng.sample(result, len(result))  # neighbors have similar titles, and often the same subject


def translated_news(rng: random.Random) -> List[Text]:
    found = rows("Fumika/Wikinews-multilingual", "train", [rng.randrange(15_000) for _ in range(12)])
    result = []
    for r in found:
        text = clean_news("\n\n".join(r["text"]))
        if r["lang"] in ("es", "de") and _fits(text):
            result.append(_news(str(r["pageid"]), r["lang"], r["title"], text, r["url"], "CC BY 2.5"))
    return result


def hebrew_news(rng: random.Random) -> List[Text]:
    def ask(**query: Any) -> Dict[str, Any]:
        time.sleep(2)  # a small volunteer site that limits how fast it can be read
        return json.loads(fetch(_HEBREW + urllib.parse.urlencode({"action": "query", "format": "json", **query})))["query"]

    pages = ask(list="allpages", apnamespace=0, apfilterredir="nonredirects", aplimit=500, apminsize=1500)["allpages"]
    result = []
    for page in rng.sample(pages, len(pages)):
        if len(result) == NEWS_HE + 1:  # one spare, in case of a repeat
            break
        text = ask(prop="extracts", explaintext=1, pageids=page["pageid"])["pages"][str(page["pageid"])].get("extract", "")
        text = clean_news(text)
        if _fits(text):
            url = "https://he.wikinews.org/?curid=" + str(page["pageid"])
            result.append(_news(str(page["pageid"]), "he", page["title"], text, url, "CC BY 4.0"))
    return result


def health_stories(rng: random.Random) -> List[Text]:
    return checked.health_stories(rng, fetch, _fits)


def debate_passages(rng: random.Random) -> List[Text]:
    with zipfile.ZipFile(io.BytesIO(fetch(checked.DEBATES))) as archive:  # read in memory, nothing is unpacked
        name = next(n for n in archive.namelist() if n.endswith("crowdsourced.csv") and "__MACOSX" not in n)
        return checked.debate_passages(rng, archive.read(name).decode("utf-8", errors="replace"))


def phrases(text: str, size: int = 8) -> set[str]:
    words = re.findall(r"\w+", normalize(text))
    return {" ".join(words[i : i + size]) for i in range(max(1, len(words) - size + 1))}


class Picker:
    """Leaves out repeats, and anything from the evaluation cases, which would make later scores meaningless."""

    def __init__(self) -> None:
        self.used = {p for case in CASES for p in phrases(case.text)}
        self.picked: List[Text] = []

    def take(self, texts: Iterable[Text], count: int, keep: Callable[[Text], bool] = lambda _: True) -> None:
        taken = 0
        for text in texts:
            if taken == count:
                return
            own = phrases(text["text"])
            if not keep(text) or len(own & self.used) > len(own) // 10:
                continue
            self.used |= own
            self.picked.append(text)
            taken += 1
        if taken < count:
            print(f"Only {taken} of {count} texts found for {text['group'] if taken else 'a group'}.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Collect the texts for the training pilot.")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--gap-model", default="gemma4:12b", help="Ollama model that writes the invented texts")
    args = parser.parse_args()

    sources = (tagged_articles, messages, english_news, translated_news, hebrew_news, health_stories, debate_passages)
    with ThreadPoolExecutor(len(sources)) as pool:
        jobs = [pool.submit(source, random.Random(f"{args.seed}-{source.__name__}")) for source in sources]
        articles, sms, english, translated, hebrew, health, debates = (job.result() for job in jobs)

    picker = Picker()
    picker.take(articles, ARTICLES)
    for label, count in MESSAGES.items():
        picker.take(sms, count, lambda t, label=label: t["human"]["label"] == label)
    picker.take(english, NEWS_EN)
    picker.take(translated, NEWS_ES, lambda t: t["language"] == "es")
    picker.take(translated, NEWS_DE, lambda t: t["language"] == "de")
    picker.take(hebrew, NEWS_HE)
    # Written by a model, so they take minutes. Keep the ones from an earlier run.
    invented = [t for t in store.read(store.TEXTS) if t["group"] == "invented"]
    picker.picked += invented or write_gap_texts(args.gap_model)

    for kind, count in HEALTH.items():
        picker.take(health, count, lambda t, kind=kind: t["human"]["kind"] == kind)
    picker.take(debates, DEBATES)

    store.write(store.TEXTS, picker.picked)
    print(f"{len(picker.picked)} texts in {store.TEXTS}")
    for (group, language), count in Counter((t["group"], t["language"]) for t in picker.picked).items():
        print(f"  {group:10} {language or 'mixed':6} {count}")


if __name__ == "__main__":
    main()
