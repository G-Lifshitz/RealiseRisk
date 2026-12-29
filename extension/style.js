// Hints that a text may be AI-generated, by the rules of backend/ai_detect.py. tests/shared/style.json tests both.
//
// Style is weak evidence. Formal, fluent, translated or second-language writing must not trigger anything here,
// so there is no rule for missing contractions, "firstly", connecting words or any single phrase.
import { quoted, wordsOf } from './text.js';

// JavaScript's \b only knows the letters of English.
const IN_WORD = '[\\p{L}\\p{N}_]';
const whole = phrases => `(?<!${IN_WORD})(?:${phrases.join('|')})(?!${IN_WORD})`;

// Text that chatbots leave behind when output is pasted without reading it.
const LEFTOVERS = new RegExp(`${whole([
  'as an ai (?:language )?model', 'as a large language model', 'as of my last (?:knowledge )?update',
])}|\\[(?:insert|your) [^\\]\\n]{2,40}\\]`, 'giu');

// Each of these is ordinary on its own. Only a cluster is reported.
const STOCK_PHRASES = new RegExp(whole([
  'delv(?:e|es|ed|ing)', 'pivotal', 'seamless(?:ly)?', 'in the realm of', 'game[^\\n]changer', 'embark on',
  "in today's (?:digital|fast-paced|complex|interconnected)", 'it is (?:worth noting|important to note) that',
  'invaluable insights?', 'tailored (?:to|for) your', 'a testament to', 'rich tapestry',
]), 'giu');
const MIN_STOCK_PHRASES = 3;

const distinct = (pattern, text) => [...new Set(Array.from(text.matchAll(pattern), ([match]) => match.toLowerCase()))];
const listed = (phrases, most) => phrases.slice(0, most).map(quoted).join(', ');

/** One sentence for each hint, for the reader. Usually none. */
export function styleSignals(original) {
  const text = original.replaceAll('\u2019', "'");
  const signals = [];

  const leftovers = distinct(LEFTOVERS, text);
  if (leftovers.length) {
    signals.push(`Contains text that chatbots leave behind, unless it is quoted: ${listed(leftovers, 3)}`);
  }
  const phrases = distinct(STOCK_PHRASES, text);
  if (phrases.length >= MIN_STOCK_PHRASES) {
    signals.push(`Cluster of stock phrases often seen in AI text (weak evidence): ${listed(phrases, 6)}`);
  }
  // Many careful writers like em dashes, so they only add weight to another hint.
  const dashes = text.split('\u2014').length - 1;
  const words = Math.max(wordsOf(text).length, 1);
  if (signals.length && dashes >= 3 && dashes / words > 0.012) {
    signals.push(`Frequent em dashes as well: ${dashes} in ${words} words (weak evidence)`);
  }
  return signals;
}
