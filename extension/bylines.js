// Whether a pasted text names its author and date, by the rules of in_text in backend/bylines.py.
// tests/shared/bylines.json tests both. What the backend finds in a page's code is not here yet.
import { firstChars, oneLine, SPACE, strip } from './text.js';

const LETTER = '[\\p{L}\\p{N}_]';
const DIGIT = '\\p{Nd}';
/** Small letters match capitals too. Only for patterns without escapes. */
const anyCase = pattern => pattern.replace(/[a-z]/g, char => `[${char}${char.toUpperCase()}]`);

const MONTH = anyCase('(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?'
  + '|nov(?:ember)?|dec(?:ember)?)');
const DAY = `${DIGIT}{1,2}(?:${anyCase('st|nd|rd|th')})?`;
const YEAR = `${DIGIT}{4}`;
const DATE = `(?<!${LETTER})(?:${DAY}\\.? ${MONTH}\\.?,? ${YEAR}|${MONTH}\\.? ${DAY},? ${YEAR}`
  + `|${YEAR}-${DIGIT}{2}-${DIGIT}{2}|${DIGIT}{1,2}[.\\/]${DIGIT}{1,2}[.\\/]${YEAR})(?!${LETTER})`;
// Two to four words that start with a capital, with small words such as "van der" between them. In Hebrew, any words.
const NAME_WORD = `(?![\\p{Nd}_a-z])${LETTER}(?:${LETTER}|['\\u2019.\\-])*`;
const NAME = `${NAME_WORD}(?: (?:(?:da|de|del|den|der|di|al|el|bin|la|le|van|von) )*${NAME_WORD}){1,3}`;
// A line that holds a byline and nothing else but a date or a role after a clear separator.
const BYLINE = new RegExp(
  `^(?:(?:Written|Reported|Story|Text|Words|Posted|Published) )?(?:[Bb]y|BY|מאת):? (?<name>${NAME})`
  + `(?:(?:,| and| &) ${NAME})*(?<rest>[${SPACE}]*(?:$|[|\\u2022\\u00b7\\u2013\\u2014][^\\n]*|,? (?:on )?${DATE}[^\\n]*))$`, 'u',
);
const HAS_DATE = new RegExp(DATE, 'u');
// "By The Numbers", "By Popular Demand" and "By Monday Evening" look like names.
const NOT_NAMES = new Set((
  'a all an any every his her its law my next no our popular royal some that the their these this your default design demand '
  + 'monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october '
  + 'november december').split(' '));
const TOP = 5000; // characters; further down, a name or date often belongs to a comment or another article

/** Author and date of a pasted text, if it starts with a byline: true, or null when nobody can tell. Never false. */
export function bylineIn(text) {
  const lines = firstChars(text, TOP).split('\n').filter(line => strip(line)).slice(0, 6);
  for (const line of lines) {
    const match = BYLINE.exec(oneLine(line));
    if (match && !NOT_NAMES.has(match.groups.name.split(' ')[0].toLowerCase())) {
      return { bylinePresent: true, datePresent: HAS_DATE.test(match.groups.rest) || null };
    }
  }
  return { bylinePresent: null, datePresent: null };
}
