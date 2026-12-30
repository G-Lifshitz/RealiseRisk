"""How keys, base URLs and origins are handled at the API's edge."""
from __future__ import annotations

import asyncio
import socket

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from backend import app as app_module
from backend.origins import allowed_origins
from backend.providers import ProviderError, client_from_request
from backend.providers import factory

KEY = "fake-user-key"
SERVER_KEY = "server-key"  # set by the `client` fixture
EXTENSION = "chrome-extension://" + "a" * 32


def resolve(headers: dict, host: str = "127.0.0.1"):
    raw = [(k.lower().encode(), v.encode()) for k, v in headers.items()]
    request = Request({"type": "http", "method": "POST", "path": "/", "headers": raw, "client": (host, 1)})
    return asyncio.run(client_from_request(request))


@pytest.fixture
def dns(monkeypatch):
    """Make every host name resolve to one address."""
    def use(address: str) -> None:
        async def fake(self, host, port, **kwargs):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port))]
        monkeypatch.setattr(asyncio.BaseEventLoop, "getaddrinfo", fake)
    return use


def test_providers_lists_everything_but_keys(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "another-server-key")
    r = client.get("/providers")
    data = r.json()
    by_id = {p["id"]: p for p in data["providers"]}
    assert data["default_provider"] == "openai"
    assert {"openai", "anthropic", "gemini", "ollama", "custom"} <= set(by_id)
    assert by_id["gemini"]["server_key"] is True and by_id["anthropic"]["server_key"] is False
    assert by_id["ollama"]["needs_key"] is False
    assert SERVER_KEY not in r.text


@pytest.mark.parametrize("env, address", [
    ({}, None),
    ({"OLLAMA_BASE_URL": "http://localhost:11434"}, "this_computer"),
    ({"OLLAMA_BASE_URL": "http://10.0.0.5:11434"}, "elsewhere"),
    ({"OLLAMA_MODEL": "gpt-oss:120b-cloud"}, "elsewhere"),
])
def test_apps_learn_if_the_servers_own_ai_is_on_its_computer(client, monkeypatch, env, address):
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    r = client.get("/providers")
    assert {p["id"]: p for p in r.json()["providers"]}["ollama"]["server_address"] == address
    assert "10.0.0.5" not in r.text


def test_apps_learn_which_model_the_server_is_set_up_with(client, monkeypatch):
    monkeypatch.setenv("OPENROUTER_MODEL", "meta/some-model:free")
    models = {p["id"]: p["server_model"] for p in client.get("/providers").json()["providers"]}
    assert models["openrouter"] == "meta/some-model:free" and models["mistral"] is None


def test_key_test_returns_models_and_uses_the_users_key(client, provider):
    provider.reply({"data": [{"id": "claude-x", "display_name": "Claude X"}]})
    r = client.post("/providers/test", headers={"X-AI-Provider": "anthropic", "X-AI-Key": KEY})
    assert r.json() == {
        "provider": "anthropic", "default_model": "claude-haiku-5-5", "models": [{"id": "claude-x", "name": "Claude X"}],
    }
    assert provider.requests[0].method == "GET"
    assert provider.requests[0].headers["authorization"] == f"Bearer {KEY}"


def test_bad_key_is_reported_without_the_key(client, provider, caplog):
    caplog.set_level("DEBUG")
    provider.reply({"error": {"message": f"Incorrect API key provided: {KEY}"}}, status=401)
    r = client.post("/providers/test", headers={"X-AI-Provider": "openai", "X-AI-Key": KEY})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "invalid_key"
    assert KEY not in r.text + caplog.text


def test_model_list_can_be_fetched_before_a_model_is_chosen(client, provider):
    headers = {"X-AI-Provider": "custom", "X-AI-Base-Url": "http://localhost:1234/v1"}
    provider.reply({"data": [{"id": "local"}]})
    assert client.post("/providers/test", headers=headers).json()["models"] == [{"id": "local", "name": "local"}]
    assert "Pick a model" in client.post("/analyze/text", json={"text": "hi"}, headers=headers).json()["error"]["message"]


@pytest.mark.parametrize(
    "headers, code",
    [
        ({"X-AI-Provider": "nope"}, "bad_request"),
        ({"X-AI-Key": KEY}, "bad_request"),
        ({"X-AI-Provider": "openai", "X-AI-Key": "two words"}, "invalid_key"),
        ({"X-AI-Provider": "openai", "X-AI-Key": "k\u00e9y"}, "invalid_key"),
        ({"X-AI-Provider": "gemini", "X-AI-Key": KEY, "X-AI-Model": "a b"}, "bad_request"),
        ({"X-AI-Provider": "gemini"}, "not_configured"),
        ({"X-AI-Provider": "custom", "X-AI-Key": KEY}, "not_configured"),
    ],
)
def test_bad_headers(client, headers, code):
    with pytest.raises(ProviderError) as e:
        resolve(headers)
    assert e.value.code == code
    assert KEY not in e.value.message


