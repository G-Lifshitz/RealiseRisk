import assert from 'node:assert/strict';
import test from 'node:test';

import { costLine } from '../../web/ui/cost.js';

const used = (cost_usd, extra = {}) => ({
  calls: 2, input_tokens: 9000, reused_tokens: 0, output_tokens: 1000, searches: 0, cost_usd, from_earlier: false, ...extra,
});
const saved = used(0, { calls: 0, input_tokens: 0, output_tokens: 0, from_earlier: true });

test('the analysis and its look-ups are added up, and called an estimate', () => {
  assert.deepEqual(costLine([used(0.12), used(0.07), used(0.066)]), { label: 'Estimated AI cost', amount: '$0.26' });
  assert.deepEqual(costLine([used(0.12)], true), { label: 'Est. AI cost so far', amount: '$0.12' });
  assert.equal(costLine([used(0.004)]).amount, '<$0.01');
});

test('one call without a price means tokens, never a made-up price', () => {
  assert.deepEqual(costLine([used(0.12), used(null)]), { label: 'AI tokens used', amount: '20,000' });
  assert.equal(costLine([used(null)], true).label, 'AI tokens so far');
});

test('a local model and an answer from earlier cost nothing', () => {
  assert.deepEqual(costLine([used(0)]), { label: 'AI cost, local model', amount: 'none' });
  assert.deepEqual(costLine([used(0)], false, 'free model'), { label: 'AI cost, free model', amount: 'none' });
  assert.deepEqual(costLine([saved, saved]), { label: 'AI cost, saved check', amount: 'none' });
  assert.deepEqual(costLine([saved, used(0.07)]), { label: 'Estimated AI cost', amount: '$0.07' });
});

test('without usage there is no line, not a wrong total', () => {
  assert.equal(costLine([]), null);
  assert.equal(costLine([undefined]), null);
  assert.equal(costLine([used(0.12), undefined]), null);
});
