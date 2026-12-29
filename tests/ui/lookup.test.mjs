// What only the extension's own look-ups do: how they call the open sources, and how they stop. That they give the same as
// the backend is tested in shared.test.mjs. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { checkClaim } from '../../extension/lookup.js';

const CLAIM = {
  claim_id: 'C1', quote: '', claim_text: 'The Great Wall of China is visible from the Moon.', claim_type: 'verifiable_fact',
  topic: 'science', potential_harm: 'medium', search_queries: ['Great Wall visible Moon'],
};
const DENIAL = 'The Great Wall of China cannot be seen from the Moon with the naked eye, astronauts say.';
const ARTICLE = `${DENIAL} Builders worked on the wall in China for many centuries.`;
const READING = { quotes: [{ source: 'S1', quote: DENIAL, note: 'Denies it.', stance: 'contradicts' }], summary: 'No.', gaps: [] };
const answer = text => ({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 100, completion_tokens: 10, cost: 0.25 } });
const json = (body, options) => new Response(JSON.stringify(body), options);

const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, timeout: AbortSignal.timeout };
let calls; // [URL, options] of everything that was fetched
let waits; // how long the code wanted to wait, in milliseconds
let answers; // who is asked: what to answer
let sources; // which remember nothing yet
let runs = 0;
let awake;

/** Never answers, but stops when it is told to. */
const silence = (_, { signal }) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });

beforeEach(async () => {
  calls = [];
  waits = [];
  answers = {
    search: () => json({ query: { search: [{ title: 'Great Wall' }] } }),
    article: () => json({ query: { pages: [{ title: 'Great Wall', extract: ARTICLE }] } }),
    reviews: () => json({ resultList: { result: [] } }),
    ai: () => json(answer(JSON.stringify(READING))),
  };
  globalThis.fetch = async (address, options) => {
    options.signal.throwIfAborted();
    const url = new URL(address);
    calls.push([url, options]);
    const who = options.body ? 'ai' : url.host === 'www.ebi.ac.uk' ? 'reviews' : url.searchParams.has('titles') ? 'article' : 'search';
    return answers[who](url, options);
  };
  globalThis.setTimeout = (then, ms, ...rest) => {
    waits.push(ms);
    return real.setTimeout(then, 0, ...rest);
  };
  awake = setInterval(() => {}, 1000); // the timers of AbortSignal don't keep Node running
  ({ OPEN_SOURCES: sources } = await import(`../../extension/sources.js?look-up-${++runs}`));
});
afterEach(() => {
  clearInterval(awake);
  globalThis.fetch = real.fetch;
  globalThis.setTimeout = real.setTimeout;
  AbortSignal.timeout = real.timeout;
});

const check = options => checkClaim({ claim: CLAIM, ai: { provider: 'openrouter', key: 'fake-user-key', model: 'some/model' }, sources, ...options });
const askedFor = host => calls.filter(([url]) => url.host === host);

test('the sources get the search words, and nothing about the reader', async () => {
  const result = await check({ sourceUrl: 'https://news.example/private-page' });
  assert.equal(result.finding, 'disputed');
  assert.deepEqual([result.usage.calls, result.usage.cost_usd], [1, 0.25]);
  const open = calls.filter(([, { body }]) => !body);
  assert.deepEqual(open.map(([url]) => url.host).sort(), ['en.wikipedia.org', 'en.wikipedia.org', 'www.ebi.ac.uk']);
  for (const [url, options] of open) {
    assert.doesNotMatch(`${url} ${JSON.stringify(options.headers)}`, /fake-user-key|news\.example|private-page|@|github/i);
    assert.deepEqual([options.credentials, options.referrerPolicy, options.redirect, options.cache], ['omit', 'no-referrer', 'error', 'no-store']);
  }
  for (const [url] of askedFor('en.wikipedia.org')) assert.equal(url.searchParams.get('origin'), '*');
});

test('Wikipedia is asked one thing at a time and nothing twice, whatever number of claims is looked up', async () => {
  let [running, most] = [0, 0];
  for (const who of ['search', 'article']) {
    const reply = answers[who];
    answers[who] = async () => {
      most = Math.max(most, running += 1);
      await new Promise(resolve => { real.setTimeout(resolve, 5); });
      running -= 1;
      return reply();
    };
  }
  await Promise.all([check(), check({ claim: { ...CLAIM, search_queries: ['wall Moon', 'wall astronauts'] } })]);
  assert.equal(most, 1);
  const before = askedFor('en.wikipedia.org').length;
  assert.equal((await check()).finding, 'disputed');
  assert.equal(askedFor('en.wikipedia.org').length, before);
});

