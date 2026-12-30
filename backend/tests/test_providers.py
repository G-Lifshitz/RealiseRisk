"""Adapters: what is sent to each provider, how answers are read, and how failures are reported."""
from __future__ import annotations

import asyncio
import base64
import logging
import traceback

import httpx
import pytest

from backend.models import ModelAnalysis
from backend.prompts import ANALYSIS_SYSTEM, READING_SYSTEM, REVIEW_SYSTEM, VISION_SYSTEM
from backend.providers import http as provider_http
from backend.providers.base import ImageInput, ProviderError
from backend.providers.factory import _CLIENTS
from backend.providers.registry import PROVIDERS
from backend.providers.schema import portable_schema

KEY = "fake-user-key"
SCHEMA = {
    "type": "object",
    "properties": {"score": {"type": "number", "minimum": 0, "maximum": 1}, "tag": {"$ref": "#/$defs/Tag"}},
    "required": ["score"],
    "$defs": {"Tag": {"enum": ["a", "b"], "type": "string"}},
}
PORTABLE = {
    "type": "object",
    "properties": {
        "score": {"type": "number", "description": "minimum: 0; maximum: 1"},
        "tag": {"type": "string", "enum": ["a", "b"]},
    },
    "required": ["score", "tag"],
    "additionalProperties": False,
}
IMAGE = ImageInput(data=b"pixels", mime="image/png")
PIXELS = base64.b64encode(b"pixels").decode()

ANSWERS = {
    "anthropic": {"stop_reason": "end_turn", "content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": "{}"}]},
    "gemini": {"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": "hm", "thought": True}, {"text": "{}"}]}}]},
    "responses": {
        "status": "completed",
        "output": [{"type": "reasoning"}, {"type": "message", "content": [{"type": "output_text", "text": "{}"}]}],
    },
    "chat": {"choices": [{"finish_reason": "stop", "message": {"content": "{}"}}]},
    "ollama": {"done_reason": "stop", "message": {"content": "{}"}},
}


def make(provider_id: str, model: str = ""):
    info = PROVIDERS[provider_id]
    base_url = info.base_url or "https://llm.example/v1"
    return _CLIENTS[info.api](info, model=model or info.default_model or "m", key=KEY, base_url=base_url)


def ask(client, **kwargs) -> str:
    return asyncio.run(client.complete(system="Be exact.", user="Hello", **kwargs))


def failure(client, **kwargs) -> ProviderError:
    with pytest.raises(ProviderError) as e:
        ask(client, **kwargs)
    return e.value


@pytest.mark.parametrize("provider_id", PROVIDERS)
def test_every_provider_sends_the_key_in_a_header_and_reads_the_answer(provider, provider_id):
    client = make(provider_id)
    provider.reply(ANSWERS[client.info.api])
    assert ask(client, schema=SCHEMA, images=[IMAGE]) == "{}"
    sent = provider.requests[0]
    assert sent.url.host == httpx.URL(client.base_url).host
    assert KEY in " ".join(sent.headers.values())
    assert KEY not in str(sent.url) and KEY.encode() not in sent.content
    assert PIXELS.encode() in sent.content
    assert b"temperature" not in sent.content


def test_anthropic_request(provider):
    provider.reply(ANSWERS["anthropic"])
    ask(make("anthropic", "claude-opus-5-6"), schema=SCHEMA, images=[IMAGE], max_tokens=100)
    sent, body = provider.requests[0], provider.body()
    assert str(sent.url) == "https://api.anthropic.com/v1/messages"
    assert sent.headers["authorization"] == f"Bearer {KEY}"
    assert sent.headers["anthropic-version"] == "2026-10-21"
    assert body["system"] == "Be exact."
    assert body["max_tokens"] > 100  # room for thinking
    assert body["output_config"] == {"format": {"type": "json_schema", "schema": PORTABLE}}
    image, text = body["messages"][0]["content"]
    assert image["source"] == {"type": "base64", "media_type": "image/png", "data": PIXELS}
    assert text == {"type": "text", "text": "Hello"}
    assert body["fallbacks"] == "default" and "server-side-fallback" in sent.headers["anthropic-beta"]


def test_anthropic_fallback_is_left_out_for_models_without_it(provider):
    provider.reply(ANSWERS["anthropic"])
    ask(make("anthropic", "claude-haiku-5-5"))
    assert "fallbacks" not in provider.body() and "anthropic-beta" not in provider.requests[0].headers


