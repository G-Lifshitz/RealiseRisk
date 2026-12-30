"""
What each allowed value means. The names match the Literal types in backend/models.py,
and a test fails if a value is added there without a definition here.
"""
from __future__ import annotations

from typing import Dict

RISK_LEVEL = {
    "high": (
        "both of these hold. First, a consequential claim (health, money, safety, voting, a serious accusation) is likely to "
        "mislead. Second, the content contradicts well-established knowledge, states the claim as certain with no usable "
        "support, or uses a deception tactic: invented or anonymous authority, impersonation, discouraging people from "
        "checking, pressure to pay or hand over personal data. Scams are high even when they contain few claims."
    ),
    "medium": (
        "a claim that matters lacks support or important context, or the framing goes clearly beyond the evidence, but either "
        "the stakes are modest or part of the support holds up. This includes a report that names its source but says or "
        "suggests that a treatment, test, product or investment works, and leaves out most of what a reader needs to judge "
        "that: how big the benefit is, the harms or risks, and how strong the evidence is."
    ),
    "low": (
        "the main claims are attributed to sources a reader could find and nothing important about them is left out, or are "
        "everyday statements with little at stake, or "
        "the content is plainly opinion, personal experience, fiction or recognizable satire, and no deception tactic is used."
    ),
    "unknown": (
        "there is too little to assess: a greeting, a fragment, unreadable text, or a page without real content, such as an "
        "error message. A short message that makes a clear claim or pitch can still be rated, and complete content without "
        "claims, such as satire or opinion, is low. Do not use unknown because a topic is unfamiliar or recent."
    ),
}

CLAIM_TYPE = {
    "quote_claim": "the point is that a person or organization said something",
    "medical_claim": "health, treatment, diet, drugs, safety of a product for the body",
    "legal_claim": "what a law, court, right or official rule says or requires",
    "financial_claim": "returns, prices, investments, debts, offers or advice about money",
    "numerical_claim": "a number, rate or ranking carries the claim, and no type above fits",
    "causal_claim": "one thing causes or prevents another",
    "identity_claim": "who someone is, what they belong to, or that an account or image is who it says it is",
    "prediction": "about the future, so it cannot be settled yet; a report that something was agreed, announced or decided is a verifiable_fact",
    "call_to_action": "urges the reader to do something that has consequences, such as pay, share, stop a treatment or not vote",
    "opinion_or_value": "a judgment of taste, morality or policy; include one only when the content's main message depends on it",
    "verifiable_fact": "any other statement about an event or state of the world that evidence could settle",
    "other": "none of the above",
}

TOPIC = {
    "public_health": "disease, medicine, nutrition, health policy",
    "politics": "government, parties, elections, public policy, local councils",
    "conflict": "war, armed groups, terrorism, civil unrest",
    "crime": "offenses, policing, courts, fraud cases",
    "finance": "markets, companies' money, personal finance, prices",
    "climate": "climate, weather, energy transition, environment",
    "science": "research outside health and climate",
    "tech": "software, devices, AI, internet platforms",
    "entertainment": "celebrities, film, music, games, sport",
    "other": "none of the above",
}

SPECIFICITY = {
    "high": "names who, what, when or how much, precisely enough to be shown wrong",
    "medium": "some detail, but a key part is missing",
    "low": "vague, such as 'experts say' or 'many people'",
}

CHECKABILITY = {
    "high": "an ordinary reader could settle it with a public source in a few minutes",
    "medium": "it takes several sources, specialist knowledge or a request to someone",
    "low": "no public evidence could settle it, for example private events or the far future",
}

TIME_SENSITIVITY = {
    "high": "could change or expire within days, such as breaking news, offers, alerts, voting information",
    "medium": "could change within months, such as prices, office holders, ongoing studies",
    "low": "stable for years",
}

