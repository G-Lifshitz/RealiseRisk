import assert from 'node:assert/strict';
import test from 'node:test';

import { cannotOpen, fitInside, formatOf } from '../../web/ui/picture.js';

const bytes = text => Uint8Array.from(text, char => char.charCodeAt(0));

test('an image is known by its content, not by its name', () => {
  const starts = {
    jpeg: '\xff\xd8\xff\xe0', png: '\x89PNG\r\n\x1a\n', gif: 'GIF89a', webp: 'RIFF\x10\n\x00\x00WEBPVP8 ', bmp: 'BM6\x00',
    avif: '\x00\x00\x00\x1cftypavif', heic: '\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1',
  };
  for (const [format, start] of Object.entries(starts)) assert.equal(formatOf(bytes(start)), format);
  assert.equal(formatOf(bytes('\x00\x00\x00\x1cftypmif1\x00\x00\x00\x00mif1avif')), 'avif');
  for (const svg of ['<svg xmlns="http://www.w3.org/2000/svg"/>', '<?xml version="1.0"?>\n<svg/>', '\xef\xbb\xbf <!-- x --><svg/>']) {
    assert.equal(formatOf(bytes(svg)), 'svg');
  }
  assert.equal(formatOf(bytes('%PDF-1.7')), '');
});

test('large images are shrunk in proportion, small ones are left alone', () => {
  assert.deepEqual(fitInside(800, 600), [800, 600]);
  assert.deepEqual(fitInside(5152, 2576), [2576, 1288]);
  assert.deepEqual(fitInside(10, 20_000), [1, 2576]);
});

test('people learn what to do with a photo this browser can\u2019t open', () => {
  assert.match(cannotOpen('heic'), /HEIC.*JPEG or PNG/);
  assert.match(cannotOpen(''), /JPEG or PNG/);
});