def test_gemini_request(provider):
    provider.reply(ANSWERS["gemini"])
    ask(make("gemini"), schema=SCHEMA, images=[IMAGE])
    sent, body = provider.requests[0], provider.body()
    assert sent.url.path == "/v1beta/models/gemini-helium:generateContent"
    assert sent.headers["x-goog-api-key"] == KEY
    assert body["systemInstruction"] == {"parts": [{"text": "Be exact."}]}
    assert body["contents"][0]["parts"] == [
        {"inlineData": {"mimeType": "image/png", "data": PIXELS}}, {"text": "Hello"},
    ]
    assert body["generationConfig"]["responseFormat"] == {"text": {"mimeType": "APPLICATION_JSON", "schema": PORTABLE}}


def test_openai_request(provider):
    provider.reply(ANSWERS["responses"])
    ask(make("openai"), schema=SCHEMA, images=[IMAGE])
    body = provider.body()
    assert str(provider.requests[0].url) == "https://api.openai.com/v1/responses"
    assert body["store"] is False
    assert body["text"]["format"] == {"type": "json_schema", "name": "result", "schema": PORTABLE, "strict": True}
    # GPT-6.2 and later never reuse what is in the `instructions` field.
    assert "instructions" not in body and body["prompt_cache_options"] == {"mode": "explicit"}
    assert body["input"] == [
        {"role": "developer", "content": [
            {"type": "input_text", "text": "Be exact.", "prompt_cache_breakpoint": {"mode": "explicit"}},
        ]},
        {"role": "user", "content": [
            {"type": "input_text", "text": "Hello"},
            {"type": "input_image", "image_url": f"data:image/png;base64,{PIXELS}"},
        ]},
    ]


@pytest.mark.parametrize("model, takes_marks", [
    ("gpt-6.2-sol", True), ("gpt-6-luna", True), ("gpt-5.6", True), ("gpt-5.10", True),
    ("gpt-5.5", False), ("gpt-5", False), ("gpt-4o", False), ("o3", False),
])
def test_openai_models_that_reject_cache_marks_do_not_get_them(provider, model, takes_marks):
    provider.reply(ANSWERS["responses"])
    ask(make("openai", model))
    body = provider.body()
    assert body["input"][0]["content"][0]["text"] == "Be exact."
    assert ("prompt_cache_breakpoint" in str(body["input"])) == ("prompt_cache_options" in body) == takes_marks
    assert ("prompt_cache_key" in body) != takes_marks


def test_grok_gets_its_instructions_in_their_own_field(provider):
    provider.reply(ANSWERS["responses"])
    ask(make("xai"))
    body = provider.body()
    assert body["instructions"] == "Be exact." and "cache" not in str(body)
    assert [message["role"] for message in body["input"]] == ["user"]


def test_chat_request(provider):
    provider.reply(ANSWERS["chat"])
    ask(make("mistral"), schema=SCHEMA)
    body = provider.body()
    assert body["messages"] == [{"role": "system", "content": "Be exact."}, {"role": "user", "content": "Hello"}]
    assert body["response_format"]["json_schema"]["schema"] == PORTABLE
    assert "max_tokens" in body


def test_ollama_request(provider):
    provider.reply(ANSWERS["ollama"])
    ask(make("ollama"), schema=SCHEMA, images=[IMAGE])
    body = provider.body()
    assert str(provider.requests[0].url) == "http://localhost:11434/api/chat"
    assert body["messages"] == [
        {"role": "system", "content": "Be exact."}, {"role": "user", "content": "Hello", "images": [PIXELS]},
    ]
    assert body["format"] == PORTABLE
    assert body["think"] is False and body["stream"] is False


@pytest.mark.parametrize("text", ["", "word " * 3000, "word " * 12_000, "\u05de\u05d9\u05dc\u05d4 " * 6000])
def test_ollama_is_asked_for_enough_room(provider, text):
    provider.reply(ANSWERS["ollama"])
    asyncio.run(make("ollama").complete(system=ANALYSIS_SYSTEM, user=text))
    options = provider.body()["options"]
    words = (len(ANALYSIS_SYSTEM) + len(text)) / 4  # tokens, roughly
    assert options["num_ctx"] >= max(16_384, words + options["num_predict"])


def test_ollama_says_how_to_get_a_missing_model(provider):
    provider.reply({"error": "model 'gemma4:26b' not found"}, status=404)
    e = failure(make("ollama"))
    assert e.code == "model_not_found" and "ollama pull gemma4:26b" in e.message


