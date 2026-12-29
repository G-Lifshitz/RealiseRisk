// Checks that a quote really occurs in the source, and returns the source's own spelling of it, as backend/grounding.py does.
// tests/shared/quotes.json and tests/word_boundaries.json test both.
import { lengthOf, SPACE } from './text.js';
import { placesIn } from './ui/words.js';

const SAME = new Map([
  ...Array.from('\u2018\u2019\u201a\u201b\u2032\u00b4`\u05f3', char => [char, "'"]),
  ...Array.from('\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb\u05f4', char => [char, '"']),
  ...Array.from('\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u05be', char => [char, '-']),
]);
// These separate words, although a quote may write them as a hyphen or a comma.
const SEPARATORS = '\u2014\u2015\uff0c\uff1a';
const MIN_CHARS = 4; // shorter matches prove nothing
const IS_SPACE = new RegExp(`[${SPACE}]`);
const IS_LEFT_OUT = /[\p{Mn}\p{Cf}]/u; // combining marks, zero-width characters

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
  return { plain, words, origin };
}

const without = (text, chars) => {
  let [start, end] = [0, text.length];
  while (start < end && chars.includes(text[start])) start += 1;
  while (end > start && chars.includes(text[end - 1])) end -= 1;
  return text.slice(start, end);
};

/** Returns find(quote), which gives the part of the source that matches, or null. */
export function quoteFinder(source) {
  const { plain, words, origin } = normalize(source);
  const startOf = placesIn(words);
  const charAt = at => String.fromCodePoint(source.codePointAt(at));

  const search = wanted => {
    if (lengthOf(wanted) < MIN_CHARS) return null;
    for (let at = plain.indexOf(wanted); at >= 0; at = plain.indexOf(wanted, at + 1)) {
      const start = startOf(at, at + wanted.length);
      if (start === null) continue;
      const last = origin[at + wanted.length - 1];
      let end = last + charAt(last).length;
      while (end < source.length && isCombining(charAt(end))) end += charAt(end).length;
      return source.slice(origin[start], end);
    }
    return null;
  };

  /** For a quote that joins passages with "...", the longest of them. */
  const longestPart = wanted => {
    const parts = wanted.split(/\.{3,}/).map(part => without(part, ' "\'[]()')).filter(Boolean)
      .sort((a, b) => lengthOf(b) - lengthOf(a));
    const found = parts.map(search);
    // If one part is not in the source, the rest does not say what the quote says.
    return found.length && !found.includes(null) ? found[0] : null;
  };

  return quote => {
    const wanted = without(normalize(quote).plain, ' ');
    return search(wanted) ?? search(without(wanted, ' "\'')) // models may wrap a quote in quote marks
      ?? longestPart(wanted);
  };
}
