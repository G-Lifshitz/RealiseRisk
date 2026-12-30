import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzeWith, checkWith } from '../../web/ui/api.js';

test('a look-up sends the words of the text, so a page they were copied from can be told apart', async () => {
  const sent = [];
  const settings = { headers: async () => ({}), call: async (path, { body }) => sent.push([path, JSON.parse(body)]) };
  await checkWith(settings)({ claim: { claim_id: 'C1', quote: 'tea cures flu', claim_text: 'Tea cures the flu.' } });
  assert.equal(sent[0][0], '/check');
  assert.equal(sent[0][1].claim.quote, 'tea cures flu');
});

const checkLink = async (VIDEOS, answer = async () => ({})) => {
  const sent = [];
  const call = (path, { body }) => {
    sent.push([path, JSON.parse(body)]);
    return answer();
  };
  await analyzeWith({ VIDEOS, headers: async () => ({}), call }, 'test')({ kind: 'url', value: 'https://www.reddit.com/r/a/1' });
  return sent;
};

test('where videos can\u2019t be checked, every request for a link tells the backend not to download one', async () => {
  const sent = await checkLink(false);
  assert.deepEqual(sent.map(([path, { video }]) => [path, video]), [['/page', false], ['/analyze/url', false]]);
  for (const [, body] of await checkLink(true)) assert.ok(!('video' in body));
});

test('a backend that doesn\u2019t know that yet is not asked again without it', async () => {
  const old = async () => { throw new Error('The request has a problem with video: Extra inputs are not permitted.'); };
  await assert.rejects(checkLink(false, old), /backend is older than this extension/);
  await assert.rejects(checkLink(false, async () => { throw new Error('No'); }), /^Error: No$/);
});
