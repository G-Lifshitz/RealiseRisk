// Picks the parts of a page that matter for a claim, as backend/pages.py does. tests/shared/excerpts.json tests both.
import { plainText } from './quotes.js';
import LISTS from './sites.json' with { type: 'json' };
import { lengthOf, SPACE, strip } from './text.js';

const PASSAGE_CHARS = 450;
const COMMON = new Set(LISTS.common_words);
const WORD = /[\p{L}\p{N}\p{Mn}\p{Mc}_]+/gu;
const SENTENCE = new RegExp(`.+?(?:[.!?\\u3002]["'\\u201d\\u2019)]*(?:[${SPACE}]+|$)|$)`, 'gsu');
const IS_NUMBER = /^\p{Nd}+$/u;

const wordsIn = text => plainText(text).match(WORD) ?? [];

/** A rough stem, so that "treatments" matches "treated". */
function stem(word) {
  if (IS_NUMBER.test(word) || word.length < 4) return word;
  const single = word.replace(/s$/, '');
  return single.length < 6 ? single : single.slice(0, Math.max(5, single.length - 3));
}
const stemsIn = text => new Set(wordsIn(text).map(stem));

/** The words worth looking for, as stems. */
export const keyTerms = texts => new Set(
  wordsIn(texts.join(' ')).filter(word => !COMMON.has(word) && (word.length > 2 || IS_NUMBER.test(word))).map(stem),
);

const shared = (terms, words) => [...terms].filter(term => words.has(term));

/** How much of the key terms of `subject` a page has, from 0 to 1. */
export function coverage(text, subject) {
  const terms = keyTerms([subject]);
  return terms.size ? shared(terms, stemsIn(text)).length / terms.size : 0;
}

/** Whether a page has at least half of the key terms of one subject, such as a search query. */
export function isAbout(text, subjects) {
  const words = stemsIn(text);
  return subjects.map(subject => keyTerms([subject]))
    .some(terms => terms.size && shared(terms, words).length >= Math.max(2, terms.size / 2));
}

/** The text in pieces of a few sentences, each with the number of its paragraph. */
function passages(text) {
  const pieces = [];
  text.split('\n').forEach((line, paragraph) => {
    const whole = strip(line);
    if (lengthOf(whole) <= 30 || line.includes('||')) return;
    let piece = '';
    for (const [sentence] of whole.matchAll(SENTENCE)) {
      if (piece && lengthOf(piece) + lengthOf(sentence) > PASSAGE_CHARS) {
        pieces.push({ paragraph, piece });
        piece = '';
      }
      piece += sentence;
    }
    pieces.push({ paragraph, piece });
  });
  return pieces;
}

/** The passages that say most about `terms`, in their original order. Gaps are marked with [...]. */
export function excerpt(text, terms, limit) {
  const pieces = passages(text).map(({ paragraph, piece }) => ({ paragraph, piece, found: shared(terms, stemsIn(piece)) }));
  const spread = new Map();
  for (const term of pieces.flatMap(({ found }) => found)) spread.set(term, (spread.get(term) ?? 0) + 1);
  // Words that are rare on this page say more than its general subject.
  const scores = pieces.map(({ found }) => found.reduce((sum, term) => sum + Math.log(1 + pieces.length / spread.get(term)), 0));
  const chosen = [];
  let room = limit;
  for (const i of [...pieces.keys()].sort((a, b) => scores[b] - scores[a])) {
    const length = lengthOf(pieces[i].piece);
    if (!pieces[i].found.length || length > room) continue;
    room -= length;
    chosen.push(i);
  }
  return chosen.sort((a, b) => a - b).map((i, at) => {
    const last = chosen[at - 1];
    const gap = at === 0 ? '' : i - last > 1 ? '\n[...]\n' : pieces[last].paragraph === pieces[i].paragraph ? '' : '\n';
    return gap + pieces[i].piece;
  }).join('');
}
