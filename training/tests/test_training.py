from __future__ import annotations

import asyncio
import copy
import http.client
import io
import json
import random
import tarfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest

from backend.evals.cases import CASES
from backend.models import ModelAnalysis
from backend.providers.base import ProviderError
from backend.tests.conftest import ANALYSIS
from training import checked, report, review, store
from training.collect import Picker, clean_news
from training.draft import draft, find_problems
from training.ollama import OllamaClient

TEXT = "Wow! A supplement cures diabetes in 7 days, and doctors hate it. Order before midnight."


def model_answer() -> dict:
    data = copy.deepcopy(ANALYSIS)
    data["transparency"] = {"primary_sources_cited": "none", "evidence_quality_notes": []}
    data["ai_generated"] = {"verdict": "unclear", "confidence": 0.3, "signals": []}
    data["manipulation_signals"]["engagement_cues"] = ['Urgency to buy: "Order before midnight"']
    return data


REVIEW = {"corrections": [], "risk_level": "high", "confidence": 0.9, "rationale": [], "summary": ""}


class FakeModel:
    provider = name = "fake"
    model = "fake-1"
    can_search = False

    def __init__(self, *replies: object) -> None:
        self.replies = list(replies)

    async def complete(self, **_: object) -> str:
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return json.dumps(reply)


def text(id: str = "t1", group: str = "messages", **human: object) -> dict:
    return {"id": id, "group": group, "text": TEXT, "source_type": "social_post", "source": "", "url": "", "human": human}


def make_draft(*replies: object) -> dict:
    return asyncio.run(draft(FakeModel(*replies), text()))


def test_draft_is_a_valid_answer_without_problems() -> None:
    row = make_draft(model_answer(), REVIEW)
    assert row["problems"] == []
    assert ModelAnalysis.model_validate(row["answer"]).claims[0].quote in TEXT


def test_lines_the_app_adds_are_not_part_of_the_answer() -> None:
    answer = model_answer()
    answer["claims"].append({**answer["claims"][0], "claim_id": "C2", "quote": "never said", "claim_text": "never said"})
    correction = {
        "claim_id": "C1", "action": "change", "reason": "Too strong.", "claim_text": "", "remove_items": [], "add_risk_signals": [],
    }
    row = make_draft(answer, {**REVIEW, "corrections": [correction], "risk_level": "low", "rationale": ["Harmless"]})
    assert set(row["problems"]) == {"the two checks disagreed", "a claim was not in the text"}
    assert row["answer"]["uncertainty_and_limits"] == []
    assert row["answer"]["notes"] == ""


def test_failed_drafts_have_no_answer() -> None:
    assert make_draft(ProviderError("x", "Ollama did not answer."))["answer"] is None
    unusable = make_draft({}, {})
    assert unusable["answer"] is None and "no usable answer" in unusable["problems"][0]


def test_an_answer_that_never_ends_is_tried_again() -> None:
    endless = ProviderError("truncated", "The answer was cut off.")
    assert make_draft(endless, endless, model_answer(), REVIEW)["answer"]
    assert make_draft(endless, endless, endless)["answer"] is None


def test_a_draft_without_a_second_check_is_marked() -> None:
    assert make_draft(model_answer(), ProviderError("x", "gone"))["problems"] == ["no second check"]


@pytest.mark.parametrize(("change", "problem"), [
    (lambda a: a["manipulation_signals"]["language_cues"].append('Fear: "you will all die"'), "a manipulation signal quotes"),
    (lambda a: a["claims"][0].update(quote="not there"), "a claim quote is not"),
    (lambda a: a.update(summary="This is a high-risk advert for a supplement."), "names the risk level"),
    (lambda a: a.update(summary="פרסומת לתוסף תזונה שמבטיח ריפוי"), "not in English"),
    (lambda a: a["overall_risk"]["rationale"].append("The first reader rated it medium."), "talks about the first reader"),
    (lambda a: a.update(notes="As in Oskel Bay"), "copied from the examples"),
])
def test_problems_code_can_see(change, problem: str) -> None:
    answer = model_answer()
    assert find_problems(answer, TEXT) == []
    change(answer)
    assert [p for p in find_problems(answer, TEXT) if problem in p]


