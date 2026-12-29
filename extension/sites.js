// What an address says about a source: whose site it is and how much it weighs. backend/crosscheck.py has the same rules,
// tests/shared/sites.json tests both, and sites.json is a copy of the backend's lists.
import LISTS from './sites.json' with { type: 'json' };

// The backend has the whole list of endings under which people register names. These are the common ones.
const SHARED_ENDING = /^(?:ac|co|com|edu|gob|gouv|gov|go|govt|mil|ne|net|nom|or|org|sch)\.[a-z]{2}$/;
// One person's page or post, such as /@name/123. Every Mastodon server uses these, and each has an address of its own.
const PERSONAL = /^\/(?:web\/)?@[^/]+(?:\/|$)|^\/users\/[^/]+\/statuses\//;

const hostOf = url => (URL.canParse(url) ? new URL(url).hostname.replace(/\.$/, '') : '');
const isOn = (host, sites) => sites.some(site => host === site || host.endsWith(`.${site}`));

/** bbc.co.uk for https://www.bbc.co.uk/news. Pages with the same site count as one source. */
export function siteOf(url) {
  const host = hostOf(url);
  const labels = host.split('.');
  if (host.startsWith('[') || /^\d+$/.test(labels.at(-1))) return host; // a number, not a name
  return labels.slice(SHARED_ENDING.test(labels.slice(-2).join('.')) ? -3 : -2).join('.').replace(/^www\./, '');
}

export const isWikipedia = url => siteOf(url) === 'wikipedia.org';

/** Whether anyone could have published this page. */
export function isPost(url) {
  if (isOn(hostOf(url), LISTS.posts)) return true;
  const { pathname } = new URL(url);
  try {
    return PERSONAL.test(decodeURIComponent(pathname));
  } catch {
    return PERSONAL.test(pathname);
  }
}

export function kindOf(url) {
  const host = hostOf(url);
  // Two-part public endings, such as .gov.uk and .ac.jp, are matched on their first part.
  const [first, second, ...more] = siteOf(url).split('.').slice(1);
  const starts = names => second !== undefined && !more.length && names.includes(first);
  const { kinds } = LISTS;
  if (isOn(host, kinds.fact_check)) return 'fact_check';
  if (isOn(host, kinds.research)) return 'research';
  if ((first === 'edu' && second === undefined) || starts(['ac', 'edu'])) return 'university';
  if (isOn(host, kinds.official) || starts(['gov', 'gob', 'go', 'govt'])) return 'official';
  return isOn(host, kinds.reference) ? 'reference' : 'other';
}
