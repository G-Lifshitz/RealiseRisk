<div align="center">

<img src="extension/icons/icon128.png" width="72" alt="">

# RiskLens

**Spot misinformation risk and AI-generated content in articles, images and videos.**

[![CI](https://github.com/G-Lifshitz/RiskLens/actions/workflows/ci.yml/badge.svg)](https://github.com/G-Lifshitz/RiskLens/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-e8a020)](LICENSE)

[**Try the demo**](https://g-lifshitz.github.io/RiskLens/) · [Quick start](#quick-start) · [How it works](#how-it-works)

<img src="docs/demo.webp" width="820" alt="RiskLens marking the claims in a miracle-cure post, then opening one to show how to check it">

</div>

Give RiskLens a link, some text or an image. It marks the claims right on the text, the way an editor marks a proof. Open a mark to see what makes the claim risky and tick off the steps to check it. It works as a Chrome extension, a web app and a mobile app, all using the same API.

It reports **risk signals, not verdicts**. It won't tell you whether something is true.

The online demo shows prewritten sample results. Run RiskLens yourself to analyze your own content.

## Features

- **Marks on the text:** wavy, double and single lines show how much harm each claim could do. Circles mark wording that pushes you to react.
- **Claim breakdown:** each claim gets a type, a potential harm level, risk signals and steps to verify it.
- **Manipulation signals:** fear framing, urgency, missing sources and engagement bait.
- **AI-writing check:** rule-based signals, such as leftover chatbot text and clusters of stock phrases, combined with the model's own assessment.
- **Links, posts and videos:** extracts article text, reads tweets, and transcribes videos from YouTube, TikTok and other sites.
- **Images:** describes screenshots, memes and photos, and looks for signs of AI generation.
- **Your choice of AI:** OpenAI, Claude, Gemini, Grok, Mistral, Groq, DeepSeek, OpenRouter, or a model on your own computer with Ollama.
- **Web lookup (optional):** searches Google for key claims through SerpAPI.

<img src="docs/apps.png" width="820" alt="The Chrome extension with a medium-risk result, and the mobile app marking a text and showing its result">

## How it works

```mermaid
flowchart LR
    E[Chrome extension] --> API
    W[Web app] --> API
    M[Mobile app] --> API
    API[FastAPI backend] --> X{Input}
    X -->|Link| A[Extract article or tweet]
    X -->|Video| V[Download and transcribe]
    X -->|Image| I[Describe with vision model]
    X -->|Text| H[AI-writing rules]
    A --> H
    H --> L[LLM analysis]
    V --> L
    I --> L
    L --> S[Second check]
    G[Google results, optional] -.-> S
    S --> R[Validated JSON result]
```

The model's answer must match a strict [Pydantic schema](backend/models.py). The backend then looks up each quote in the source and drops claims that aren't there, and a second call reviews the rating. If there is no usable answer, the API returns an `unknown` risk level instead of guessing.

[How the instructions work](docs/prompts.md) covers the prompts, prompt injection defense and the evaluation set.

## Quick start

You need Python 3.11 and an API key from one of the [supported providers](#ai-providers), or [Ollama](https://ollama.com), which needs no key.

```bash
git clone https://github.com/G-Lifshitz/RiskLens.git
cd RiskLens
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.app:app --port 8000
```

Then open one of the apps:

| App | How to run it |
| --- | --- |
| **Web** | `python -m http.server 5500 -d web`, then open http://localhost:5500 |
| **Chrome extension** | Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select `extension/` |
| **Mobile (Expo)** | `cd mobile && npm install && npx expo start`, then open it in an iOS simulator or Android emulator |

Click **Settings** in the app, choose a provider, paste your key and click **Test key**.

To set a key on the backend instead, so that the apps don't need one, copy `.env.example` to `.env`, fill it in and add `--env-file .env` to the `uvicorn` command.

## AI providers

| Provider | Default model | Images | Videos |
| --- | --- | --- | --- |
| [OpenAI](https://platform.openai.com/api-keys) | `gpt-6.2-sol` | Yes | Yes |
| [Claude](https://platform.claude.com/settings/keys) | `claude-opus-5-6` | Yes | No |
| [Google Gemini](https://aistudio.google.com/apikey) | `gemini-helium` | Yes | Yes |
| [OpenRouter](https://openrouter.ai/settings/keys) | `openai/gpt-6.2-sol` | Yes | Yes |
| [Grok](https://console.x.ai/team/default/api-keys) | `grok-4.7` | Yes | Yes |
| [Mistral](https://console.mistral.ai/home?profile_dialog=api-keys) | `mistral-large-latest` | Yes | Yes |
| [Groq](https://console.groq.com/keys) | `openai/gpt-oss-120b` | Yes, with `qwen/qwen3.8-27b` | Yes |
| [DeepSeek](https://platform.deepseek.com/api_keys) | `deepseek-flash` | Yes | No |
| [Ollama](https://ollama.com) | `gemma4:31b` | Depends on the model | No |
| Any OpenAI-compatible server | You choose | Depends on the model | No |

**Test key** lists the models your key can use, and you can pick any of them. It costs nothing, so it can't tell whether your account has credit left.

Keys stay in the app you typed them into and are passed on only to the provider you chose. [SECURITY.md](SECURITY.md) has the details.

To add a provider with an OpenAI-compatible API, add an entry to [`backend/providers/registry.py`](backend/providers/registry.py).

## API

| Endpoint | Body |
| --- | --- |
| `POST /analyze/text` | `{"text": "..."}` |
| `POST /analyze/url` | `{"url": "https://..."}` |
| `POST /analyze/image` | Multipart form with a `file` field |
| `POST /analyze/image/bytes` | `{"base64": "...", "filename": "photo.jpg"}` |
| `GET /providers` | None. Lists the AI providers |
| `POST /providers/test` | None. Checks the key in the headers and lists its models |
| `GET /healthz` | None |

To choose a provider for a request, add these headers. Without them, the backend uses its own settings.

| Header | Value |
| --- | --- |
| `X-AI-Provider` | An `id` from `GET /providers`, such as `anthropic` |
| `X-AI-Key` | Your API key |
| `X-AI-Model` | Optional model name |
| `X-AI-Base-Url` | Only for `ollama` and `custom` |

Interactive docs are at http://localhost:8000/docs while the backend is running.

```bash
curl -X POST http://localhost:8000/analyze/text \
  -H "Content-Type: application/json" \
  -H "X-AI-Provider: anthropic" -H "X-AI-Key: $ANTHROPIC_API_KEY" \
  -d '{"text": "Doctors confirm a miracle supplement cures diabetes in 7 days."}'
```

## Limits

- The model can be wrong, and writing style alone can't prove that a text is AI-generated.
- Only about the first 24,000 characters of a text are analyzed.
- Content you analyze is sent to the AI provider you choose, and to SerpAPI if you turn on web lookup. Check the provider's terms on how it uses your data.
- An analysis makes two or three calls to the provider, plus one for an image or a video. You pay the provider for them.
- Claude Opus 5.6 needs an account with 30-day data retention. With zero data retention, choose `claude-opus-5-5`.
- Videos can have up to 25 MB of audio, or 14 MB with Gemini.
- The backend is meant to run on your own computer. It has no login, so don't expose it to the internet as it is.

## Development

```bash
pip install -r backend/requirements-dev.txt
pytest                        # no API key needed
ruff check backend scripts
node --test "tests/ui/*.test.mjs"  # needs Node 22 or newer
cd mobile && npx tsc --noEmit && npm run lint
```

The web app and the extension share the interface in `web/ui`, and the mobile app uses its marks and strokes. After changing it, run `scripts/sync_ui.sh` to update their copies.

```text
backend/     FastAPI service and tests
extension/   Chrome extension (Manifest V3)
web/         Web app, shared interface and sample results
mobile/      Expo / React Native app
scripts/     Manual API client and the script that copies the shared interface
tests/       Tests for the shared interface
```

## License

[MIT](LICENSE)