POTENTIAL_HARM = {
    "high": "could lead to injury, untreated illness, serious money loss, a lost vote, or harassment of a person or group",
    "medium": "could lead to a poor decision, limited money loss or damage to a reputation",
    "low": "little would happen beyond being misinformed",
}

PRIMARY_SOURCES_CITED = {
    "strong": "the main claims name or link specific documents, data, studies or on-record people, enough to find each one",
    "moderate": "some main claims have a source a reader could find, or sources are named but hard to locate",
    "weak": "only vague references, such as 'a study' or 'officials say'",
    "none": "no source for claims that need one",
    "unknown": "cannot be judged, because there are no claims that need a source or only part of the item is available",
}

AI_VERDICT = {
    "likely_ai": (
        "direct evidence only: leftover chatbot text ('as an AI language model', an unfilled '[insert name]'), a disclosure "
        "by the author, or a generator's label or watermark. Style alone never reaches this value."
    ),
    "possibly_ai": (
        "several independent hints that are hard to explain otherwise. For text: generic claims with no concrete detail, "
        "repeated sentence templates and clusters of stock phrases, together. For images: two or more clear visual artifacts."
    ),
    "unclear": (
        "the normal answer when evidence is weak or mixed, the text is under about 80 words, or the writing is formal, "
        "translated, edited, transcribed, or by someone who may not be a native writer."
    ),
    "likely_human": (
        "concrete signs of an individual author: first-hand specifics, an idiosyncratic voice, spontaneous slips or asides. "
        "These can be imitated, so keep confidence at 0.7 or lower."
    ),
}

SOURCE_TYPE = {
    "text": (
        "text a user pasted. You do not know where it came from or whether it is complete. An author, date or link may simply "
        "not have been copied, so do not report that one is missing or treat it as a warning sign."
    ),
    "article": (
        "text extracted from a web page. Extraction can drop links, captions, author boxes and tables, and can leave in menu "
        "or ad text. Do not conclude that sources were not linked; judge how the text attributes its claims. Compare the "
        "page title in the metadata with the body: a title that promises more than the body supports is a structure cue."
    ),
    "social_post": (
        "a single post without its thread, replies, images or linked page. Short, informal and unsourced is normal here and "
        "is not a risk by itself. Judge what the post asserts and what it pushes people to do. If it depends on something you "
        "cannot see, say so in uncertainty_and_limits."
    ),
    "image": (
        "a description of an image you cannot see, written by an earlier step. 'Visible text' is what the image says; the other "
        "parts are the describer's observations. Claims come from the visible text, or from what the image is plainly meant to "
        "show. Copy quote from the visible text, or use \"\" when the claim is purely visual. Base ai_generated on the listed "
        "labels and artifacts only, never on how the description is written. Visual misinformation often reuses a real picture "
        "with a wrong caption, so suggest a reverse image search when origin matters."
    ),
    "video_transcript": (
        "an automatic speech transcript. Expect misheard names and numbers, missing punctuation and no speaker labels, and do "
        "not treat those as signs of deception or of AI. You cannot see the picture or hear the tone, so irony may be lost: say "
        "so when it matters. If a number or name looks misheard, note that instead of rating it as false. Use ai_generated "
        "'unclear' unless the transcript contains direct evidence."
    ),
}

CORRECTION_ACTION = {
    "remove": (
        "the content does not make this claim: it is invented, attributed to the wrong person, a joke or opinion read as fact, "
        "or something the author reports in order to reject it"
    ),
    "change": "the claim is really made, but its wording or one of its listed items is wrong",
}


def bullets(definitions: Dict[str, str], indent: str = "") -> str:
    return "\n".join(f"{indent}- {value}: {meaning}" for value, meaning in definitions.items())

STANCE: Dict[str, str] = {
    "supports": "it says the same as the claim, from its own knowledge, data or reporting.",
    "contradicts": "it cannot be right together with the claim, or it says there is no evidence for it.",
    "context": "a reader should know it, but it settles nothing: a condition, a missing detail, a related case.",
}
