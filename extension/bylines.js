// Whether a text or a page names its author and date, by the rules of backend/bylines.py. tests/shared/ tests both.
// True, false, or null when nobody can tell. False only for a whole page that has no sign of one.
import { firstChars, lengthOf, oneLine, SPACE, strip } from './text.js';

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

/** The match of a line that is a byline, or undefined. */
function bylineOf(line) {
  const match = BYLINE.exec(oneLine(line));
  return match && !NOT_NAMES.has(match.groups.name.split(' ')[0].toLowerCase()) ? match : undefined;
}

/** Author and date of a pasted text, if it starts with a byline: true, or null when nobody can tell. Never false. */
export function bylineIn(text) {
  const lines = firstChars(text, TOP).split('\n').filter(line => strip(line)).slice(0, 6);
  const match = lines.map(bylineOf).find(Boolean);
  return { bylinePresent: match ? true : null, datePresent: (match && HAS_DATE.test(match.groups.rest)) || null };
}

// ── Pages ──

const ACCOUNTS = ['admin', 'administrator', 'author', 'editor', 'guest', 'root', 'staff', 'user', 'webmaster'];
const TWO_LETTERS = new RegExp(`(?:(?![\\p{Nd}_])${LETTER}){2}`, 'u');
const HAS_DIGIT = new RegExp(DIGIT, 'u');
const ONLY_BY = new RegExp(`^[${SPACE}]*(?:[Bb]y|BY|מאת):?[${SPACE}]*$`);
const MAY_BE_BYLINE = new RegExp(`(?<!${LETTER})(?:[Bb]y|BY) [A-Z]|מאת `, 'u');

const AUTHOR_META = ['author', 'article:author', 'parsely-author', 'dc.creator', 'sailthru.author', 'citation_author'];
const DATE_META = [
  'article:published_time', 'date', 'pubdate', 'publish-date', 'parsely-pub-date', 'dc.date', 'datepublished',
  'citation_publication_date', 'sailthru.date',
];

/** Not a link to the publisher's Facebook page or the name of an account, which many sites put there. */
function isAuthor(value) {
  const name = strip(String(value || ''));
  return TWO_LETTERS.test(name) && !name.includes('://') && !ACCOUNTS.includes(name.toLowerCase());
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Every object in a page's structured data, up to a sensible depth. */
function itemsIn(data) {
  const items = [];
  let level = [data];
  for (let depth = 0; depth < 4; depth++) {
    const objects = level.flat().filter(isObject);
    items.push(...objects);
    level = objects.filter(item => '@graph' in item).map(item => item['@graph']);
  }
  return items;
}

/** What a page says about itself for search engines. */
function structured(page) {
  const articles = [...page.querySelectorAll('script[type="application/ld+json"]')].flatMap(script => {
    try {
      return itemsIn(JSON.parse(script.textContent));
    } catch {
      return [];
    }
  }).filter(item => [item['@type']].flat().some(kind => /(?:Article|Posting|Report)$/.test(kind)));
  const people = articles.flatMap(({ author }) => author);
  return [
    people.some(person => isAuthor(isObject(person) ? person.name : person)),
    articles.some(item => Boolean(item.datePublished)),
  ];
}

/** All text in a node, with one space between the pieces. */
function textOf(node) {
  const texts = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const pieces = [];
  while (texts.nextNode()) pieces.push(strip(texts.currentNode.data));
  return pieces.filter(Boolean).join(' ');
}

/** Author and date of a web page, from its metadata or a real byline. page: a Document, which stays as it is. */
export function bylineInPage(original) {
  const page = original.cloneNode(true);
  const find = selector => [...page.querySelectorAll(selector)];
  const get = (tag, ...names) => names.map(name => tag.getAttribute(name)).find(Boolean) ?? '';
  let [author, date] = structured(page);
  for (const tag of find('meta')) {
    const name = get(tag, 'name', 'property', 'itemprop').toLowerCase();
    author ||= AUTHOR_META.includes(name) && isAuthor(get(tag, 'content'));
    date ||= DATE_META.includes(name) && HAS_DIGIT.test(get(tag, 'content'));
  }

  find('script, style, noscript, template, aside, footer, nav').forEach(tag => tag.remove());
  let maybeAuthor = find('[class*=byline], [class*=author], [data-testid*=byline], [rel~=author]').length > 0;
  let maybeDate = find('time').length > 0;
  author ||= find('[itemprop~=author], [rel~=author]').some(tag => isAuthor(get(tag, 'content') || textOf(tag)));
  date ||= find('[itemprop~=datePublished], time[pubdate], article time, main time')
    .some(tag => HAS_DIGIT.test(get(tag, 'datetime', 'content') || tag.textContent));

  const texts = page.createTreeWalker(page, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_COMMENT); // as Beautiful Soup does
  for (let read = 0; read <= TOP && !(author && date) && texts.nextNode();) {
    const line = texts.currentNode.data;
    if (!strip(line)) continue;
    read += lengthOf(line);
    // The name is often a link of its own, after "By".
    const whole = ONLY_BY.test(line) ? textOf(texts.currentNode.parentNode) : line;
    const match = bylineOf(firstChars(whole, 200));
    author ||= Boolean(match);
    date ||= Boolean(match) && HAS_DATE.test(match.groups.rest);
    maybeAuthor ||= MAY_BE_BYLINE.test(line);
    maybeDate ||= HAS_DATE.test(line);
  }
  return { bylinePresent: author || (maybeAuthor ? null : false), datePresent: date || (maybeDate ? null : false) };
}