def test_groq_uses_its_vision_model_only_for_images(provider):
    for _ in range(3):
        provider.reply(ANSWERS["chat"])
    ask(make("groq"))
    ask(make("groq"), images=[IMAGE])
    ask(make("groq", "my-model"), images=[IMAGE])
    assert [provider.body(i)["model"] for i in range(3)] == ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "my-model"]


def test_deepseek_gets_the_schema_in_the_prompt(provider):
    provider.reply(ANSWERS["chat"])
    ask(make("deepseek"), schema=SCHEMA)
    body = provider.body()
    assert body["response_format"] == {"type": "json_object"}
    assert '"score"' in body["messages"][0]["content"]


def test_schema_falls_back_to_the_prompt_when_the_model_rejects_it(provider):
    provider.reply({"error": {"message": "response_format is not supported"}}, status=400)
    provider.reply({"choices": [{"message": {"content": '```json\n{"score": 1}\n```'}}]})
    assert ask(make("custom"), schema=SCHEMA) == '{"score": 1}'
    assert "response_format" not in provider.body(1)
    assert "JSON schema" in provider.body(1)["messages"][0]["content"]


def test_analysis_schema_can_be_converted():
    schema = portable_schema(ModelAnalysis.model_json_schema())
    assert schema and "$ref" not in str(schema) and "'minimum'" not in str(schema)


def test_schema_conversion_keeps_nullable_and_refuses_what_it_cannot_express():
    nullable = {"type": "object", "properties": {"a": {"anyOf": [{"type": "string"}, {"type": "null"}], "default": None}}}
    assert portable_schema(nullable)["properties"]["a"] == {"anyOf": [{"type": "string"}, {"type": "null"}]}
    assert portable_schema(nullable)["required"] == ["a"]
    node = {"type": "object", "properties": {"child": {"$ref": "#/$defs/Node"}}}
    assert portable_schema({**node, "$defs": {"Node": node}}) is None
    assert portable_schema({"type": "object", "additionalProperties": {"type": "string"}}) is None


@pytest.mark.parametrize(
    "provider_id, answer, code",
    [
        ("anthropic", {"stop_reason": "refusal", "content": []}, "refused"),
        ("anthropic", {"stop_reason": "max_tokens", "content": [{"type": "text", "text": "{"}]}, "truncated"),
        ("anthropic", {"stop_reason": "end_turn", "content": []}, "empty"),
        ("gemini", {"promptFeedback": {"blockReason": "SAFETY"}}, "refused"),
        ("gemini", {"candidates": [{"finishReason": "MAX_TOKENS", "content": {}}]}, "truncated"),
        ("gemini", {"candidates": []}, "empty"),
        ("openai", {"output": [{"type": "message", "content": [{"type": "refusal", "refusal": "no"}]}]}, "refused"),
        ("openai", {"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"}}, "truncated"),
        ("openai", {"status": "completed", "output": []}, "empty"),
        ("mistral", {"choices": [{"finish_reason": "content_filter", "message": {}}]}, "refused"),
        ("mistral", {"choices": [{"finish_reason": "length", "message": {"content": "{"}}]}, "truncated"),
        ("deepseek", {"choices": [{"finish_reason": "stop", "message": {"content": " "}}]}, "empty"),
        ("ollama", {"done_reason": "length", "message": {"content": "{"}}, "truncated"),
        ("openrouter", {"error": {"code": 402, "message": "no credits"}}, "no_credit"),
    ],
)
def test_unusable_answers_are_clear_errors(provider, provider_id, answer, code):
    provider.reply(answer)
    assert failure(make(provider_id)).code == code


def test_anthropic_schema_failure_is_retried_without_it(provider):
    provider.reply({"stop_reason": "schema_enforcement_failed", "content": [{"type": "text", "text": "bad"}]})
    provider.reply(ANSWERS["anthropic"])
    assert ask(make("anthropic"), schema=SCHEMA) == "{}"
    assert "output_config" not in provider.body(1)


