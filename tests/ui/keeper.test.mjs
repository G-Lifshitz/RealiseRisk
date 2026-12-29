import assert from 'node:assert/strict';
import test from 'node:test';

import { Keeper, keyOf } from '../../extension/keeper.js';

const used = (cost, more) => ({ calls: 2, cost_usd: cost, ...more });
const CLAIM = { claim_id: 'C1', claim_text: 'It cures everything.' };
const INPUT = { kind: 'text', value: 'It cures everything.', sourceUrl: 'https://news.example/a' };

/** A keeper with answers that arrive when the test says so. `store` outlives it, like Chrome's outlives the page. */
function setUp(store = new Map()) {
  const asked = [];
  const later = what => request => new Promise((done, fail) => asked.push({ what, request, done, fail }));
  const keeper = new Keeper({
    store: {
      get: async key => structuredClone(store.get(key)),
      set: async (key, value) => { store.set(key, structuredClone(value)); },
      remove: async key => { store.delete(key); },
    },
    analyze: later('analyze'),
    lookUp: later('lookUp'),
  });
  return { keeper, store, asked, kept: (windowId = 1) => store.get(keyOf(windowId)) };
}
const settle = () => new Promise(done => { setTimeout(done); });

test('keeps the result, the look-ups and what they cost', async () => {
  const { keeper, asked, kept } = setUp();
  const route = { ai: { key: 'private key' } };
  await keeper.start(1, { id: 'a', input: INPUT, html: '<p>private</p>', route });
  assert.equal(asked[0].request.html, '<p>private</p>');
  assert.equal(asked[0].request.route, route);
  asked[0].request.onText('The text', 'The title');
  await settle();
  assert.deepEqual(kept().page, { text: 'The text', title: 'The title' });
  asked[0].done({ claims: [CLAIM], usage: used(0.05) });
  await settle();
  assert.equal(await keeper.check(1, { id: 'a', claim: CLAIM, route }), 1);
  assert.equal(asked[1].request.route, route);
  assert.equal(kept().checks.C1.state, 'busy');
  asked[1].done({ finding: 'disputed', usage: used(0.02) });
  await settle();
  assert.equal(kept().checks.C1.result.finding, 'disputed');
  assert.deepEqual(kept().used, [used(0.05), used(0.02)]);
  assert.ok(!JSON.stringify(kept()).includes('private'));

  assert.equal(await keeper.check(1, { id: 'a', claim: CLAIM }), 1); // asking for it again starts nothing and costs nothing
  assert.deepEqual(await keeper.open(1), kept());
  assert.equal(asked.length, 2);
  assert.equal(kept().used.length, 2);
});

test('a failed look-up can be tried again, and counts what it used', async () => {
  const { keeper, asked, kept } = setUp();
  await keeper.start(1, { id: 'a', input: INPUT });
  asked[0].done({ usage: used(0.05) });
  await settle();
  await keeper.check(1, { id: 'a', claim: CLAIM });
  asked[1].fail(Object.assign(new Error('Wait a minute.'), { usage: used(0.01) }));
  await settle();
  assert.deepEqual(kept().checks.C1, { turn: 1, state: 'failed', message: 'Wait a minute.', usage: used(0.01) });
  assert.equal(await keeper.check(1, { id: 'a', claim: CLAIM }), 2);
  asked[2].fail(new Error('No credit.')); // before anything was paid for
  await settle();
  assert.deepEqual(kept().used, [used(0.05), used(0.01)]);
});

test('keeps what went wrong', async () => {
  const { keeper, asked, kept } = setUp();
  await keeper.start(1, { id: 'a', input: INPUT });
  asked[0].fail(Object.assign(new Error('OpenAI refused the key.'), { code: 'invalid_key' }));
  await settle();
  assert.deepEqual(kept().error, { message: 'OpenAI refused the key.', code: 'invalid_key' });
});

test('stopping cancels the requests, and nothing comes back later', async () => {
  const { keeper, asked, kept } = setUp();
  await keeper.start(1, { id: 'a', input: INPUT });
  await keeper.stop(1);
  assert.ok(asked[0].request.signal.aborted);
  asked[0].done({ usage: used(0.05) });
  await settle();
  assert.equal(kept(), undefined);
  assert.equal(await keeper.open(1), null);
});

test('a new check takes the place of the old one, and every window has its own', async () => {
  const { keeper, asked, kept } = setUp();
  await keeper.start(1, { id: 'a', input: INPUT });
  await keeper.start(2, { id: 'b', input: INPUT });
  await keeper.start(1, { id: 'c', input: INPUT });
  assert.deepEqual(asked.map(({ request }) => request.signal.aborted), [true, false, false]);
  asked[0].done({ summary: 'old' });
  asked[2].done({ summary: 'new' });
  await settle();
  assert.equal(kept(1).result.summary, 'new');
  assert.equal(kept(2).id, 'b');
  assert.equal(await keeper.check(1, { id: 'a', claim: CLAIM }), null); // about a result that is gone
});

test('says so when Chrome ended the hidden page in the middle of a check', async () => {
  const before = setUp();
  await before.keeper.start(1, { id: 'a', input: INPUT });
  await before.keeper.start(2, { id: 'b', input: INPUT });
  before.asked[1].done({ usage: used(0.05) });
  await settle();
  await before.keeper.check(2, { id: 'b', claim: CLAIM });
  const { keeper } = setUp(before.store);
  assert.match((await keeper.open(1)).error.message, /Start it again/);
  const second = await keeper.open(2);
  assert.equal(second.error, null);
  assert.equal(second.checks.C1.state, 'failed');
  assert.equal(await keeper.check(2, { id: 'b', claim: CLAIM }), 2);
});
