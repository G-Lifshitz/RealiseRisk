// What to cut out of an article while it is being checked, and where each cutting lands. No DOM in here, so the mobile
// app can use it too.

const SHORT = 28;
const LONG = 120;
const MAX = 24;
const SENTENCE_END = /(?<=[.!?\u2026\u061f\u0964]["'\u201d\u2019)\]]*)\s+|(?<=[\u3002\uff01\uff1f])|\n+/;

/** The places a cutting can lie, as a share of the free room, so it always stays on the page. Used in turn. */
const SPOTS = [[0, 0.04], [0.92, 0.34], [0.1, 1], [1, 0], [0.42, 0.6], [0, 0.48], [0.86, 0.94]];

/** Seconds between two cuttings. The first few come quickly, so the wait starts with something to see. */
export const pauseAfter = count => (count < 3 ? 0.5 : 1.35);

/** Pieces of a text that are short enough for one cutting. */
export function cutUp(text) {
  const pieces = [];
  let rest = '';
  for (const part of text.split(SENTENCE_END)) {
    rest = `${rest} ${part ?? ''}`.replace(/\s+/g, ' ').trim();
    if (rest.length < SHORT) continue; // too short to stand alone, so it joins the next one
    pieces.push(rest);
    rest = '';
    if (pieces.length === MAX) break;
  }
  if (rest) pieces.push(rest);
  return (pieces.length < 3 ? pieces.flatMap(inPhrases) : pieces).map(piece => shorten(piece));
}

export function shorten(text, limit = LONG) {
  const letters = [...text];
  if (letters.length <= limit) return text;
  const start = letters.slice(0, limit).join('');
  const end = start.lastIndexOf(' ');
  return `${end > limit / 2 ? start.slice(0, end) : start}\u2026`;
}

/** One or two sentences make a poor pile, so they are cut into phrases. */
function inPhrases(text) {
  const phrases = [''];
  for (const word of text.split(' ')) {
    if (phrases.at(-1).length >= SHORT) phrases.push('');
    phrases[phrases.length - 1] = `${phrases.at(-1)} ${word}`.trim();
  }
  if (phrases.length > 1 && phrases.at(-1).length < SHORT / 2) phrases.push(`${phrases.splice(-2, 1)} ${phrases.pop()}`);
  return phrases;
}

/** Where cutting number `i` lies, how it is turned, and from which side it comes. `random` gives numbers from 0 to 1. */
export function spotFor(i, random) {
  const [x, y] = SPOTS[i % SPOTS.length];
  const side = x === 0.42 ? (i % 2 ? 1 : -1) : x < 0.5 ? -1 : 1;
  return { x, y, side, turn: side * (2 + random() * 4) * (i % 3 ? -1 : 1), swing: side * (22 + random() * 10) };
}

const site = url => url?.match(/^https?:\/\/(?:www\.)?([^/?#]+)/i)?.[1];

/** A page's title without the name of the site that many put after it. */
export function withoutSite(title) {
  const [, rest] = title.match(/^(.{20,}?\S)\s+[|\u2013\u2014\u00b7-]\s+[^|\u2013\u2014\u00b7]{2,30}$/) || [];
  return rest || title;
}

/** Cuttings of an article: its headline first, then its sentences. `url` is the page it is on, if any. */
export const articlePieces = (text, title, url) =>
  [...(title ? [{ title: shorten(title, 90), from: site(url) }] : []), ...cutUp(text).map(piece => ({ text: piece, from: site(url) }))];

/** While a page is still being opened, only its address is known. The rest of the paper can't be read yet. */
export const linkPieces = url => [{ title: site(url), lines: 2 }, { lines: 5 }, { lines: 4 }, { lines: 6 }];

export const picturePieces = url => PICTURE_PARTS.map(part => ({ picture: url, part }));

/** The parts of a picture to cut out, as shares of the room left when it is shown at twice the size of a cutting. */
const PICTURE_PARTS = [[0.1, 0.1], [1, 0.45], [0.3, 1], [0.9, 0], [0.5, 0.55], [0, 0.6], [1, 1]];