@pytest.mark.parametrize(
    "status, error, code, http_status",
    [
        (401, {"message": f"Incorrect API key provided: {KEY}"}, "invalid_key", 401),
        (400, {"status": "INVALID_ARGUMENT", "details": [{"reason": "API_KEY_INVALID"}]}, "invalid_key", 401),
        (403, {"message": "no access"}, "invalid_key", 401),
        (402, {"message": "pay"}, "no_credit", 402),
        (429, {"code": "insufficient_quota"}, "no_credit", 402),
        (400, {"message": "Your credit balance is too low"}, "no_credit", 402),
        (404, {"message": "not here"}, "model_not_found", 404),
        (413, {"message": "big"}, "unsupported", 413),
        (504, {"message": "slow"}, "timeout", 504),
        (500, {"message": "oops"}, "provider_unavailable", 502),
        (529, {"type": "overloaded_error"}, "provider_unavailable", 502),
        (429, {"message": "slow down"}, "rate_limited", 429),
        (302, {}, "provider_unavailable", 502),
    ],
)
def test_error_codes_are_stable_and_never_quote_the_provider(provider, caplog, status, error, code, http_status):
    caplog.set_level(logging.DEBUG)
    for _ in range(2):
        provider.reply({"error": {**error, "echo": KEY}}, status=status)
    client = make("openai")
    e = failure(client)
    assert (e.code, e.status) == (code, http_status)
    shown = "".join(traceback.format_exception(e)) + repr(e.__context__) + repr(client) + caplog.text
    assert KEY not in shown and "echo" not in shown


def test_image_rejection_points_to_the_model(provider):
    provider.reply({"error": {"message": "no images"}}, status=400)
    e = failure(make("custom"), images=[IMAGE])
    assert e.code == "unsupported" and "accepts images" in e.message


def test_busy_provider_is_retried_once(provider):
    provider.reply({}, status=529, headers={"Retry-After": "0"})
    provider.reply(ANSWERS["anthropic"])
    assert ask(make("anthropic")) == "{}"


@pytest.mark.parametrize(
    "status, headers, body",
    [
        (429, {"Retry-After": "300"}, {}),
        (429, {}, {"error": {"code": "insufficient_quota"}}),
        (500, {"x-should-retry": "false"}, {}),
        (401, {}, {}),
    ],
)
def test_pointless_retries_are_skipped(provider, status, headers, body):
    provider.reply(body, status=status, headers=headers)
    e = failure(make("openai"))
    assert len(provider.requests) == 1
    if "Retry-After" in headers:
        assert "300 seconds" in e.message


@pytest.mark.parametrize(
    "error, code", [(httpx.ReadTimeout, "timeout"), (httpx.ConnectError, "provider_unavailable")]
)
def test_network_problems(monkeypatch, error, code):
    def fail(request):
        raise error(f"about {KEY}")

    monkeypatch.setattr(provider_http, "transport", httpx.MockTransport(fail))
    e = failure(make("openai"))
    assert e.code == code and e.__context__ is None


def test_model_lists(provider):
    provider.reply({"data": [{"id": "gpt-b"}, {"id": "gpt-a"}, {"id": "whisper-1"}, {"id": "text-embedding-3"}]})
    assert [m["id"] for m in asyncio.run(make("openai").list_models())] == ["gpt-a", "gpt-b"]

    provider.reply({"data": [{"id": "claude-x", "display_name": "Claude X"}]})
    assert asyncio.run(make("anthropic").list_models()) == [{"id": "claude-x", "name": "Claude X"}]

    provider.reply({"data": [{"id": "gemma4:26b"}]})
    assert asyncio.run(make("ollama").list_models()) == [{"id": "gemma4:26b", "name": "gemma4:26b"}]
    assert provider.requests[-1].url.path == "/v1/models"

    chat = {"name": "models/gemini-x", "displayName": "Gemini X", "supportedGenerationMethods": ["generateContent"]}
    provider.reply({"models": [chat, {"name": "models/aqa", "supportedGenerationMethods": ["generateAnswer"]}]})
    assert asyncio.run(make("gemini").list_models()) == [{"id": "gemini-x", "name": "Gemini X"}]

    provider.reply({"data": [{"id": "a", "capabilities": {"completion_chat": True}},
                             {"id": "b", "capabilities": {"completion_chat": False}}]})
    assert [m["id"] for m in asyncio.run(make("mistral").list_models())] == ["a"]


def test_openrouter_key_is_checked_because_its_model_list_is_public(provider):
    provider.reply({"error": {"message": "bad key"}}, status=401)
    with pytest.raises(ProviderError) as e:
        asyncio.run(make("openrouter").list_models())
    assert e.value.code == "invalid_key"
    assert provider.requests[0].url.path == "/api/v1/key"


@pytest.mark.parametrize("provider_id", [p.id for p in PROVIDERS.values() if p.transcribe_model])
def test_transcription(provider, provider_id):
    client = make(provider_id)
    reply = {"candidates": [{"content": {"parts": [{"text": "Hi"}]}}]} if provider_id == "gemini" else {"text": " Hi "}
    provider.reply(reply)
    assert asyncio.run(client.transcribe(b"sound", "video.m4a", "audio/m4a")) == "Hi"


