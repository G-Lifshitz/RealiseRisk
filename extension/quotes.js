// Checks that a quote really occurs in the source, and returns the source's own spelling of it, as backend/grounding.py does.
// tests/shared/quotes.json and tests/word_boundaries.json test both.
import { firstChars, lastChars, lengthOf, SPACE, strip, stripChars } from './text.js';
import { placesIn, UNSPACED } from './ui/words.js';

const SAME = new Map([
  ...Array.from('\u2018\u2019\u201a\u201b\u2032\u00b4`\u05f3', char => [char, "'"]),
  ...Array.from('\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb\u05f4', char => [char, '"']),
  ...Array.from('\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u05be', char => [char, '-']),
]);
// These separate words, although a quote may write them as a hyphen or a comma.
const SEPARATORS = '\u2014\u2015\uff0c\uff1a';
const MIN_CHARS = 4; // shorter matches prove nothing
const IS_UNSPACED = new RegExp(`[${UNSPACED}]`, 'u');
const IS_SPACE = new RegExp(`[${SPACE}]`);
// In Thai, Hindi and other scripts with roots in India, marks are vowels and the like, and in Japanese they tell "ga" from
// "ka", so without them different words look the same. Marks of other scripts are accents, which people often leave out.
const SIGNS = '[\\u07a6-\\u07b0\\u0900-\\u0950\\u0955-\\u180a\\u1810-\\u1aaf\\u1b00-\\u1ccf\\u3099\\u309a\\ua800-\\uabff\\u{11000}-\\u{11fff}]';
const SIGNS_TOGETHER = new RegExp(`${SIGNS}{2,}`, 'gu');
const IS_LEFT_OUT = new RegExp(`(?!${SIGNS})[\\p{Mn}\\p{Cf}]`, 'u'); // accents, zero-width characters
const SPLITS_LETTER = /[\p{Mn}\p{Mc}]/uy;

const MAX_CONTEXT = 400; // characters on each side of a quote
const SENTENCE_END = new RegExp(
  `[.!?\\u2026\\u061f\\u0964]["'\\u201d\\u2019)\\]]*(?:[${SPACE}]+|$)`
  + `|[\\u3002\\uff01\\uff1f]["'\\u201d\\u2019\\u300d\\u300f)\\]]*[${SPACE}]*|\\n[${SPACE}]*`, 'gu',
);
const ABBREVIATION = new RegExp(
  '(?<![\\p{L}\\p{N}_])(?:[\\p{L}\\p{N}_]|dr|mr|mrs|ms|prof|st|vs|gen|sen|rep|gov|lt|col|sgt|jr|sr|al|approx|dept'
  + `|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.[${SPACE}]+$`, 'iu',
);
const LIST_ITEM = new RegExp(`^[${SPACE}]*(?:[-*\\u2022]|\\p{Nd}+[.)])[${SPACE}]`, 'u');
const oneSpace = text => text.replace(new RegExp(`[${SPACE}]+`, 'g'), ' ');

/** Without upper and lower case, as Python's casefold(). By way of upper case, which also makes ß into ss. */
const fold = char => (char === '\u0131' ? char : char.toLowerCase().toUpperCase().toLowerCase());

/** Whether a mark sits on the character before it. Unicode puts only those in a fixed order, so one of these swaps places. */
const isCombining = char => /\p{M}/u.test(char)
  && ((char + '\u0334').normalize('NFD').startsWith('\u0334') || ('\u0345' + char).normalize('NFD').endsWith('\u0345'));

/**
 * Fold case, accents, quote marks, dashes and spacing. `origin` says where in `text` each character came from, and
 * `words` is the same with "|" for what separates words.
 */
function normalize(text) {
  let plain = '';
  let words = '';
  const origin = [];
  let at = 0;
  for (const original of text) {
    for (const part of (SAME.get(original) ?? original).normalize('NFKD')) {
      for (let char of fold(part)) {
        if (IS_SPACE.test(char)) {
          if (!plain || plain.endsWith(' ')) continue;
          char = ' ';
        } else if (IS_LEFT_OUT.test(char)) continue;
        plain += char;
        words += SEPARATORS.includes(original) ? '|' : char;
        for (let i = 0; i < char.length; i++) origin.push(at);
      }
    }
    at += original.length;
  }
  // Two signs on one letter can be typed in either order.
  const inOrder = chars => chars.replace(SIGNS_TOGETHER, signs => signs.normalize('NFD'));
  return { plain: inOrder(plain), words: inOrder(words), origin };
}

