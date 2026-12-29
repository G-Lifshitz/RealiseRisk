import assert from 'node:assert/strict';
import test from 'node:test';

import { cutUp, shorten, spotFor, withoutSite } from '../../web/ui/cuttings.js';

test('an article is cut at its sentences, and short ones join the next', () => {
  const pieces = cutUp('Prices rose 3.5 percent in the U.S. last year. Why? Nobody knows for sure, said “the expert.” Shops closed early on Monday.');
  assert.deepEqual(pieces, [
    'Prices rose 3.5 percent in the U.S.', 'last year. Why? Nobody knows for sure, said “the expert.”', 'Shops closed early on Monday.',
  ]);
});

test('a short text is cut into phrases, and nothing gets lost', () => {
  const text = 'This tea cures diabetes in seven days and doctors do not want you to know about it at all.';
  const pieces = cutUp(text);
  assert.ok(pieces.length >= 3);
  assert.equal(pieces.join(' '), text);
  assert.deepEqual(cutUp('Hi'), ['Hi']);
});

test('text without spaces or full stops still fits on a cutting', () => {
  assert.ok(cutUp('x'.repeat(9000)).every(piece => piece.length <= 121));
  assert.ok(cutUp('市议会周二投票决定关闭旧桥两年。'.repeat(9)).length > 1);
  assert.ok(cutUp('One sentence of a very long article. '.repeat(900)).length <= 24);
});

test('long text is cut between words, never inside an emoji', () => {
  assert.equal(shorten('one two three four', 12), 'one two…');
  assert.equal(shorten('😀😀😀😀', 3), '😀😀😀…');
});

test('cuttings come from the side they lie on', () => {
  for (let i = 0; i < 20; i++) {
    const { x, y, side, swing } = spotFor(i, () => 0.5);
    assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1);
    assert.equal(Math.sign(swing), side);
    if (x === 0) assert.equal(side, -1);
    if (x === 1) assert.equal(side, 1);
  }
});

test('the name of the site is taken off a title, but parts of the title are not', () => {
  assert.equal(withoutSite('Old bridge to close for two years | The Daily Note'), 'Old bridge to close for two years');
  assert.equal(withoutSite('Old bridge to close for two years - BBC News'), 'Old bridge to close for two years');
  for (const title of ['Spider-Man returns to cinemas this summer', 'Bridge | Daily Note', 'A long title about bridges \u2013 and why the council decided to close all of them', '']) {
    assert.equal(withoutSite(title), title);
  }
});
