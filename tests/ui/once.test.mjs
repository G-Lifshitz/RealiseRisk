import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { Once } from '../../extension/once.js';

// Node works this out on another thread. On a busy computer that can take longer than settle() waits.
crypto.subtle.digest = async (_, bytes) => createHash('sha256').update(bytes).digest();

const COST = { calls: 2, cost_usd: 0.05, from_earlier: false };

/** Work that ends when the test says so. `store` outlives it, as Chrome's outlives the page. */
function setUp(store = new Map()) {
  const once = new Once({ get: async key => structuredClone(store.get(key)), set: async (key, value) => { store.set(key, structuredClone(value)); } });
  const started = [];
  const ask = (question, { signal = new AbortController().signal, ...options } = {}) => once.run(
    question, stop => new Promise((done, fail) => started.push({ stop, done, fail })), { signal, ...options },
  );
  return { ask, started, store };
}
const settle = () => new Promise(done => { setTimeout(done, 5); });

test('an answer is paid for once, also after the page was closed', async () => {
  const { ask, started, store } = setUp();
  const first = ask(['a']);
  await settle();
  started[0].done({ risk: 'low', usage: COST });
  assert.deepEqual(await first, { risk: 'low', usage: COST });
  const again = await ask(['a']);
  assert.equal(again.risk, 'low');
  assert.deepEqual([again.usage.calls, again.usage.cost_usd, again.usage.from_earlier], [0, 0, true]);

  const later = setUp(store);
  assert.deepEqual(await later.ask(['a']), again);
  assert.equal(started.length + later.started.length, 1);
  assert.ok(!JSON.stringify([...store]).includes('"a"')); // what was asked can't be read there
});

test('two that ask at once share the work, and only one hears what it cost', async () => {
  const { ask, started } = setUp();
  const both = [ask(['a']), ask(['a'])];
  await settle();
  assert.equal(started.length, 1);
  started[0].done({ usage: COST });
  assert.deepEqual((await Promise.all(both)).map(({ usage }) => usage.calls), [2, 0]);
});

test('work is stopped when nobody waits for it any more, and starts again the next time', async () => {
  const { ask, started } = setUp();
  const stops = [new AbortController(), new AbortController()];
  const both = stops.map(({ signal }) => assert.rejects(ask(['a'], { signal }), { name: 'AbortError' }));
  await settle();
  stops[0].abort();
  await both[0];
  assert.equal(started[0].stop.aborted, false);
  stops[1].abort();
  await both[1];
  assert.equal(started[0].stop.aborted, true);

  const next = ask(['a']);
  await settle();
  assert.equal(started.length, 2);
  started[1].done({ usage: COST });
  assert.equal((await next).usage, COST);
});

test('an error or a useless answer is not kept', async () => {
  const { ask, started } = setUp();
  const first = assert.rejects(ask(['a']), /No credit/);
  await settle();
  started[0].fail(new Error('No credit.'));
  await first;
  const isWorthKeeping = ({ risk }) => risk !== 'unknown';
  for (const at of [1, 2]) {
    const next = ask(['a'], { isWorthKeeping });
    await settle();
    started[at].done({ risk: 'unknown', usage: COST });
    assert.equal((await next).usage, COST);
  }
});

test('keeps the last twenty', async () => {
  const { ask, started } = setUp();
  for (let i = 0; i <= 20; i++) {
    const answer = ask([i]);
    await settle();
    started[i].done({ i, usage: COST });
    await answer;
  }
  assert.equal((await ask([1])).i, 1);
  ask([0]).catch(() => {});
  await settle();
  assert.equal(started.length, 22);
});
