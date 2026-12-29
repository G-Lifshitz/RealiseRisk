// Whether a sentence still says what a quote from it says, as backend/cutoffs.py decides, which explains the rules.
// tests/shared/cutoffs.json tests both. cutoff_words.json is a copy of the backend's words.
import LISTS from './cutoff_words.json' with { type: 'json' };
import { plainText } from './quotes.js';
import { firstChars, stripChars, stripEnd } from './text.js';

// How many of the words on a page are in the list for its language.
const MIN_SHARE = { ru: 0.1, he: 0.06, ar: 0.08 };
const MIN_SHARE_OTHERS = 0.17;
const ALWAYS_COMMA = ['de', 'ru']; // a comma before "that" says nothing here

const LETTER = '[\\p{L}\\p{N}_]';
// Letters that are written onto the start of a word, such as "and" and "the".
const PREFIX = { he: '[משהוכלב]{0,3}', ar: '[وفبلك]{0,2}(?:ال|لل)?' };
// "and" and "or", after which a sentence goes on with something else.
const AND = new RegExp(`^ *(?:(?:and|or|y|e|o|u|et|ou|und|oder|ed|и|или)(?!${LETTER})|[ו\\u0648]${LETTER}|和|并|並|且|而且|以及|或)`, 'u');
const EDGE = ' "\'([-*\u2022';
const NEAR = 8; // words. Further on in a sentence, words are about something else.

const HAS_WORDS = new RegExp(LETTER, 'u');
const splitWords = text => text.split(' ').filter(Boolean);
const lastPart = (text, separators) => text.split(separators).at(-1);

/** The words of one language, to look for in plain text. The names of the lists are explained in backend/cutoff_words.py. */
function wordsIn(language) {
  const compile = list => {
    const each = list.split(',').map(plainText).filter(Boolean).sort((a, b) => b.length - a.length);
    if (!each.length) return /(?!)/gu;
    const either = each.map(word => word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replaceAll('\\*', `${LETTER}*`)).join('|');
    return new RegExp(language === 'zh' ? either : `(?<!${LETTER})(?:${PREFIX[language] ?? ''})(?:${either})(?!${LETTER})`, 'gu');
  };
  const { common: _, ...lists } = LISTS.words[language];
  const patterns = Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, compile(list)]));

  /** Where these words are, as [start, end]. */
  const find = (name, text) => Array.from(text.matchAll(patterns[name]), ({ index, 0: word }) => [index, index + word.length]);
  const has = (name, text) => text.search(patterns[name]) >= 0;
  return {
    language,
    find,
    has,
    without: (name, text) => text.replace(patterns[name], ' '),
    afterLast: (name, text) => text.slice(find(name, text).at(-1)?.[1] ?? 0),
    /** What comes before one of these words, or null if the text doesn't end with it. */
    beforeFinal(name, text) {
      const [start, end] = find(name, text).at(-1) ?? [];
      return end === text.length ? text.slice(0, start) : null;
    },
    turns: text => ['no', 'denies', 'reports'].some(name => has(name, text)),
  };
}

const known = new Map();
function wordsOfLanguage(language) {
  if (!known.has(language)) known.set(language, wordsIn(language));
  return known.get(language);
}

let common;
const commonWords = () => {
  common ??= [...Object.entries(LISTS.words).map(([language, lists]) => [language, lists.common]), ...LISTS.others.map(list => [null, list])]
    .filter(([, list]) => list).map(([language, list]) => [language, new Set(list.split(',').map(plainText))]);
  return common;
};

/** The language, if it is one whose sentences we can judge, or null. */
export function languageOf(original) {
  const text = plainText(original);
  const count = pattern => text.match(pattern)?.length ?? 0;
  const chinese = count(/[\u3400-\u4dbf\u4e00-\u9fff]/g);
  if (chinese * 3 > count(/\p{L}/gu)) return count(/[\u3040-\u30ff\uac00-\ud7a3]/g) * 10 > chinese ? null : 'zh';
  const words = text.match(/(?:(?!\p{Nd})[\p{L}\p{N}\p{Mn}\p{Mc}])+/gu) ?? [];
  let [share, best] = [0, null];
  for (const [language, list] of commonWords()) {
    const found = words.filter(word => list.has(word)).length / words.length;
    if (found > share) [share, best] = [found, language];
  }
  return best && share >= (MIN_SHARE[best] ?? MIN_SHARE_OTHERS) ? best : null;
}

