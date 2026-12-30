// Getting a key from OpenRouter. Chrome's window and OpenRouter are stand-ins, and nothing leaves this computer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';

import { connectOpenRouter } from '../../extension/connect.js';

const HOME = 'https://extension-id.chromiumapp.org/openrouter';
const KEY = 'fake-new-key';
const realFetch = globalThis.fetch;
let visits; // what OpenRouter's page was opened with
let sent;
let comeBack; // from what was asked for to the address OpenRouter sends the reader to
let answer;

beforeEach(() => {
  visits = [];
  sent = [];
  comeBack = ({ state }) => `${HOME}?${new URLSearchParams({ code: 'the-code', state })}`;
  answer = () => new Response(JSON.stringify({ key: KEY }));
  globalThis.chrome = {
    identity: {
      getRedirectURL: path => `https://extension-id.chromiumapp.org/${path}`,
      async launchWebAuthFlow({ url, interactive }) {
        assert.equal(interactive, true);
        const { origin, pathname, searchParams } = new URL(url);
        assert.equal(origin + pathname, 'https://openrouter.ai/auth');
        visits.push(Object.fromEntries(searchParams));
        return comeBack(visits.at(-1));
      },
    },
  };
  globalThis.fetch = async (url, options) => {
    sent.push({ url, ...options, body: JSON.parse(options.body) });
    return answer();
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete globalThis.chrome;
});

test('every attempt has a verifier and a state of its own, and only the challenge is in the address', async () => {
  for (let i = 0; i < 2; i++) assert.equal(await connectOpenRouter(), KEY);
  visits.forEach((visit, i) => {
    const { url, body, headers, ...options } = sent[i];
    assert.equal(url, 'https://openrouter.ai/api/v1/auth/keys');
    assert.deepEqual(Object.keys(body), ['code', 'code_verifier', 'code_challenge_method']);
    assert.match(body.code_verifier, /^[\w-]{43}$/);
    assert.deepEqual(visit, {
      callback_url: HOME, code_challenge: createHash('sha256').update(body.code_verifier).digest('base64url'), code_challenge_method: 'S256',
      state: visit.state, key_label: 'RealiseRisk', limit: '5',
    });
    assert.match(visit.state, /^[\w-]{43}$/);
    assert.notEqual(visit.state, body.code_verifier);
    assert.deepEqual(headers, { 'Content-Type': 'application/json' });
    assert.deepEqual([options.redirect, options.credentials, options.referrerPolicy, options.cache], ['error', 'omit', 'no-referrer', 'no-store']);
  });
  assert.notEqual(sent[0].body.code_verifier, sent[1].body.code_verifier);
  assert.notEqual(visits[0].state, visits[1].state);
});

test('a code is only exchanged when it comes back to us with the state of this attempt', async () => {
  for (const address of [
    undefined, 'not an address', `${HOME}?code=x`, `${HOME}?code=x&state=another`, `${HOME}?error=access_denied`, HOME,
    'https://extension-id.chromiumapp.org.example.com/openrouter?code=x',
  ]) {
    comeBack = () => address;
    await assert.rejects(connectOpenRouter(), /Nothing was changed\.$/);
  }
  comeBack = ({ state }) => `https://extension-id.chromiumapp.org/other?${new URLSearchParams({ code: 'x', state })}`;
  await assert.rejects(connectOpenRouter());
  assert.deepEqual(sent, []);
});

test('what goes wrong is said in our own words, without the code or anything else that came back', async () => {
  const fails = async (setUp, message) => {
    setUp();
    await assert.rejects(connectOpenRouter(), error => {
      assert.match(error.message, message);
      assert.doesNotMatch(error.message + error.stack + error.cause, /the-code|echo/);
      return true;
    });
  };
  await fails(() => { comeBack = () => { throw new Error('echo the-code'); }; }, /window was closed/);
  comeBack = ({ state }) => `${HOME}?${new URLSearchParams({ code: 'the-code', state })}`;
  const json = (body, status = 200) => () => { answer = () => new Response(JSON.stringify(body), { status }); };
  for (const setUp of [
    json({ error: { message: 'echo the-code' } }, 403), json({ key: KEY }, 500), json({}), json({ key: 7 }), json({ key: 'two words' }), json(null),
    () => { answer = () => new Response('<html>echo</html>'); }, () => { answer = () => { throw new TypeError('echo'); }; },
  ]) await fails(setUp, /^OpenRouter did not connect\. Try again, or paste a key instead\./);
});
