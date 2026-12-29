// Finds a passage in a text at whole words and numbers, so "war" is not found in "toward". No DOM in here.
// backend/grounding.py has the same rules, and tests/word_boundaries.json tests both. extension/quotes.js uses the ones here.

// Thai, Lao, Tibetan, Burmese, Khmer, Japanese and Chinese are written without spaces, so any place can start a word.
export const UNSPACED = '\\u{e00}-\\u{109f}\\u{1780}-\\u{17ff}\\u{3005}-\\u{3007}\\u{3040}-\\u{30ff}\\u{3400}-\\u{4dbf}\\u{4e00}-\\u{9fff}'
  + '\\u{f900}-\\u{faff}\\u{20000}-\\u{3ffff}';
const DIGIT = '\\p{Nd}';
const LETTER = '[\\p{L}\\p{N}\\p{Mn}\\p{Mc}_]'; // not the box around a number, as in 5️⃣
const WORD = `(?:(?![${UNSPACED}])${LETTER})+`;
const HYPHEN = '[\\-\\u{2010}-\\u{2013}\\u{2212}\\u{5be}]';
const APOSTROPHE = "['\\u{2018}\\u{2019}\\u{2032}\\u{5f3}]";
const LARGE = '百千万萬亿億';
const JOIN = [
  HYPHEN, // non-toxic, 10-20
  `(?<=${DIGIT})(?:[.,\\/:]|${APOSTROPHE})(?=${DIGIT})`, // 3.5 and 15,000
  `(?<=(?<!${DIGIT})${DIGIT}{1,3})\\s(?=${DIGIT}{3}(?!${DIGIT}))`, // 15 000
  `${APOSTROPHE}(?!s(?!${LETTER}))`, // can't, but not the wall's
  '(?<=[א-ת])["\\u{201d}\\u{5f4}](?=[א-ת])',
].join('|');
const TOKEN = new RegExp(
  `${DIGIT}[${DIGIT}.,]{0,15}[${LARGE}]+|[〇零一二三四五六七八九十兩两${LARGE}]{2,}` // Chinese numbers: 5万, 十五万
  + `|(?:(?<!${LETTER})${HYPHEN}(?=${DIGIT}))?${WORD}(?:(?:${JOIN})${WORD})*(?:(?<=${DIGIT})%)?`, 'gu',
);
// Short words that are written onto the next one. A passage may start after them, and is then marked with them.
const ATTACHED = new RegExp(
  `^(?:[משהוכלב]{1,3}(?:${HYPHEN}|["\\u{201d}\\u{5f4}])?|[وف]?[بكلس]?(?:ال|لل)?`
  + `|(?:[cdjlmnst]|qu|lorsqu|puisqu|jusqu|un|all|dall|dell|nell|sull)${APOSTROPHE})$`, 'iu',
);

/**
 * Returns startOf(from, to): where a passage at this place in `text` starts, which is earlier than `from` if a short word
 * is written onto it. Null if the passage starts or ends inside a word or number.
 */
export function placesIn(text) {
  const tokens = [...text.matchAll(TOKEN)].map(m => [m.index, m.index + m[0].length]);
  /** The start of the word or number that a cut at this place would split. */
  const tokenAround = at => {
    let [low, high] = [0, tokens.length];
    while (low < high) { // the last token that starts before `at`
      const middle = (low + high) >> 1;
      if (tokens[middle][0] < at) low = middle + 1;
      else high = middle;
    }
    return low && at < tokens[low - 1][1] ? tokens[low - 1][0] : null;
  };

  return (from, to) => {
    const start = tokenAround(from) ?? from;
    const isWhole = tokenAround(to) === null && (start === from || ATTACHED.test(text.slice(start, from)));
    return isWhole ? start : null;
  };
}

/** Returns find(passage), which gives [start, end] in `text` or null. */
export function finderFor(text) {
  const startOf = placesIn(text);
  return passage => {
    const pattern = passage.trim().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
      .replace(/\s+/g, '\\s+').replace(/['\u2019]/g, "['\\u2019]");
    if (!pattern) return null;
    for (const flags of ['gu', 'giu']) {
      const search = new RegExp(pattern, flags);
      for (let match = search.exec(text); match; match = search.exec(text)) {
        const end = match.index + match[0].length;
        const start = startOf(match.index, end);
        if (start !== null) return [start, end];
        search.lastIndex = match.index + 1;
      }
    }
    return null;
  };
}
