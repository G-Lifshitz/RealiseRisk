<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
  <img src="docs/brand/logo-light.svg" width="230" alt="">
</picture>

# RealiseRisk

**Marks the claims in articles, images and videos, and shows what other sources say about them.**

[![CI](https://github.com/G-Lifshitz/RealiseRisk/actions/workflows/ci.yml/badge.svg)](https://github.com/G-Lifshitz/RealiseRisk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-e8a020)](LICENSE)

[**Website**](https://g-lifshitz.github.io/RealiseRisk/) · [**Try a sample**](https://g-lifshitz.github.io/RealiseRisk/app.html) · [Quick start](#quick-start) · [How it works](#how-it-works)

<img src="docs/demo.webp" width="820" alt="RealiseRisk marking three claims about the Great Wall of China, then opening one to show quotes from NASA, Snopes and Scientific American">

</div>

Give RealiseRisk a link, some text or an image. It marks the claims right on the text, the way an editor marks a proof. Then it looks the claims up. Open a mark to read what other sources say, in their own words, with a link to each quote. It works as a Chrome extension that needs nothing but your own AI key, and as a web app and a mobile app with a small backend on your computer.

It reports **risk signals and sources, not verdicts**. You see who backs a claim and who disputes it, and you decide.

In Chrome it opens in the side panel, so a result stays next to the page while you read its sources.

The [online samples](https://g-lifshitz.github.io/RealiseRisk/app.html) show results that were written in advance. Run RealiseRisk yourself to analyze your own content.

## Features

- **Cross-checking:** opens pages from the web, Wikipedia, its cited sources and medical research, and shows quotes for and against each claim. Code confirms that every quote is really on its page.
- **Marks on the text:** wavy, double and single lines show how much harm each claim could do. Circles mark wording that pushes you to react.
- **Claim breakdown:** each claim gets a type, a potential harm level, risk signals and steps to verify it.
- **Manipulation signals:** fear framing, urgency, missing sources and engagement bait.
- **AI-writing check:** rule-based signals, such as leftover chatbot text and clusters of stock phrases, combined with the model's own assessment.
- **Links and posts:** extracts article text and reads tweets. This part needs the backend.
- **Videos:** transcribes videos from YouTube, TikTok and other sites. This works in the web app and the mobile app, not in the Chrome extension.
- **Images:** describes screenshots, memes and photos, and looks for signs of AI generation.
- **Your choice of AI:** OpenAI, Claude, Gemini, Grok, Mistral, Groq, DeepSeek, OpenRouter, or a model on your own computer with Ollama.
- **Two looks:** a tabloid front page, or a printed receipt with a total at the bottom. Switch in Settings.

<img src="docs/apps.png" width="820" alt="The two looks while reading and with the result: Tabloid with red and white headlines, and Receipts with paper printed on yellow">

## How it works

```mermaid
flowchart LR
    E[Chrome extension] -.->|Without a backend| O[The same steps for a page, text or image, inside the extension]
    E --> API
    W[Web app] --> API
    M[Mobile app] --> API
    API[FastAPI backend] --> X{Input}
    X -->|Link| A[Extract article or tweet]
    X -->|Video, not from the extension| V[Download and transcribe]
    X -->|Image| I[Describe with vision model]
    X -->|Text| H[AI-writing rules]
    A --> H
    H --> L[LLM analysis]
    V --> L
    I --> L
    L --> S[Second check]
    S --> R[Marked claims]
    R -->|Up to 3 claims| F[Search and open pages]
    F --> Q[LLM picks quotes]
    Q --> C[Code verifies quotes and counts sources]
```

The extension can do this alone. It reads the page with [Readability](extension/vendor/readability), calls the AI provider itself, and follows the same rules as the backend: both are tested with the same examples in [`tests/shared`](tests/shared). A hidden page of the extension does the work, so closing the side panel doesn't stop a check.

The model's answer must match a strict [schema](backend/models.py). RealiseRisk then looks up each quote in the source and drops claims that aren't there, and a second call reviews the rating. If there is no usable answer, it returns an `unknown` risk level instead of guessing.

Each claim is then compared with other sources:

1. **Search.** Your AI provider's web search if it has one, plus Wikipedia. Health and science claims are also searched in Europe PMC, which includes PubMed. Without a web search, the backend follows the sources that Wikipedia cites. Without the backend, only Wikipedia and Europe PMC are searched.
2. **Read.** Up to 12 pages are opened. The site a claim came from can't back itself up, and neither can a page that repeats the claim word for word. Social media posts and free blogs don't count.
3. **Quote.** The model picks the passages that matter. A passage that isn't on the page, or that leaves words out, is thrown away. The others are shown with the rest of their sentence.
4. **Count.** The model labels each quote as for, against or context. Code then counts the sites on each side, and that count is the finding. Solid evidence against a claim can raise the risk rating, and nothing can lower it.

[How the instructions work](docs/prompts.md) covers the prompts, prompt injection defense and the evaluation set.

## Quick start

You need Chrome 123 or newer and an account at [OpenRouter](https://openrouter.ai), or an API key from [OpenAI](https://platform.openai.com/api-keys) or [Claude](https://platform.claude.com/settings/keys).

1. [Download this project](https://github.com/G-Lifshitz/RealiseRisk/archive/refs/heads/main.zip) and unpack it.
2. Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select the `extension/` folder.
3. Click the RealiseRisk button, open **Settings** and click **Connect with OpenRouter**. Approve it on OpenRouter's site, where you can limit what RealiseRisk may spend. For another provider, choose it, paste your key and click **Test key**.
4. Open an article, click the button and press **Check this story**.

You can also check text and images. For anything else, add the backend:

| | Extension alone | With the backend |
| --- | --- | --- |
| The open page, text and images | Yes | Yes |
| Links to other pages, posts on X | Open the page and check it there. For a post, select its text | Yes |
| Videos | No | Only in the web app and the mobile app |
| Where claims are looked up | Wikipedia and Europe PMC | Also the web, and the sources Wikipedia cites |
| AI providers | OpenRouter, OpenAI and Claude | [All of them](#ai-providers), and models on your own computer |
| Web app and mobile app | No | Yes |

### The backend

It runs on your own computer. You need Python 3.11 and an API key from one of the [supported providers](#ai-providers), or [Ollama](https://ollama.com), which needs no key.

```bash
git clone https://github.com/G-Lifshitz/RealiseRisk.git
cd RealiseRisk
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.app:app --port 8000
```

Then open one of the apps:

| App | How to run it |
| --- | --- |
| **Web** | `python -m http.server 5500 -d web`, then open http://localhost:5500 |
| **Chrome extension** | Install it as above, then turn on **Use the RealiseRisk backend on this computer** in Settings. Chrome asks if RealiseRisk may use 127.0.0.1, which is your own computer |
| **Mobile (Expo)** | `cd mobile && npm install && npx expo start`, then open it in an iOS simulator or Android emulator |

In the web app or the mobile app, click **Settings**, choose a provider, paste your key and click **Test key**.

To set a key on the backend instead, so that the apps don't need one, copy `.env.example` to `.env`, fill it in and add `--env-file .env` to the `uvicorn` command.

## AI providers

The extension alone works with OpenAI, Claude and OpenRouter, and never uses their web search.

| Provider | Default model | Images | Videos | Web search |
| --- | --- | --- | --- | --- |
| [OpenAI](https://platform.openai.com/api-keys) | `gpt-6.2-sol` | Yes | Yes | Yes |
| [Claude](https://platform.claude.com/settings/keys) | `claude-haiku-5-5` | Yes | No | Yes |
| [Google Gemini](https://aistudio.google.com/apikey) | `gemini-helium` | Yes | Yes | No |
| [OpenRouter](https://openrouter.ai/settings/keys) | `anthropic/claude-haiku-5.5` | Yes | Yes | Yes |
| [Grok](https://console.x.ai/team/default/api-keys) | `grok-4.7` | Yes | Yes | Yes |
| [Mistral](https://console.mistral.ai/home?profile_dialog=api-keys) | `mistral-large-latest` | Yes | Yes | No |
| [Groq](https://console.groq.com/keys) | `openai/gpt-oss-120b` | Yes, with `qwen/qwen3.8-27b` | Yes | No |
| [DeepSeek](https://platform.deepseek.com/api_keys) | `deepseek-flash` | Yes | No | No |
| [Ollama](https://ollama.com) | `gemma4:26b` | Depends on the model | No | No |
| Any OpenAI-compatible server | You choose | Depends on the model | No | No |

Providers without a web search still look claims up in Wikipedia, its sources and medical research. Gemini has a search, but its terms don't let apps open the pages it finds. To search Google with any provider, set `SERPAPI_KEY` on the backend.

**Test key** lists the models your key can use, and you can pick any of them. It costs nothing, so it can't tell whether your account has credit left.

Keys stay in the app you typed them into and are passed on only to the provider you chose. [SECURITY.md](SECURITY.md) has the details.

To add a provider with an OpenAI-compatible API, add an entry to [`backend/providers/registry.py`](backend/providers/registry.py).

### A model on your own computer

With [Ollama](https://ollama.com), the analysis stays on your computer and costs nothing. Run `ollama pull gemma4:26b`, a download of 16 GB, and choose Ollama in Settings. What you should know:

- **It needs a powerful computer.** The model took up to 24 GB of memory in our tests. On a MacBook with an M5 Pro, an analysis took 20 to 30 seconds.
- **It is weaker.** Of 15 poorly supported health stories, it rated 10 as low risk. It rated all 10 well supported ones correctly.
- **Smaller isn't better.** `gemma4:12b` takes about 10 GB, but it was slower and flagged 7 of the 10 well supported stories.
- **Look-ups still go online.** Search words go to Wikipedia and other search services, unless you turn off **Look up claims in other sources**.

### Free models

With OpenRouter, you can use free models. In the extension, turn on **Use free models** in Settings. In the other apps, pick a model whose name ends in `:free`. Before the first check with one, the apps ask again. What you should know:

- **Your text may be kept.** OpenRouter lets the companies behind these models [keep prompts and train on them](https://openrouter.ai/docs/guides/privacy/provider-logging). Don't use them for anything private.
- **There is a daily limit.** OpenRouter [allows 50 free requests a day](https://openrouter.ai/docs/api_reference/limits#rate-limits), or 1,000 once you have bought 10 credits. A check with look-ups takes five or more.
- **They are weaker.** OpenRouter's [free router](https://openrouter.ai/docs/guides/routing/routers/free-router) picks a model at random from those that take our answer format, and images if you check one. The list changes often, answers are slower, and more checks fail.

Your [privacy settings at OpenRouter](https://openrouter.ai/settings/privacy) decide whether companies that train on prompts may be used at all.

## API

| Endpoint | Body |
| --- | --- |
| `POST /analyze/text` | `{"text": "..."}` |
| `POST /analyze/url` | `{"url": "https://..."}`. Add `"html"` to send the page as your browser shows it, or `"video": false` to only read the page's text and never download a video |
| `POST /page` | The same. Returns only the text of the page, without using AI |
| `POST /image` | `{"url": "https://..."}`. Returns the image itself, for apps that can't load it from its own site |
| `POST /analyze/image` | Multipart form with a `file` field |
| `POST /analyze/image/bytes` | `{"base64": "...", "filename": "photo.jpg"}` |
| `POST /check` | `{"claim": {...}, "source_url": "https://..."}`, with a claim from an analysis. Compares it with other sources. The claim's `quote` and the `source_url` are optional, and keep a text from being backed by its own source |
| `GET /providers` | None. Lists the AI providers |
| `POST /providers/test` | None. Checks the key in the headers and lists its models |
| `POST /stop` | `{"id": "..."}`. Stops a request that was sent with this `X-Request-Id`. Closing its connection does the same |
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
- Only about the first 24,000 characters of a text are analyzed, and the result says so. A text can have up to 200,000.
- Looking claims up works best with the backend and a provider that has web search. Without them, recent news is often missing. Finding no source doesn't make a claim false.
- Several sites can repeat the same mistake. Open the quotes before you rely on them.
- Content you analyze is sent to the AI provider you choose. Search words from the claims go to Wikipedia and Europe PMC, and to SerpAPI if you set a key for it. These services and the pages found see your IP address. You can turn look-ups off in Settings. The apps ask before the first check.
- An analysis makes two or three calls to the provider, plus one for an image or a video. Each claim that is looked up adds one call, or two with web search, which providers may charge for separately.
- Every result shows what it cost: an estimated price for Claude models, tokens for others. OpenRouter says the price itself when the extension calls it. The backend's terminal lists each call. To spend less, pick a smaller model in Settings or turn off look-ups. With Claude, searching always uses Claude Haiku 5.5, because only the addresses it finds are used.
- **Stop** ends the AI's answer. Some providers still charge for all of it, and all charge for what was written until then.
- If you pick Claude Opus 5.6, your account needs 30-day data retention. With zero data retention, choose `claude-opus-5-5`.
- Videos can have up to 25 MB of audio, or 14 MB with Gemini.
- The backend is meant to run on your own computer. It has no login, so don't expose it to the internet as it is.

## Development

```bash
pip install -r backend/requirements-dev.txt
pytest                        # no API key needed
ruff check backend scripts tests training
node --test "tests/ui/*.test.mjs"  # needs Node 22 or newer
cd mobile && npx tsc --noEmit && npm run lint
```

The browser tests open the real extension and web app in an invisible Chromium, with the real backend behind them, and the extension alone without one. Only the internet is replaced, AI provider included, so they need no key and cost nothing:

```bash
cd tests/browser
npm install && npm run setup  # once. Downloads Chromium
npm test                      # or one part, such as: npm test -- --project=extension
```

They use the Python in `.venv`, or the one in `PYTHON`, and ports of their own, so a backend that is already running is left alone. Screenshots of failed tests are in `tests/browser/test-results`.

The website is the `web/` folder, published on every push to `main`. `index.html` is its landing page and `app.html` the app, which shows only the samples there. On your own computer, http://localhost:5500 goes straight to the app. See the landing page at http://localhost:5500/index.html.

The web app and the extension share the interface in `web/ui`, and the mobile app uses its marks and strokes. After changing it, run `scripts/sync_ui.sh` to update their copies. The extension also has copies of the prompts, answer formats, prices, providers and word lists in `backend/`. After changing those, run `python scripts/export_prompts.py`.

`python scripts/pack_extension.py` makes the zip for the Chrome Web Store. It stops if a file is missing, if code would be loaded from the internet, or if something looks like a key. The texts and pictures for the store are in [`docs/store`](docs/store).

```text
backend/     FastAPI service and tests
extension/   Chrome extension (Manifest V3)
web/         Web app, shared interface, sample results and landing page
mobile/      Expo / React Native app
training/    Experiment: data for training a small model of our own
scripts/     Manual API client, and the scripts that copy the shared parts and get the extension ready for the store
tests/       Tests for the shared interface and the extension, and browser tests for both apps
```

## License

[MIT](LICENSE)
