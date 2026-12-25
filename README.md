<div align="center">

<img src="extension/icons/icon128.png" width="72" alt="">

# RiskLens

**Spot misinformation risk and AI-generated content in articles, images and videos.**

[![CI](https://github.com/G-Lifshitz/RiskLens/actions/workflows/ci.yml/badge.svg)](https://github.com/G-Lifshitz/RiskLens/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-e8a020)](LICENSE)

[**Try the demo**](https://g-lifshitz.github.io/RiskLens/) · [Quick start](#quick-start) · [How it works](#how-it-works)

<img src="docs/web.png" width="820" alt="RiskLens web app showing a high-risk result for a miracle-cure post">

</div>

Give RiskLens a link, some text or an image. It pulls out the claims, explains what makes each one risky, and suggests how to check it. It works as a Chrome extension, a web app and a mobile app, all using the same API.

It reports **risk signals, not verdicts**. It won't tell you whether something is true.

The online demo shows prewritten sample results. Run RiskLens yourself to analyze your own content.

## Features

- **Claim breakdown:** each claim gets a type, a potential harm level, risk signals and steps to verify it.
- **Manipulation signals:** fear framing, urgency, missing sources and engagement bait.
- **AI-writing check:** rule-based signals, such as stock phrases and em-dash density, combined with the model's own assessment.
- **Links, posts and videos:** extracts article text, reads tweets, and transcribes videos from YouTube, TikTok and other sites.
- **Images:** describes screenshots, memes and photos, and looks for signs of AI generation.
- **Web lookup (optional):** searches Google for key claims through SerpAPI.

<img src="docs/extension.png" width="320" alt="RiskLens Chrome extension showing a medium-risk result">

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
    L --> S[Self-check pass]
    G[Google results, optional] -.-> S
    S --> R[Validated JSON result]
```

The model's answer must match a strict [Pydantic schema](backend/models.py). A second pass then checks that every claim really appears in the source. If the answer still fails, the API returns an `unknown` risk level instead of guessing.

## Quick start

You need Python 3.11 and an API key for OpenAI or a compatible provider.

```bash
git clone https://github.com/G-Lifshitz/RiskLens.git
cd RiskLens
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
cp .env.example .env          # then add your OPENAI_API_KEY
uvicorn backend.app:app --env-file .env --port 8000
```

Then open one of the apps:

| App | How to run it |
| --- | --- |
| **Web** | `python -m http.server 5500 -d web`, then open http://localhost:5500 |
| **Chrome extension** | Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select `extension/` |
| **Mobile (Expo)** | `cd mobile && npm install && npx expo start`, then open it in an iOS simulator or Android emulator |

## API

| Endpoint | Body |
| --- | --- |
| `POST /analyze/text` | `{"text": "..."}` |
| `POST /analyze/url` | `{"url": "https://..."}` |
| `POST /analyze/image` | Multipart form with a `file` field |
| `POST /analyze/image/bytes` | `{"base64": "...", "filename": "photo.jpg"}` |
| `GET /healthz` | None |

Interactive docs are at http://localhost:8000/docs while the backend is running.

```bash
curl -X POST http://localhost:8000/analyze/text \
  -H "Content-Type: application/json" \
  -d '{"text": "Doctors confirm a miracle supplement cures diabetes in 7 days."}'
```

## Limits

- The model can be wrong, and writing style alone can't prove that a text is AI-generated.
- Only about the first 5,000 characters of a text are analyzed.
- Content you analyze is sent to the AI provider you configure, and to SerpAPI if you turn on web lookup.
- Video transcription needs a provider that offers `whisper-1`.
- The backend is meant to run on your own computer. It has no login and accepts requests from any site, so don't expose it to the internet as it is.

## Development

```bash
pip install -r backend/requirements-dev.txt
pytest                        # no API key needed
ruff check backend scripts
cd mobile && npx tsc --noEmit && npm run lint
```

```text
backend/     FastAPI service and tests
extension/   Chrome extension (Manifest V3)
web/         Single-page web app and sample results
mobile/      Expo / React Native app
scripts/     Manual API client
```

## License

[MIT](LICENSE)
