# How the instructions work

RealiseRisk sends the same instructions to every AI provider. They live in [`backend/prompts/`](../backend/prompts):

| File | What it holds |
| --- | --- |
| `definitions.py` | The meaning of every allowed value, such as risk levels, claim types and source types |
| `instructions.py` | The fixed instructions for the analysis, the review, the image description and the look-ups |
| `request.py` | The message for one request: date, source type, length, and the content or sources in marked blocks |
| `wording.py` | The sentences of that message |

`PROMPT_VERSION` in `__init__.py` changes whenever the wording does.

The extension is learning to run the analysis itself, without the backend ([#8](https://github.com/G-Lifshitz/RealiseRisk/issues/8)). [`scripts/export_prompts.py`](../scripts/export_prompts.py) copies the instructions, the wording, the formats of answers, the prices of Claude and the word lists for cut-off quotes into `extension/` for it. The examples in [`tests/shared/`](../tests/shared) make sure that both versions send the same messages and turn the same answers into the same result.

## What happens to a piece of content

| Step | Paid model calls |
| --- | --- |
| Describe the image (images only) | 1 |
| Analyze the content | 1, or 2 if the first answer can't be used |
| Check every quote against the source, in code | 0 |
| Review the analysis, without its suggested searches, and return corrections | 1 |

That is 2 calls for most content and 3 at most. Images need one more. Very short content that can't be rated takes 1, and blank content takes none.

Then the apps look up to 3 claims up, one request to `POST /check` each. You can ask for others or turn this off.

| Step for each claim | Paid model calls |
| --- | --- |
| Search with the provider's web search, if it has one | 1, and the provider may charge for the searches |
| Search Wikipedia, and Europe PMC for health and science | 0 |
| Open the pages and pick the passages about the claim, in code | 0 |
| Compare the claim with the passages and pick quotes | 1, or 2 if the first answer can't be used. None if no page was found |
| Check every quote against its page and count the sources, in code | 0 |

The fixed instructions are about 6,300 tokens for the analysis, 1,600 for the review, 650 for images and 1,400 for comparing sources, estimated at 3.1 characters per token for current Claude models. The content comes on top, twice. The fixed part is the same every time, so providers with prompt caching can charge less for it. Claude keeps all but the image instructions for five minutes, and GPT-5.6 and later for 30 minutes, so checks in a row cost less.

The backend also remembers what was paid for until it restarts: finished answers, and the image description, video transcript and web search of a check that failed later on. The same check asked for twice at once is paid once.

## What a check costs

Every answer has a `usage` field with the calls, tokens, web searches and estimated price, and the apps show it under the result. Prices are only known for Claude. Other models show tokens, and a model on your own computer costs nothing.

To see what each kind of check would cost, without paying for it:

```bash
python -m backend.evals.costs            # add --calls to list every AI call
```

## Decisions

**Language.** Results are in English because the app is. Quotes stay in the original language so they can be highlighted.

**Outside content is data.** Content, page titles, file names, pages from a search and the first analysis go in the user message, inside blocks with a random ID that changes every time. A page can't close a block because it can't guess the ID. The instructions say never to follow text in a block, and to report attempts to steer the review. This lowers the risk of prompt injection but can't remove it.

**Author and date.** Code looks for them in a page's metadata and in real bylines, and tells the model "found", "not found" or "unknown". Unknown is for pasted text, posts and transcripts, and for pages with a sign of a name or date that code can't confirm. The model is told not to call something missing when it is unknown, and the apps show nothing about it.

**Quotes.** Each claim has a `quote`. Code finds it in the source, ignoring case, spacing, accents and quote-mark style, and replaces it with the exact source text. Claims that can't be found are left out, and the result says so. If none can be found, the analysis is retried once. Image claims are kept with an empty quote when the text isn't in the picture, because a picture can make a claim without words.

**Review.** The second call returns a short list of corrections, which code applies. It can't add claims. A change of risk level needs a reason. The reasons are shown as the report's own, so they may not mention the first pass, and code removes it if they do. If this call fails, the first result is still shown, with a note. If the two calls say `high` and `low`, the result is `medium` with confidence of at most 0.5.

**Named sources.** Naming a source is not enough for a low rating. A report that something works, such as a treatment or an investment, is rated at least medium when it leaves out most of these: how big the benefit is, the harms, and how strong the evidence is. Models used to rate such stories low because they quoted an expert or a journal. This helps only partly: on 25 health stories that expert reviewers had scored, a local Gemma model caught 5 of 15 weak ones instead of 1, and still rated all 10 good ones low.

**Sources.** The model reads passages from up to 8 pages, and readers can check its work:

- Code finds each quote on the full page, from its first word to its last, and shows the page's own words with the rest of the sentence around them. Quotes that aren't there, start inside a word or number, or leave words out with "..." are dropped, along with the model's summary.
- A quote counts only if its own sentence stands behind it. "This supplement cures diabetes" is only context after "There is no evidence that", "Sellers claim that" or "Myth:", or when the sentence is a question. Code looks for such words in English, Spanish, French, German, Portuguese, Italian, Russian, Hebrew, Arabic and Chinese. In other languages, or after a "that" it can't place, a part of a sentence is only context. The same goes for quotes against a claim.
- A page that repeats the claim word for word may be where the text was copied from, so it can't back the claim. It can still dispute it.
- The model labels each quote as for, against or context, and code decides the finding by counting sites. Two quotes from one site are one source, the same wording on two sites is one source, and a site that says both things counts for neither side.
- Pages from the claim's own site and from places where anyone can post are left out: social networks, forums, video sites, free blogs and newsletters, and any `/@name` page, as on Mastodon.
- The instructions separate confirming a claim from repeating it, and finding nothing from finding the opposite.
- A disputed claim raises the risk rating only with two sites, or one fact-checker, official source or research paper. A university page counts as one site and not as research, because students and press offices publish there too. The rating never goes down.

Web addresses come from the search results themselves, never from what the model writes, so it can't make them up.

**AI writing.** Style alone can reach `possibly_ai` at most. `likely_ai` needs direct evidence, such as leftover chatbot text or a watermark. No signal is based on formal language, missing contractions or a single phrase, because those are common in professional and second-language writing.

**Recent events.** Models don't know what happened after their training. They get today's date and are told to say "cannot confirm" instead of "false".

**Length.** The first 24,000 characters are analyzed, about 4,000 English words. Longer content is cut at the end of a sentence, and the result says so.

## Test the instructions on your model

[`backend/evals/`](../backend/evals) has 19 invented cases with expected ranges. A run makes about 38 paid calls. The cases cover the analysis, not the look-ups.

```bash
python -m backend.evals.run --dry-run            # free: shows the cases
python -m backend.evals.run --env-file .env      # asks before it starts
```

Models vary between runs, so compare several runs before you decide that a change helped.

To choose between Claude models, compare them on the same content:

```bash
python -m backend.evals.compare --dry-run        # free: shows what would run
python -m backend.evals.compare                  # paid: asks for your key, stops before $10
```

It adds 12 look-ups with a known answer. The key is hidden while you type, stays in memory and is only sent to Anthropic. The answers are saved in `backend/evals/results/`, which Git ignores. With `--before` and a commit, it compares that commit's instructions with those of now. With `--stories`, it also compares the ratings of health news with those of expert reviewers (see [`training/`](../training)).

## Changing the instructions

1. Edit the text and raise `PROMPT_VERSION`.
2. If you add a value to `backend/models.py`, define it in `definitions.py`. A test fails until you do.
3. Run `python scripts/export_prompts.py` to update the extension's copy.
4. Run `python -m backend.tests.test_shared --write` to update the shared examples, and read what changed in them.
5. Run `pytest`, then the evaluation before and after your change.