# --- Web search ---

SEARCHES = {
    "openai": {
        "output": [
            {"type": "web_search_call", "action": {"type": "search", "sources": [{"type": "url", "url": "https://b.example/"}]}},
            {"type": "message", "content": [{"type": "output_text", "text": "https://invented.example/", "annotations": [
                {"type": "url_citation", "url": "https://a.example/"}, {"type": "url_citation", "url": "https://b.example/"},
            ]}]},
        ],
    },
    "xai": {"output": [{"type": "message", "content": []}], "citations": ["https://a.example/", "https://b.example/"]},
    "anthropic": {
        "stop_reason": "end_turn",
        "content": [
            {"type": "text", "text": "I will search."},
            {"type": "web_search_tool_result", "content": {"type": "web_search_tool_result_error", "error_code": "x"}},
            {"type": "web_search_tool_result", "content": [
                {"type": "web_search_result", "url": "https://a.example/", "title": "A"},
                {"type": "web_search_result", "url": "https://b.example/", "title": "B"},
            ]},
        ],
    },
    "openrouter": {
        "choices": [{"message": {"content": "https://invented.example/", "annotations": [
            {"type": "url_citation", "url_citation": {"url": "https://a.example/"}},
            {"type": "url_citation", "url_citation": {"url": "https://b.example/"}},
        ]}}],
    },
}


def test_web_search_is_tested_for_every_provider_that_has_it():
    assert set(SEARCHES) == {i for i, info in PROVIDERS.items() if info.web_search}


@pytest.mark.parametrize("provider_id", SEARCHES)
def test_web_search_returns_only_addresses_the_search_found(provider, provider_id):
    provider.reply(SEARCHES[provider_id])
    client = make(provider_id)
    urls = asyncio.run(client.search_web(system="Find pages.", user="Claim: x"))
    assert urls == ["https://a.example/", "https://b.example/"]
    sent = provider.body()
    assert "web" in str(sent.get("tools") or sent.get("plugins"))
    assert ("include" in sent) == (provider_id == "openai")


def test_claude_searches_with_the_cheap_model_and_answers_with_the_chosen_one(provider):
    provider.reply(SEARCHES["anthropic"])
    provider.reply(ANSWERS["anthropic"])
    client = make("anthropic", "claude-opus-5-6")
    asyncio.run(client.search_web(system="Find pages.", user="Claim: x"))
    ask(client)
    assert [provider.body(i)["model"] for i in (0, 1)] == ["claude-haiku-5-5", "claude-opus-5-6"]
    assert provider.body(0)["tools"][0]["max_uses"] == 2


def test_claude_searches_with_the_chosen_model_if_the_cheap_one_is_not_available(provider):
    provider.reply({"error": {"type": "not_found_error"}}, status=404)
    provider.reply(SEARCHES["anthropic"])
    assert asyncio.run(make("anthropic", "claude-opus-5-6").search_web(system="Find pages.", user="Claim: x"))
    assert provider.body()["model"] == "claude-opus-5-6"


def test_a_bad_key_is_not_tried_twice(provider):
    provider.reply({"error": {"type": "authentication_error"}}, status=401)
    with pytest.raises(ProviderError):
        asyncio.run(make("anthropic").search_web(system="Find pages.", user="Claim: x"))
    assert len(provider.requests) == 1


def test_only_long_instructions_are_kept_for_the_next_check(provider):
    long = "Be exact. " * 1000
    for system in ("Be exact.", long):
        provider.reply(ANSWERS["anthropic"])
        asyncio.run(make("anthropic").complete(system=system, user="Hello"))
    assert provider.body(0)["system"] == "Be exact."
    assert provider.body(1)["system"] == [{"type": "text", "text": long, "cache_control": {"type": "ephemeral"}}]


@pytest.mark.parametrize("system, is_kept", [
    (ANALYSIS_SYSTEM, True), (REVIEW_SYSTEM, True), (READING_SYSTEM, True), (VISION_SYSTEM, False),
])
def test_instructions_long_enough_for_claude_to_store_are_kept(provider, system, is_kept):
    provider.reply(ANSWERS["anthropic"])
    asyncio.run(make("anthropic").complete(system=system, user="Hello"))
    assert isinstance(provider.body()["system"], list) is is_kept