/** Whether the sentence stands behind the quote. `before` and `after` are what was cut off. */
export function stands(before, quote, after, language) {
  const [start, middle, end] = [before, quote, after].map(text => (text ? `${plainText(text)} ` : ''));
  if (/[?\u061f]$/.test(stripEnd(middle + end, ' "\')]'))) return false;
  if (!HAS_WORDS.test(start + end)) return true;
  if (!language) return false;
  const words = wordsOfLanguage(language);
  return standsAfter(start, middle, words) && standsBefore(end, words);
}

/** Whether the start of a sentence stands behind the quote that follows it. */
function standsAfter(start, quote, words) {
  const isDash = stripEnd(start, ' "\'([').endsWith(' -');
  const all = stripEnd(start, EDGE);
  const isSure = words.has('sure', all);
  const before = stripEnd(words.without('sure', all), ' ');
  if (!HAS_WORDS.test(before)) return true;
  if (before.includes('...', 3)) return !words.turns(before); // an item in a list, after the line above the list
  if (before.endsWith(':')) return labelStands(stripEnd(before, ' :'), words);

  const alwaysComma = ALWAYS_COMMA.includes(words.language);
  let lead = words.beforeFinal('that', before);
  if (lead === null && opensWithThat(quote, words) && (alwaysComma || !before.endsWith(','))) lead = before;
  if (lead !== null) {
    lead = stripEnd(lead, ' ');
    // In "It is not true, experts say, that ..." all of it counts. Otherwise the clause that says who said it does.
    if (alwaysComma || !lead.endsWith(',')) {
      lead = words.afterLast('but', stripEnd(lead, ', '));
      const clause = lastPart(lead, ',');
      if (!alwaysComma && words.has('vouches', clause)) lead = clause;
    }
    return (isSure || words.has('vouches', lead)) && !words.turns(lead);
  }

  if (words.language !== 'zh' && (isDash || /[,;)]$/.test(before))) {
    // A phrase of its own, such as "According to a viral post,".
    const phrase = lastPart(stripEnd(before, ' ,;)'), /[;,]/);
    return !words.has('reports', phrase) || words.has('unlike', phrase) || words.has('but', phrase);
  }

  let clause = words.afterLast('but', lastPart(stripEnd(before, ', '), ';'));
  if (words.beforeFinal('if', before) !== null) return false;
  if (words.has('unlike', clause) && alwaysComma && !words.has('no', clause)) return true; // "Entgegen der Legende [heilt es ...]"
  // In "no evidence that it helps, heals or [cures]" the start still counts. Otherwise only the last part does.
  if (words.has('unlike', clause) || !words.has('that', clause)) clause = lastPart(clause, ',');
  return !words.turns(clause);
}

/** "Myth: ..." and "The ad says: ..." are about the quote. "The claim is false: ..." introduces a correction. */
function labelStands(label, words) {
  if (splitWords(label).length <= 2) return !words.turns(label);
  return !words.has('reports', label) || words.beforeFinal('denies', label) !== null;
}

function opensWithThat(quote, words) {
  // In Hebrew it is written onto the next word, mostly onto "the".
  if (words.language === 'he') return new RegExp(`^\u05e9\u05d4${LETTER}`, 'u').test(quote);
  return words.find('that', quote)[0]?.[0] === 0;
}

/** Whether the end of a sentence stands behind the quote in front of it. */
function standsBefore(end, words) {
  const after = words.without('sure', end);
  if (words.has('unlike', after)) return true;
  if (words.find('no', after).some(([, no]) => words.has('proof', firstChars(after.slice(no), 40)))) return false;
  const isChinese = words.language === 'zh';
  const near = isChinese ? firstChars(after, NEAR * 2) : splitWords(after).slice(0, NEAR).join(' ');
  if (words.has('denies', near)) return false;
  if (/^[ "')\]]*[,(-]/.test(after)) return !words.has('reports', near);
  if (AND.test(after)) return true;
  // The quote may be the start of a sentence that ends in "is not so".
  const [first] = near.split(/[,;:.(]/);
  return !words.has('no', isChinese ? first : splitWords(first).slice(0, 3).join(' '));
}
