// What other sources say about a claim, in plain words. No DOM in here.
// A check is { state: 'busy' | 'done' | 'failed', result, message }. `result` is what POST /check returns.

export const AUTO_CHECKS = 3; // each one costs the reader an AI request or two
const NOT_CHECKABLE = ['opinion_or_value', 'call_to_action'];
const HARM = ['unknown', 'low', 'medium', 'high'];

const KIND = {
  fact_check: 'fact-check',
  official: 'official source',
  research: 'research',
  university: 'university page',
  reference: 'reference work',
  other: '',
};
const STANCE = { contradicts: 'Against', supports: 'For', context: 'Context' };
const TONE = { disputed: 'high', mixed: 'medium', backed: 'low' };

export const kindLabel = evidence => KIND[evidence.kind] || '';
export const stanceLabel = evidence => STANCE[evidence.stance];
export const canCheck = claim => !NOT_CHECKABLE.includes(claim.claim_type);

/**
 * The claims worth looking up without being asked: those that could do most harm and that someone can settle.
 * If nobody can settle any of them, other sources may still say something about them.
 */
export function worthChecking(claims) {
  const open = claims.filter(canCheck);
  const settled = open.filter(claim => claim.claim_type !== 'prediction' && claim.checkability !== 'low');
  return (settled.length ? settled : open)
    .sort((a, b) => HARM.indexOf(b.potential_harm) - HARM.indexOf(a.potential_harm))
    .slice(0, AUTO_CHECKS);
}

/** Different sites with this stance. A site that says both things counts for neither side, as in the backend. */
function sites(evidence, stance, opposite) {
  const of = wanted => new Set(evidence.filter(e => e.stance === wanted).map(e => e.site));
  const both = of(opposite);
  return [...of(stance)].filter(site => !both.has(site)).length;
}

/** Such as "Disputed by 3 sources". */
export function findingLabel({ finding, evidence }) {
  const by = count => `by ${count} ${count === 1 ? 'source' : 'sources'}`;
  switch (finding) {
    case 'disputed': return `Disputed ${by(sites(evidence, 'contradicts', 'supports'))}`;
    case 'backed': return `Backed ${by(sites(evidence, 'supports', 'contradicts'))}`;
    case 'mixed': return 'Sources disagree';
    case 'unsettled': return 'Sources don\u2019t settle it';
    default: return 'No source found';
  }
}

/** The same as two columns, for a list with amounts: ['Disputed', '3 sources']. */
export function findingAmount({ finding, evidence }) {
  const words = { disputed: 'Disputed', backed: 'Backed', mixed: 'Sources disagree', unsettled: 'Not settled' };
  const count = {
    disputed: () => sites(evidence, 'contradicts', 'supports'),
    backed: () => sites(evidence, 'supports', 'contradicts'),
  }[finding]?.() ?? new Set(evidence.map(e => e.site)).size;
  return words[finding] ? [words[finding], `${count} ${count === 1 ? 'source' : 'sources'}`] : ['No source found', '0 sources'];
}

/** Short text for a check in any state, and the color it goes with. */
export function checkStatus(check) {
  if (!check) return null;
  if (check.state === 'busy') return { text: 'Looking it up', tone: 'soft' };
  if (check.state === 'failed') return { text: 'Look-up failed', tone: 'soft' };
  return { text: findingLabel(check.result), tone: TONE[check.result.finding] || 'soft' };
}

/** Against first, then for, then context: what a reader of a doubtful claim needs most. */
export function sortedEvidence({ evidence }) {
  const order = Object.keys(STANCE);
  return [...evidence].sort((a, b) => order.indexOf(a.stance) - order.indexOf(b.stance));
}

/** "2 claims looked up: 1 disputed, 1 backed". Empty until every look-up has ended. */
export function checksSummary(checks) {
  if (!checks.length || checks.some(check => check.state === 'busy')) return '';
  const done = checks.filter(check => check.state === 'done').map(check => check.result.finding);
  if (!done.length) return '';
  const words = { disputed: 'disputed', mixed: 'with sources that disagree', backed: 'backed', unsettled: 'not settled', nothing_found: 'without a source' };
  const parts = Object.entries(words)
    .map(([finding, word]) => [done.filter(f => f === finding).length, word])
    .filter(([count]) => count)
    .map(([count, word]) => (done.length === 1 ? word : `${count} ${word}`));
  return `${done.length} ${done.length === 1 ? 'claim' : 'claims'} looked up: ${parts.join(', ')}`;
}

/** The rating after the look-ups. Solid evidence against a claim can raise it. Nothing here can lower it. */
export function ratingAfter(risk, checks) {
  const levels = checks.map(check => check.result?.minimum_risk).filter(Boolean);
  const highest = levels.sort((a, b) => HARM.indexOf(b) - HARM.indexOf(a))[0];
  if (!highest || HARM.indexOf(highest) <= HARM.indexOf(risk.level)) return risk;
  return { ...risk, level: highest, raised: true };
}

/** Where we looked and when, such as "Read 8 pages from Wikipedia on 25 Dec 2026." */
export function checkedLine({ pages_read: pages, searched, checked_on: day }) {
  if (!searched.length) return '';
  const places = searched.map((place, i) => (i ? place.replace(/^(The|Medical|Sources)/, word => word.toLowerCase()) : place));
  const from = places.length > 1 ? `${places.slice(0, -1).join(', ')} and ${places.at(-1)}` : places[0];
  return `Searched ${from.replace(/^(The|Medical|Sources)/, word => word.toLowerCase())}. `
    + `Read ${pages} ${pages === 1 ? 'page' : 'pages'} on ${shortDate(day)}.`;
}

/** 25 Dec 2026, whatever the time zone. */
export function shortDate(day) {
  const [year, month, date] = day.split('-').map(Number);
  const name = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[month - 1];
  return name ? `${date} ${name} ${year}` : day;
}

/** The page, opened at the quote in browsers that support text fragments. */
export function quoteLink({ url, quote }) {
  if (!/^https?:\/\//i.test(url)) return '';
  const words = quote.trim().split(/\s+/);
  const encode = part => encodeURIComponent(part.join(' ')).replace(/-/g, '%2D');
  const text = words.length > 10 ? `${encode(words.slice(0, 5))},${encode(words.slice(-5))}` : encode(words);
  return `${url}${url.includes('#') ? '' : '#'}:~:text=${text}`;
}

/** What looking claims up costs and who gets to see the search words. isDirect: without the backend. */
export function lookUpNote({ name, capabilities }, { isDirect = false } = {}) {
  if (!isDirect && capabilities.web_search) {
    return `Up to ${AUTO_CHECKS} claims per text. Each one uses two more AI requests, and ${name} may charge for web searches. `
      + 'Search words also go to Wikipedia and, for health and science, to Europe PMC.';
  }
  const cost = `Up to ${AUTO_CHECKS} claims per text, one more AI request each.`;
  return isDirect
    ? `${cost} Search words go to Wikipedia and, for health and science, to Europe PMC. Only the backend can search the whole web.`
    : `${cost} ${name} has no web search we can use, so only Wikipedia, its sources and, for health and science, Europe PMC are searched.`;
}
