"""Every AI provider RealiseRisk can use. To add one that speaks an existing API style, add an entry here."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Literal, Optional


@dataclass(frozen=True)
class ProviderInfo:
    id: str
    name: str
    api: Literal["anthropic", "gemini", "responses", "chat", "ollama"]
    base_url: str
    default_model: str
    key_url: str = ""
    needs_key: bool = True
    # Lets people set <ID>_BASE_URL on the server, and X-AI-Base-Url when `client_base_url` is on too.
    env_base_url: bool = False
    client_base_url: bool = False
    json_schema: bool = True  # False: only plain JSON mode, so the schema goes in the prompt
    images: bool = True
    vision_model: Optional[str] = None  # used for images when the default model can't read them
    max_tokens_field: str = "max_tokens"  # "chat" only
    transcribe_model: Optional[str] = None
    transcribe_path: str = "/audio/transcriptions"
    transcribe_max_mb: int = 25
    web_search: bool = False  # the provider can search the web and says which pages it found
    # A cheaper model for searching. Only the addresses it finds are used, but it is billed for reading every result.
    search_model: Optional[str] = None
    key_check_path: Optional[str] = None  # for providers whose model list is public

    @property
    def env_prefix(self) -> str:
        return self.id.upper()

    def public(self, *, server_key: bool) -> Dict[str, Any]:
        """What GET /providers shows."""
        return {
            "id": self.id,
            "name": self.name,
            "needs_key": self.needs_key,
            "key_url": self.key_url or None,
            "default_model": self.default_model or None,
            "custom_base_url": self.client_base_url,
            "default_base_url": self.base_url if self.client_base_url else None,
            "capabilities": {"images": self.images, "video": self.transcribe_model is not None, "web_search": self.web_search},
            "server_key": server_key,
        }


# Checked against each provider's documentation in December 2026.
# When several keys are set on the server and AI_PROVIDER is not, the first match in this order is used.
_ALL = [
    ProviderInfo(
        id="openai",
        name="OpenAI",
        api="responses",
        base_url="https://api.openai.com/v1",
        default_model="gpt-6.2-sol",
        key_url="https://platform.openai.com/api-keys",
        env_base_url=True,
        transcribe_model="gpt-transcribe",
        web_search=True,
    ),
    ProviderInfo(
        id="anthropic",
        name="Claude (Anthropic)",
        api="anthropic",
        base_url="https://api.anthropic.com/v1",
        default_model="claude-haiku-5-5",
        key_url="https://platform.claude.com/settings/keys",
        web_search=True,
        search_model="claude-haiku-5-5",
    ),
    ProviderInfo(
        id="gemini",
        name="Google Gemini",
        api="gemini",
        base_url="https://generativelanguage.googleapis.com/v1beta",
        default_model="gemini-helium",
        key_url="https://aistudio.google.com/apikey",
        transcribe_model="gemini-helium",
        # No web_search: Google's terms don't allow opening the pages it finds automatically.
        transcribe_max_mb=14,  # requests stop at 20 MB, and base64 adds a third
    ),
    ProviderInfo(
        id="openrouter",
        name="OpenRouter",
        api="chat",
        base_url="https://openrouter.ai/api/v1",
        default_model="anthropic/claude-haiku-5.5",
        key_url="https://openrouter.ai/settings/keys",
        transcribe_model="openai/gpt-transcribe",
        web_search=True,
        key_check_path="/key",
    ),
    ProviderInfo(
        id="xai",
        name="Grok (xAI)",
        api="responses",
        base_url="https://api.grok.com/v1",
        default_model="grok-4.7",
        key_url="https://console.x.ai/team/default/api-keys",
        transcribe_model="grok-voice-transcribe-2.0",
        transcribe_path="/stt",
        web_search=True,
    ),
    ProviderInfo(
        id="mistral",
        name="Mistral",
        api="chat",
        base_url="https://api.mistral.ai/v1",
        default_model="mistral-large-latest",
        key_url="https://console.mistral.ai/home?profile_dialog=api-keys",
        transcribe_model="voxtral-mini-transcribe-3",
    ),
    ProviderInfo(
        id="groq",
        name="Groq",
        api="chat",
        base_url="https://api.groq.com/openai/v1",
        default_model="openai/gpt-oss-120b",
        key_url="https://console.groq.com/keys",
        vision_model="qwen/qwen3.8-27b",
        max_tokens_field="max_completion_tokens",
        transcribe_model="whisper-large-v3-turbo",
    ),
    ProviderInfo(
        id="deepseek",
        name="DeepSeek",
        api="chat",
        base_url="https://api.deepseek.com",
        default_model="deepseek-flash",
        key_url="https://platform.deepseek.com/api_keys",
        json_schema=False,
    ),
    ProviderInfo(
        id="ollama",
        name="Ollama (on your computer)",
        api="ollama",
        base_url="http://localhost:11434/v1",
        default_model="gemma4:26b",
        needs_key=False,
        env_base_url=True,
        client_base_url=True,
    ),
    ProviderInfo(
        id="custom",
        name="Other (OpenAI-compatible)",
        api="chat",
        base_url="",
        default_model="",
        needs_key=False,
        env_base_url=True,
        client_base_url=True,
    ),
]

PROVIDERS: Dict[str, ProviderInfo] = {p.id: p for p in _ALL}