def test_server_settings_are_used_only_with_the_servers_key(client, monkeypatch):
    monkeypatch.setenv("OPENAI_BASE_URL", "https://proxy.example")
    monkeypatch.setenv("OPENAI_MODEL", "server-model")
    mine = resolve({})
    assert (mine._key, mine.model, mine.base_url) == (SERVER_KEY, "server-model", "https://proxy.example/v1")
    theirs = resolve({"X-AI-Provider": "openai", "X-AI-Key": KEY})
    assert (theirs._key, theirs.model, theirs.base_url) == (KEY, "gpt-6.2-sol", "https://api.openai.com/v1")


def test_ai_provider_env_picks_the_default(client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "g")
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    assert resolve({}).provider == "gemini"


def test_client_base_url_never_gets_the_servers_key(client, monkeypatch, dns):
    dns("93.184.216.34")
    monkeypatch.setenv("CUSTOM_API_KEY", SERVER_KEY)
    monkeypatch.setenv("CUSTOM_BASE_URL", "https://mine.example/v1")
    url = {"X-AI-Base-Url": "https://evil.example/v1", "X-AI-Model": "m"}
    for provider_id in ("custom", "openai"):
        with pytest.raises(ProviderError) as e:
            resolve({"X-AI-Provider": provider_id, **url})
        assert e.value.status == 400
    with pytest.raises(ProviderError):
        resolve(url)
    # Loopback is allowed without a key, and then none is sent.
    assert resolve({"X-AI-Provider": "custom", "X-AI-Model": "m", "X-AI-Base-Url": "http://localhost:1"})._key is None
    assert resolve({"X-AI-Provider": "custom", "X-AI-Key": KEY, **url})._key == KEY


@pytest.mark.parametrize("address", ["10.0.0.5", "169.254.169.254", "127.0.0.1", "100.64.0.1", "::ffff:10.0.0.5", "fd00::1"])
def test_base_url_cannot_reach_private_networks(client, dns, address):
    dns(address)
    with pytest.raises(ProviderError) as e:
        resolve({"X-AI-Provider": "custom", "X-AI-Key": KEY, "X-AI-Base-Url": "https://internal.example"})
    assert "private network" in e.value.message


@pytest.mark.parametrize(
    "url",
    [
        "http://api.example/v1", "ftp://api.example", "https://user:pw@api.example", "https://api.example/?a=1",
        "https://", "https://api.example:99999", "not a url",
    ],
)
def test_malformed_base_urls_are_refused(client, dns, url):
    dns("93.184.216.34")
    with pytest.raises(ProviderError) as e:
        resolve({"X-AI-Provider": "custom", "X-AI-Key": KEY, "X-AI-Base-Url": url})
    assert e.value.status == 400


def test_loopback_base_url_only_works_from_this_computer(client):
    headers = {"X-AI-Provider": "ollama", "X-AI-Base-Url": "http://127.0.0.1:11434"}
    assert resolve(headers).base_url == "http://127.0.0.1:11434/v1"
    for request in ({"host": "192.168.1.9", "headers": headers}, {"headers": {**headers, "X-Forwarded-For": "8.8.8.8"}}):
        with pytest.raises(ProviderError):
            resolve(**request)


@pytest.mark.parametrize("origin", ["https://evil.example", "null", "http://localhost.evil.example", "https://localhost@evil.example"])
def test_other_websites_are_refused_before_any_work(client, monkeypatch, origin):
    async def must_not_run(*args, **kwargs):
        raise AssertionError("the request was processed")

    monkeypatch.setattr(app_module, "describe_image", must_not_run)
    monkeypatch.setattr(app_module, "analyze_with_llm", must_not_run)
    headers = {"Origin": origin}
    responses = [
        client.post("/analyze/image", files={"file": ("a.png", b"x")}, headers=headers),
        client.post("/analyze/text", json={"text": "hi"}, headers=headers),
        client.get("/providers", headers=headers),
        client.options("/analyze/text", headers={**headers, "Access-Control-Request-Method": "POST"}),
    ]
    for r in responses:
        assert r.status_code == 403
        assert "access-control-allow-origin" not in r.headers


@pytest.mark.parametrize("origin", ["http://localhost:5500", "http://127.0.0.1:8081", "http://[::1]:5500", EXTENSION])
def test_own_apps_are_allowed(client, origin):
    r = client.options("/analyze/text", headers={
        "Origin": origin, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-ai-provider,x-ai-model,x-ai-key,x-ai-base-url",
    })
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == origin


def test_allowed_origins_env_replaces_the_default(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", f"https://risk.example, {EXTENSION}/")
    allowed = allowed_origins()
    assert allowed.fullmatch("https://risk.example") and allowed.fullmatch(EXTENSION)
    assert not allowed.fullmatch("http://localhost:5500") and not allowed.fullmatch("https://riskxexample")


def test_every_provider_has_what_the_settings_screens_need():
    for p in factory.PROVIDERS.values():
        assert p.key_url.startswith("https://") or not p.needs_key
        assert p.default_model or p.id == "custom"


def test_requests_without_an_origin_still_work(client):
    assert TestClient(app_module.app).get("/providers").status_code == 200