def test_answers_quote_the_text_and_stay_within_the_confidence_scale() -> None:
    answer = model_answer()
    answer["overall_risk"]["confidence"] = 1.0
    answer["manipulation_signals"]["engagement_cues"] = ["Urgency: 'order before midnight...'", "Doesn't name a source, isn't clear"]
    row = asyncio.run(draft(FakeModel(answer, {**REVIEW, "confidence": 1.0}), text()))
    assert row["answer"]["overall_risk"]["confidence"] == 0.95
    assert row["answer"]["manipulation_signals"]["engagement_cues"] == [
        'Urgency: "Order before midnight"', "Doesn't name a source, isn't clear",
    ]
    assert row["problems"] == []


def test_single_quoted_words_that_are_not_in_the_text_are_a_problem() -> None:
    answer = model_answer()
    answer["manipulation_signals"]["language_cues"] = ["Fear: 'you will all die'"]
    assert find_problems(answer, TEXT)


def test_news_loses_page_notices_and_heading_marks() -> None:
    page = "Rain fell.\n\n\n== Sources ==\nThe agency\nShare this:\xa0\n\n\nGot a correction? Add the template"
    assert clean_news(page) == "Rain fell.\n\nSources\nThe agency"
    assert clean_news("Rain fell.\n\n==Sources== Share this:") == "Rain fell."


def test_picker_leaves_out_repeats_and_evaluation_cases() -> None:
    picker = Picker()
    leaked = {**text("leak"), "text": CASES[0].text}
    picker.take([leaked, text("a"), text("b")], 3)
    assert [t["id"] for t in picker.picked] == ["a"]


def test_review_sample_has_every_group_in_proportion() -> None:
    texts = [text(f"a{i}", "articles") for i in range(60)] + [text(f"b{i}", "invented") for i in range(20)]
    drafts = {t["id"]: {"answer": model_answer()} for t in texts[1:]}
    chosen = review.pick(texts, drafts, 20)
    assert [sum(t["group"] == g for t in chosen) for g in ("articles", "invented")] == [15, 5]
    assert "a0" not in {t["id"] for t in chosen}
    assert chosen == review.pick(random.sample(texts, len(texts)), drafts, 20)


def test_ollama_client_sends_the_schema_and_reports_cut_answers() -> None:
    sent = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": "{}"}, "done_reason": "stop" if len(sent) == 1 else "length"})

    llm = OllamaClient("m", transport=httpx.MockTransport(answer))
    assert asyncio.run(llm.complete(system="s", user="u", schema={"type": "object"})) == "{}"
    assert sent[0]["format"] == {"type": "object"} and sent[0]["options"]["num_ctx"] > 8192
    with pytest.raises(ProviderError):
        asyncio.run(llm.complete(system="s", user="u"))


