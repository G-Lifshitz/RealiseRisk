// Examples that the extension and the backend must answer in exactly the same way. backend/tests/test_shared.py runs the
// same files, and writes them. pages.json needs a browser, so tests/browser/reader.spec.mjs runs it. Nothing leaves this
// computer.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { analyzeImage, analyzePage, analyzeText, applyReview, cutAtSentence } from '../../extension/analysis.js';
import { readAnswer } from '../../extension/answers.js';
import { bylineIn } from '../../extension/bylines.js';
import {
  analysisMessage, readingMessage, retryMessage, reviewMessage, searchMessage,
} from '../../extension/messages.js';
import { costOf } from '../../extension/prices.js';
import prompts from '../../extension/prompts.json' with { type: 'json' };
import { quoteFinder } from '../../extension/quotes.js';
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

/** A whole check, with a stand-in for Claude that gives `answers` in turn. */
async function check({ text, times = 1, page, image, answers }) {
  const replies = answers.values();
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, { body }) => {
    const { system: [{ text: system }], messages } = JSON.parse(body);
    const [step] = Object.entries(prompts.instructions).find(([, known]) => system.startsWith(known));
    asked.push({ step, message: tidy(messages[0].content.at(-1).text) });
    const reply = replies.next().value;
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'retry-after': '0' } });
  };
  const ai = { provider: 'anthropic', key: 'fake-key', model: 'claude-opus-5-6' };
  try {
    const result = page ? analyzePage({ ...page, ai })
      : image ? analyzeImage({ image: new File([image.data], image.filename), ai })
        : analyzeText({ text: text.repeat(times), ai });
    return { asked, result: await result };
  } catch (e) {
    if (!e.code) throw e;
    return { asked, result: { error: e.code, usage: e.usage } };
  } finally {
    globalThis.fetch = realFetch;
    assert.ok(replies.next().done, 'Some answers were never asked for');
  }
}

const EXAMPLES = {
  messages: message,
  quotes: ({ text, quote }) => quoteFinder(text)(quote),
  answers: ({ format, answer }) => readAnswer(format, answer),
  review: ({ result, review }) => applyReview(result, review),
  style: styleSignals,
  bylines: bylineIn,
  cuts: ({ text, limit }) => cutAtSentence(text, limit),
  costs: ({ model, usage }) => costOf(model, usage),
  checks: check,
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
  test(`quote at whole words: ${quote} in ${text}`, () => assert.equal(quoteFinder(text)(quote), found));
}
