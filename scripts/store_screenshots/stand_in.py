"""
The real backend with a stand-in for the AI, for the store screenshots. Run by shoot.mjs, with a port as argument.

The article, the sources and the AI's answers are invented. No request leaves this computer, so it needs no API key.
"""
import json
import sys
from ipaddress import ip_address
from pathlib import Path

import httpx
import uvicorn

sys.path.insert(0, str(Path(__file__).parents[2]))
from backend import pages, search  # noqa: E402
from backend.app import app  # noqa: E402
from backend.providers import http  # noqa: E402

PILLS = {
    "claim_id": "C1",
    "quote": "Anyone on sleeping pills can stop taking them after the third cup",
    "claim_text": "People who take sleeping pills can stop after three cups of seaweed tea.",
    "claim_type": "medical_claim",
    "topic": "public_health",
    "specificity": "high",
    "checkability": "high",
    "time_sensitivity": "low",
    "potential_harm": "high",
    "risk_signals": ["Tells people to stop a medicine", "No doctor or study is named"],
    "missing_context": ["What the pills were prescribed for", "Stopping suddenly can have effects of its own"],
    "recommended_verification_steps": ["Ask a doctor or pharmacist before changing any medicine"],
    "search_queries": ["stop sleeping pills seaweed tea", "stopping sleeping pills safely"],
}
SURVEY = {
    **PILLS,
    "claim_id": "C2",
    "quote": "nine out of ten people in the village now sleep through the night",
    "claim_text": "Nine out of ten people in the village sleep through the night because of the tea.",
    "claim_type": "numerical_claim",
    "potential_harm": "medium",
    "risk_signals": ["A precise number without a source"],
    "missing_context": ["Who counted, and how many people were asked"],
    "recommended_verification_steps": ["Ask the paper where the number comes from"],
    "search_queries": ["seaweed tea village sleep survey"],
}
HISTORY = {
    **PILLS,
    "claim_id": "C3",
    "quote": "Fishing families have brewed the tea here for over a hundred years",
    "claim_text": "Local fishing families have made the tea for more than a hundred years.",
    "claim_type": "verifiable_fact",
    "topic": "other",
    "potential_harm": "low",
    "risk_signals": [],
    "missing_context": ["Age says nothing about whether it works"],
    "recommended_verification_steps": ["Check a local archive"],
    "search_queries": ["seaweed tea history fishing families"],
}
RISK = {
    "level": "high",
    "confidence": 0.86,
    "rationale": ["It tells people to stop a prescribed medicine", "Its numbers have no source"],
}
ANALYSIS = {
    "claims": [PILLS, SURVEY, HISTORY],
    "manipulation_signals": {
        "language_cues": ['Miracle wording: "washes bad nights away"'],
        "structure_cues": [],
        "source_cues": ['Vague authority: "Experts are stunned"'],
        "media_cues": [],
        "engagement_cues": ['Push to share: "Send this to someone who can\'t sleep"'],
    },
    "transparency": {"primary_sources_cited": "none", "evidence_quality_notes": ["No study, doctor or survey is named"]},
    "ai_generated": {"verdict": "unclear", "confidence": 0.4, "signals": []},
    "uncertainty_and_limits": ["The picture on the page was not checked."],
    "overall_risk": RISK,
    "summary": "A story about a sleep remedy that tells readers to drop their medicine and names no source for it.",
    "notes": "",
}
REVIEW = {
    "corrections": [], "risk_level": RISK["level"], "confidence": RISK["confidence"], "rationale": RISK["rationale"],
    "summary": "",
}

