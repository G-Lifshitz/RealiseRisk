import assert from 'node:assert/strict';
import test from 'node:test';

import { checkWith } from '../../web/ui/api.js';

test('a look-up sends the words of the text, so a page they were copied from can be told apart', async () => {
  const sent = [];
  const settings = { headers: async () => ({}), call: async (path, { body }) => sent.push([path, JSON.parse(body)]) };
  await checkWith(settings)({ claim: { claim_id: 'C1', quote: 'tea cures flu', claim_text: 'Tea cures the flu.' } });
  assert.equal(sent[0][0], '/check');
  assert.equal(sent[0][1].claim.quote, 'tea cures flu');
});