test('when Wikipedia says how long to wait, that is respected', async () => {
  const busy = seconds => () => json({}, { status: 429, headers: { 'retry-after': seconds } });
  answers.search = busy('60');
  const { limits } = await check();
  assert.ok(limits.includes('This search failed: Wikipedia.'));
  await check({ claim: { ...CLAIM, search_queries: ['something else'] } });
  assert.equal(askedFor('en.wikipedia.org').length, 1);
  assert.deepEqual(waits, []);
});

test('a source that is slow, broken or too large does not stop the check', async () => {
  AbortSignal.timeout = () => real.timeout(20);
  const review = { source: 'MED', id: '1', title: 'A review', abstractText: ARTICLE };
  const broken = [
    silence,
    () => { throw new TypeError('Failed to fetch'); },
    () => new Response('<html>'),
    () => json({ error: { code: 'cirrussearch-too-busy-error' } }),
    () => new Response('x'.repeat(3_000_001)),
  ];
  answers.reviews = () => json({ resultList: { result: [review] } });
  for (const [i, reply] of broken.entries()) {
    answers.search = reply;
    // The AI has a long time limit of its own, but here it answers at once.
    const { finding, searched, limits } = await check({ claim: { ...CLAIM, search_queries: [`search ${i}`] } });
    assert.deepEqual([finding, searched], ['disputed', ['Medical research (Europe PMC)']]);
    assert.equal(limits[0], 'This search failed: Wikipedia.');
  }
});

test('stopping works at every step, and nothing is asked after it', async () => {
  for (const step of ['search', 'reviews', 'article', 'ai']) {
    const stop = new AbortController();
    const reply = answers[step];
    calls = [];
    answers[step] = (...request) => {
      real.setTimeout(() => stop.abort());
      return silence(...request);
    };
    const claim = { ...CLAIM, search_queries: [`words for ${step}`] };
    if (step === 'ai') answers.article = () => json({ query: { pages: [{ extract: ARTICLE }] } });
    await assert.rejects(check({ claim, signal: stop.signal }), { name: 'AbortError' });
    const before = calls.length;
    await new Promise(resolve => { real.setTimeout(resolve, 10); });
    assert.equal(calls.length, before);
    answers[step] = reply;
  }
  const stopped = AbortSignal.abort();
  calls = [];
  await assert.rejects(check({ signal: stopped }), { name: 'AbortError' });
  assert.equal(calls.length, 0);
});

test('a check that is stopped while it waits for Wikipedia ends at once, and the others go on', async () => {
  const stop = new AbortController();
  let goOn;
  const reply = answers.search;
  answers.search = () => new Promise(resolve => { goOn = () => resolve(reply()); });
  const first = check();
  const second = check({ claim: { ...CLAIM, search_queries: ['wall'] }, signal: stop.signal });
  const third = check({ claim: { ...CLAIM, search_queries: ['moon'] } });
  await new Promise(resolve => { real.setTimeout(resolve, 5); });
  stop.abort();
  await assert.rejects(second, { name: 'AbortError' });
  assert.equal(askedFor('en.wikipedia.org').length, 1);
  answers.search = reply;
  goOn();
  assert.deepEqual((await Promise.all([first, third])).map(({ finding }) => finding), ['disputed', 'disputed']);
});

test('more sources can be added, and a bad one does no harm', async () => {
  const page = { url: 'https://www.nasa.gov/wall', title: 'The wall', text: ARTICLE, date: null };
  const wide = { name: 'The web', isWide: true, suits: () => true, search: async () => [{ url: page.url, read: async () => page }] };
  const bad = { name: 'Bad', suits: () => true, search: () => { throw new Error('No.'); } };
  const unreadable = { ...wide, name: 'Closed', isWide: false, search: async () => [{ url: 'https://closed.example/', read: () => { throw new Error('No.'); } }] };
  const other = { ...wide, name: 'Other', suits: () => false };
  const { evidence, searched, limits, minimum_risk: risk } = await check({ sources: [wide, bad, unreadable, other] });
  assert.deepEqual(evidence.map(({ site, kind }) => [site, kind]), [['nasa.gov', 'official']]);
  assert.deepEqual(searched, ['The web', 'Closed']);
  assert.deepEqual(limits, ['This search failed: Bad.', '1 of the 2 pages found could not be opened.']);
  assert.equal(risk, 'medium');
});

test('a model that ignores the format gets it in words when it is asked again', async () => {
  const replies = ['I would rather talk about the weather.', JSON.stringify(READING)];
  answers.ai = () => json(answer(replies.shift()));
  assert.equal((await check()).usage.calls, 2);
  const bodies = calls.filter(([, { body }]) => body).map(([, { body }]) => JSON.parse(body));
  assert.deepEqual(bodies.map(body => 'response_format' in body), [true, false]);
});
