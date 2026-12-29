// Examples that the extension and the backend must answer in exactly the same way. backend/tests/test_shared.py runs the
// same files, and writes them. pages.json needs a browser, so tests/browser/reader.spec.mjs runs it. Nothing leaves this
// computer.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { analyzeImage, analyzePage, analyzeText, applyReview, cutAtSentence } from '../../extension/analysis.js';
import { readAnswer } from '../../extension/answers.js';
import { bylineIn } from '../../extension/bylines.js';
import { languageOf, stands } from '../../extension/cutoffs.js';
import { checkClaim, minimumRisk, weigh } from '../../extension/lookup.js';
import {
  analysisMessage, readingMessage, retryMessage, reviewMessage, searchMessage,
} from '../../extension/messages.js';
import { coverage, excerpt, isAbout, keyTerms } from '../../extension/pages.js';
import { costOf } from '../../extension/prices.js';
import prompts from '../../extension/prompts.json' with { type: 'json' };
import { quoteFinder } from '../../extension/quotes.js';
import { isPost, kindOf, siteOf } from '../../extension/sites.js';
import { styleSignals } from '../../extension/style.js';

const FOLDER = new URL('../shared/', import.meta.url);
const load = name => JSON.parse(readFileSync(new URL(name, FOLDER), 'utf8'));

function message({ kind, ids = [], ...given }) {
  const next = ids.values();
  const newId = () => next.next().value;
  if (kind === 'retry') return retryMessage(given.message, given.problem);
  if (kind === 'search') return searchMessage(given.claim, given.queries);
  if (kind === 'sources') return readingMessage(given.claim, given.sources, { today: given.today, newId });
  const request = {
    content: given.content, sourceType: given.source_type, metadata: given.metadata, today: given.today, newId,
    bylinePresent: given.byline_present, datePresent: given.date_present, originalLength: given.original_length,
    signals: given.heuristic_signals,
  };
  return kind === 'analysis' ? analysisMessage(request) : reviewMessage(request, JSON.parse(given.analysis));
}

/** Without what is different every time, and without the middle of a very long message. */
function tidy(text) {
  const [, id] = /Data block ID: (\w{16})/.exec(text) ?? [];
  const same = text.replace(/(?<=Today's date: )\S+/g, 'TODAY').replaceAll(id ?? /$^/g, 'ID');
  return same.length < 5000 ? same : `${same.slice(0, 1000)} [${same.length}] ${same.slice(-500)}`;
}

const AI = { provider: 'anthropic', key: 'fake-key', model: 'claude-opus-5-6' };

/** Runs `work` with a stand-in for Claude that gives `answers` in turn, and one for the rest of the internet. */
async function withClaude(answers, work, internet) {
  const replies = answers.values();
  const asked = [];
  const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout };
  globalThis.setTimeout = (then, _, ...rest) => real.setTimeout(then, 0, ...rest); // nobody has to wait for a second try
  globalThis.fetch = async (url, { body }) => {
    if (!body) return internet(new URL(url));
    const { system: [{ text: system }], messages } = JSON.parse(body);
    const [step] = Object.entries(prompts.instructions).find(([, known]) => system.startsWith(known));
    asked.push({ step, message: tidy(messages[0].content.at(-1).text) });
    const reply = replies.next().value;
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'retry-after': '0' } });
  };
  try {
    return { asked, result: await work() };
  } catch (e) {
    if (!e.code) throw e;
    return { asked, result: { error: e.code, usage: e.usage } };
  } finally {
    Object.assign(globalThis, real);
    assert.ok(replies.next().done, 'Some answers were never asked for');
  }
}

/** A whole check of a text, page or image. */
const check = ({ text, times = 1, page, image, answers }) => withClaude(answers, () => (page ? analyzePage({ ...page, ai: AI })
  : image ? analyzeImage({ image: new File([image.data], image.filename), ai: AI })
    : analyzeText({ text: text.repeat(times), ai: AI })));

let runs = 0;

/** A whole look-up. backend/tests/test_shared.py explains what is given. */
async function lookup({ claim, sourceUrl, titles, articles, reviews, answers }) {
  const { OPEN_SOURCES: sources } = await import(`../../extension/sources.js?${++runs}`); // which remembers nothing yet
  const { asked, result } = await withClaude(answers, () => checkClaim({ claim, sourceUrl, ai: AI, sources }), ({ host, searchParams }) => {
    const title = searchParams.get('titles');
    const found = host === 'www.ebi.ac.uk' ? reviews && { resultList: { result: reviews.found } }
      : title ? articles[title] && { query: { pages: [{ title, extract: articles[title] }] } }
        : titles && { query: { search: (titles[searchParams.get('srsearch')] ?? []).map(name => ({ title: name })) } };
    return new Response(JSON.stringify(found), { status: found ? 200 : 503 });
  });
  if (result.error && !result.usage.calls) result.usage = null; // the backend says nothing instead of 0 calls
  return { asked, result: result.checked_on ? { ...result, checked_on: 'TODAY' } : result };
}

function context({ text, quote }) {
  const finder = quoteFinder(text);
  return finder.around(...finder.locate(quote));
}

const cutoff = ({ sentence, language }) => stands(...sentence.split(/[[\]]/), language);

const excerptFor = ({ text, subjects, limit }) => ({
  about: isAbout(text, subjects),
  coverage: Number(coverage(text, subjects[0]).toFixed(6)),
  excerpt: excerpt(text, keyTerms(subjects), limit),
});

const verdict = ({ evidence, harm }) => ({ finding: weigh(evidence), minimum_risk: minimumRisk(harm, evidence) });

const EXAMPLES = {
  messages: message,
  quotes: ({ text, quote }) => quoteFinder(text).find(quote),
  answers: ({ format, answer }) => readAnswer(format, answer),
  review: ({ result, review }) => applyReview(result, review),
  style: styleSignals,
  bylines: bylineIn,
  cuts: ({ text, limit }) => cutAtSentence(text, limit),
  costs: ({ model, usage }) => costOf(model, usage),
  checks: check,
  contexts: context,
  cutoffs: cutoff,
  languages: languageOf,
  sites: url => ({ site: siteOf(url), kind: kindOf(url), isPost: isPost(url) }),
  excerpts: excerptFor,
  verdicts: verdict,
  lookups: lookup,
};

test('every shared example is used', () => {
  assert.deepEqual(readdirSync(FOLDER).sort(), [...Object.keys(EXAMPLES), 'pages'].map(name => `${name}.json`).sort());
});

for (const [name, run] of Object.entries(EXAMPLES)) {
  for (const [i, example] of load(`${name}.json`).entries()) {
    test(`${name}: ${example.name ?? i}`, async () => assert.deepEqual(await run(example.given), example.gives));
  }
}

for (const { text, quote, found } of load('../word_boundaries.json')) {
  test(`quote at whole words: ${quote} in ${text}`, () => assert.equal(quoteFinder(text).find(quote), found));
}
