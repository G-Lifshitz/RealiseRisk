import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { finderFor } from '../../web/ui/words.js';

const cases = JSON.parse(readFileSync(new URL('../word_boundaries.json', import.meta.url)));

for (const { text, quote, found, at } of cases) {
  test(`${quote} in ${text}`, () => {
    const place = finderFor(text)(quote);
    assert.equal(place && text.slice(...place), found);
    if (at) assert.equal(place[0], at);
  });
}

test('case, spacing and the style of apostrophes make no difference', () => {
  const text = 'They said IT\u2019S  a\ncure.';
  assert.deepEqual(finderFor(text)("it's a cure"), [10, 22]);
});

test('the same words are found with exactly the same capitals first', () => {
  assert.deepEqual(finderFor('Now or never. Buy it now!')('now'), [21, 24]);
});

test('an empty passage is nowhere', () => assert.equal(finderFor('Some text')('  '), null));