/** The text without differences in case, accents, spacing and quote marks. */
export const plainText = text => stripChars(normalize(text).plain, ' ');

/** Whether some of the text is in a language that is written without spaces, such as Chinese. */
export const isUnspaced = text => IS_UNSPACED.test(text);

/**
 * For the quotes in one text. Places are [start, end], or null when the text does not have the quote.
 * find(quote): the part of the source that matches. If the quote joins passages with "...", the longest of them.
 * locate(quote): where the source has all of the quote, starting and ending at whole words and numbers.
 * around(start, end): the rest of the sentence, as { before, after }, so readers can see what a quote leaves out.
 */
export function quoteFinder(source) {
  const { plain, words, origin } = normalize(source);
  const startOf = placesIn(words);
  const charAt = at => String.fromCodePoint(source.codePointAt(at));

  /** Whether a cut at this place would part a letter from its signs. */
  const splitsLetter = at => {
    SPLITS_LETTER.lastIndex = at;
    return SPLITS_LETTER.test(plain);
  };

  const search = wanted => {
    if (lengthOf(wanted) < MIN_CHARS) return null;
    for (let at = plain.indexOf(wanted); at >= 0; at = plain.indexOf(wanted, at + 1)) {
      const start = startOf(at, at + wanted.length);
      if (start === null || splitsLetter(at) || splitsLetter(at + wanted.length)) continue;
      const last = origin[at + wanted.length - 1];
      let end = last + charAt(last).length;
      while (end < source.length && isCombining(charAt(end))) end += charAt(end).length;
      return [origin[start], end];
    }
    return null;
  };

  const locate = quote => {
    const wanted = plainText(quote);
    return search(wanted) ?? search(stripChars(wanted, ' "\'')); // models may wrap a quote in quote marks
  };

  const longestPart = quote => {
    const parts = plainText(quote).split(/\.{3,}/).map(part => stripChars(part, ' "\'[]()')).filter(Boolean)
      .sort((a, b) => lengthOf(b) - lengthOf(a));
    const found = parts.map(search);
    // If one part is not in the source, the rest does not say what the quote says.
    return found.length && !found.includes(null) ? found[0] : null;
  };

  const endsSentence = ({ index, 0: mark }) => {
    const end = index + mark.length;
    return !(end < source.length && /\p{Lowercase}/u.test(charAt(end))) && !ABBREVIATION.test(source.slice(Math.max(0, index - 12), end));
  };

  /** For an item in a list, the line above the list, such as "There is no evidence that it:". */
  const listLead = start => {
    if (!LIST_ITEM.test(source.slice(start))) return '';
    const above = source.slice(0, start).split('\n').findLast(line => strip(line) && !LIST_ITEM.test(line));
    return above && strip(above).endsWith(':') ? `${lastChars(strip(above), MAX_CONTEXT)} \u2026 ` : '';
  };

  return {
    find(quote) {
      const at = locate(quote) ?? longestPart(quote);
      return at && source.slice(...at);
    },
    locate,
    around(start, end) {
      let [first, last] = [0, source.length];
      for (const mark of source.matchAll(SENTENCE_END)) {
        if (!endsSentence(mark)) continue;
        const markEnd = mark.index + mark[0].length;
        if (markEnd <= start) first = markEnd;
        else if (markEnd >= end) {
          last = markEnd;
          break;
        }
      }
      const [before, after] = [source.slice(first, start), source.slice(end, last)];
      const [shownBefore, shownAfter] = [lastChars(before, MAX_CONTEXT), firstChars(after, MAX_CONTEXT)];
      return {
        before: oneSpace(listLead(first) + (shownBefore === before ? '' : '\u2026') + shownBefore).replace(/^ /, ''),
        after: oneSpace(shownAfter + (shownAfter === after ? '' : '\u2026')).replace(/ $/, ''),
      };
    },
  };
}