STOPPING = "https://sleep-desk.example/stopping"
TEAS = "https://pharmacy-notes.example/teas"
SHORE = "https://shore-kitchen.example/history"
SOURCES = {
    STOPPING: ("Stopping sleeping pills", [
        "People who take sleeping pills every night should not stop them suddenly. Bad nights often come back for a "
        "while, and some people feel unwell.",
        "Talk to a doctor or pharmacist first. They can help you lower the dose of the pills in small steps.",
        "We found no study in which tea, seaweed or any other drink replaced sleeping pills.",
    ]),
    TEAS: ("Teas and sleeping pills", [
        "Readers often ask if a cup of tea can take the place of sleeping pills. No tea, with or without seaweed, has "
        "been shown to do the job of a prescribed sleeping pill.",
        "Seaweed can hold a lot of iodine, so several cups a day may be too much for people who take some medicines.",
    ]),
    SHORE: ("Seaweed tea, a short history", [
        "Fishing families along this coast have made seaweed tea for more than a hundred years, mostly to warm up "
        "after a night at sea.",
        "Old recipe books from the village describe the tea as a warm drink, and say nothing about sleep.",
    ]),
}
# What a look-up finds for a claim: a summary, then (source, quote, stance, note).
READINGS = {
    PILLS["claim_text"]: ("Both sources say sleeping pills should not be swapped for tea or stopped suddenly.", [
        (STOPPING, "People who take sleeping pills every night should not stop them suddenly.", "contradicts",
         "Advises against stopping at once."),
        (TEAS, "No tea, with or without seaweed, has been shown to do the job of a prescribed sleeping pill.", "contradicts",
         "No tea is known to replace the pills."),
    ]),
    HISTORY["claim_text"]: ("One source confirms that the drink is that old.", [
        (SHORE, "Fishing families along this coast have made seaweed tea for more than a hundred years", "supports",
         "Confirms the age of the drink."),
    ]),
}


def found_for(message: str) -> tuple:
    return next((found for claim, found in READINGS.items() if claim in message), ("", []))


def read_sources(message: str) -> dict:
    """Quotes for the claim in the message. The backend names the sources S1, S2 and so on, each with its title."""
    summary, quotes = found_for(message)
    names = {}
    for number in range(1, 9):
        _, found, block = message.partition(f"\nS{number}:\n")
        if found:
            names[block.split("Title: ", 1)[1].split("\n", 1)[0]] = f"S{number}"
    return {
        "quotes": [
            {"source": names[SOURCES[url][0]], "quote": quote, "stance": stance, "note": note}
            for url, quote, stance, note in quotes
        ],
        "summary": summary,
        "gaps": [],
    }


def answer(request: httpx.Request) -> httpx.Response:
    """What the AI provider would send back."""
    body = json.loads(request.content)
    usage = {"input_tokens": len(request.content) // 4, "output_tokens": 600}  # about as much as a real one would use
    if body.get("tools"):
        urls = [{"url": url} for url, *_ in found_for(body["input"])[1]]
        return httpx.Response(200, json={"usage": usage, "output": [{"type": "web_search_call", "action": {"sources": urls}}]})
    wanted = body["text"]["format"]["schema"]["properties"]
    if "claims" in wanted:
        reply = ANALYSIS
    elif "corrections" in wanted:
        reply = REVIEW
    else:
        reply = read_sources(body["input"][0]["content"][0]["text"])
    message = {"type": "message", "content": [{"type": "output_text", "text": json.dumps(reply)}]}
    return httpx.Response(200, json={"status": "completed", "usage": usage, "output": [message]})


def open_source(request: httpx.Request) -> httpx.Response:
    if str(request.url) not in SOURCES:
        return httpx.Response(404)
    title, paragraphs = SOURCES[str(request.url)]
    text = "".join(f"<p>{p}</p>" for p in paragraphs)
    head = f'<title>{title}</title><meta property="article:published_time" content="2026-10-14">'
    body = f"<article><h1>{title}</h1>{text}</article>"
    return httpx.Response(200, html=f"<html><head>{head}</head><body>{body}</body></html>")


async def find_addresses(host: str, port: int) -> list:
    return [ip_address("93.184.215.14")]  # a public one, because invented names are not in any DNS


NOTHING_FOUND = {"query": {"search": []}, "resultList": {"result": []}}
http.transport = httpx.MockTransport(answer)
search.transport = httpx.MockTransport(lambda request: httpx.Response(200, json=NOTHING_FOUND))
pages.transport = httpx.MockTransport(open_source)
pages.find_addresses = find_addresses

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]), log_level="warning")