def test_review_server_saves_answers_and_refuses_other_sites(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr(store, "REVIEWS", tmp_path / "reviews.jsonl")
    server = ThreadingHTTPServer(("127.0.0.1", 0), review.BaseHTTPRequestHandler)
    port = server.server_address[1]
    server.RequestHandlerClass = review.handler([{"id": "t1", "text": TEXT, "prompt_version": "2"}], port)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def ask(method: str, path: str, body: object = None, **headers: str) -> tuple[int, bytes]:
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        connection.request(method, path, json.dumps(body) if body is not None else None, headers)
        response = connection.getresponse()
        return response.status, response.read()

    good = {"id": "t1", "level": "high", "verdict": "good", "wrong_claims": ["C1"], "missing_claim": False, "note": ""}
    try:
        assert ask("GET", "/")[0] == 200
        assert ask("GET", "/items", Host="evil.example")[0] == 403
        assert ask("POST", "/reviews", good, Origin="https://evil.example")[0] == 403
        assert ask("POST", "/reviews", {**good, "id": "other"})[0] == 400
        assert ask("POST", "/reviews", {**good, "level": "huge"})[0] == 400
        assert ask("POST", "/reviews", good)[0] == 200
        assert json.loads(ask("GET", "/items")[1])[0]["review"] == {**good, "prompt_version": "2"}
    finally:
        server.shutdown()
        server.server_close()
    assert store.latest(store.REVIEWS) == {"t1": {**good, "prompt_version": "2"}}
    assert review.reviewed([{"id": "t1", "prompt_version": "3"}])[0]["review"] is None


def test_span_agreement_counts_overlaps() -> None:
    start = TEXT.index("before midnight")
    tagged = text(spans=[[start, start + 5, "Appeal_to_fear-prejudice"]])
    assert report.span_agreement([(tagged, model_answer())]) == (1, 1)
    assert report.span_agreement([(text(spans=[[0, 3, "Loaded_Language"]]), model_answer())]) == (0, 1)


def criteria(**answers: str) -> list[dict]:
    asked = {
        "benefits": "Does the story adequately quantify the benefits of the treatment?",
        "harms": "Does the story adequately explain/quantify the harms of the intervention?",
        "evidence": "Does the story seem to grasp the quality of the evidence? ",
        "sources": "Does the story use independent sources and identify conflicts of interest?",
        "alarm": "Does the story commit disease-mongering?",
    }
    return [{"question": asked[name], "answer": answer} for name, answer in answers.items()]


YES, NO = "Satisfactory", "Not Satisfactory"


@pytest.mark.parametrize(("answers", "kind"), [
    ({"benefits": YES, "harms": YES, "evidence": YES, "sources": YES, "alarm": YES}, "well supported"),
    ({"benefits": YES, "harms": YES, "evidence": YES, "sources": YES, "alarm": NO}, None),
    ({"benefits": YES, "harms": YES, "evidence": YES, "sources": NO}, None),
    ({"benefits": NO, "harms": NO, "evidence": NO, "sources": YES}, "poorly supported"),
    ({"benefits": NO, "harms": NO, "evidence": YES, "sources": NO}, None),
    ({"benefits": NO, "harms": "Not Applicable", "evidence": NO}, None),
])
def test_health_reviews_count_only_when_they_are_clear(answers: dict, kind: str | None) -> None:
    assert checked.health_kind(criteria(**answers)) == kind


def test_health_stories_leave_out_web_page_leftovers_and_phone_numbers() -> None:
    bad = criteria(benefits=NO, harms=NO, evidence=NO)
    bodies = {"a": "A pill works.", "b": "Title\nA pill works.", "c": "A pill works. Read more", "d": "Call 612-673-0000."}
    files = {"x/dataset/reviews/HealthStory.json": [{"news_id": k, "original_title": "Title", "criteria": bad} for k in bodies]}
    files |= {f"x/dataset/content/HealthStory/{k}.json": {"text": body} for k, body in bodies.items()}
    packed = io.BytesIO()
    with tarfile.open(fileobj=packed, mode="w:gz") as archive:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(body := json.dumps(data).encode())
            archive.addfile(info, io.BytesIO(body))
    found = checked.health_stories(random.Random(1), lambda _: packed.getvalue(), lambda _: True)
    assert {t["id"]: t["text"] for t in found} == {"health-a": "Title\n\nA pill works.", "health-b": "Title\nA pill works."}


def test_debate_passages_know_where_each_sentence_is() -> None:
    lines = ["Sentence_id,Text,Speaker,File_id,Line_number,Verdict"]
    lines += [f"{i},Sentence number {i}.,{'Ann' if i < 6 else 'Ben'},f.txt,{i},{1 if i < 4 else -1}" for i in range(12)]
    [passage] = checked.debate_passages(random.Random(1), "\n".join(lines))
    assert passage["text"].startswith("Ann: Sentence number 0. Sentence") and "\n\nBen: Sentence number 6." in passage["text"]
    assert [passage["text"][start:end] for start, end, _ in passage["human"]["sentences"]] == [f"Sentence number {i}." for i in range(12)]

    answer = {"claims": [{"quote": "number 0. Sentence number 1"}, {"quote": "Sentence number 9."}, {"quote": "not there"}]}
    assert checked.claims_against_people(passage, answer) == (1, 3, 2, 4)


def test_report_compares_each_kind_with_the_people_who_judged_it() -> None:
    answer = model_answer()  # high risk
    pairs = [(text(label="scam"), answer), (text(label="safe"), answer), (text(label="spam"), answer), (text(kind="satire"), answer)]
    results = report.against_people([*pairs, (text(kind="poorly supported"), answer), (text(kind="well supported"), answer)])
    assert [r[:2] for r in results.values()] == [(1, 1), (0, 1), (0, 1), (1, 1), (0, 0), (0, 0)]
