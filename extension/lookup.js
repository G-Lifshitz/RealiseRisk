// Compares one claim with what other sources say, without the backend. The same steps, rules and result as
// backend/crosscheck.py, which explains them. tests/shared/ keeps it that way. Nothing in the interface uses this file yet.
//
// AI calls per claim, which people pay for: 1 to read the sources, 2 when the first answer is unusable, 0 when no page was found.
import { readAnswer } from './answers.js';
import { withUsage } from './calls.js';
import { languageOf, stands } from './cutoffs.js';
import { dateToday, readingMessage, retryMessage } from './messages.js';
import { coverage, excerpt, isAbout, keyTerms } from './pages.js';
import { ProviderError } from './providers.js';
import { isUnspaced, plainText, quoteFinder } from './quotes.js';
import { isPost, isWikipedia, kindOf, siteOf } from './sites.js';
import { OPEN_SOURCES, takeTurns, untilAborted } from './sources.js';
import { firstChars, lastChars, lengthOf, strip, stripChars, stripEnd } from './text.js';

const MAX_QUERIES = 2;
const MAX_QUERY_CHARS = 200;
const MIN_CLAIM_CHARS = 5;
const MAX_CLAIM_CHARS = 1000;
const MAX_OPENED = 12;
const MAX_SOURCES = 8;
const MAX_PER_SITE = 2;
const MAX_ARTICLES = 3; // from Wikipedia, whose articles each cover something else
const SOURCE_CHARS = 14_000; // for all sources together
const MAX_EXCERPT_CHARS = 3500;
const MIN_QUOTE_CHARS = 20;
const MAX_QUOTE_CHARS = 500;
const NEARBY_CHARS = 1500; // on each side of a quote, to see what language it is in
const MIN_COPIED_CHARS = 20; // a claim with fewer, such as "opened in 1962", is easily worded the same by chance
const MIN_COPIED_CHARS_UNSPACED = 8; // in Chinese and the like, where a character says more
const STEP_MS = 30_000; // for all searches together, and then for all pages together

// These can raise a rating alone. A university can't: students, staff and press offices all publish on its site.
const STRONG = ['fact_check', 'official', 'research'];

const NOTHING = {
  nothing_found: 'No page we could open says anything about this claim. That does not make it true or false.',
  unsettled: "The sources touch on this subject but don't settle the claim.",
};
const CUT_OFF = 'Not counted: the rest of its sentence may deny this, leave it open or only report it.';
const ONLY_COPIES = 'The pages that say this repeat it word for word, so they may be where it was copied from. That does not confirm it.';

// ── Finding pages ──

/** Leave out the site the claim came from, places where anyone can post, and repeats. Takes anything with a `url`. */
function pickHits(hits, sourceUrl) {
  const ownSite = sourceUrl ? siteOf(sourceUrl) : '';
  const seen = new Set();
  const perSite = new Map();
  return hits.filter(({ url }) => {
    const site = siteOf(url);
    const address = stripEnd(url.split('#')[0], '/');
    const count = perSite.get(site) ?? 0;
    if (!site || site === ownSite || seen.has(address) || isPost(url)) return false;
    if (count >= (isWikipedia(url) ? MAX_ARTICLES : MAX_PER_SITE)) return false;
    seen.add(address);
    perSite.set(site, count + 1);
    return true;
  }).slice(0, MAX_OPENED);
}

/** Runs `work` on each of `items` at once, and gives back what came of them in time. What failed is null. */
async function allInTime(items, signal, work) {
  signal.throwIfAborted();
  const inTime = AbortSignal.any([signal, AbortSignal.timeout(STEP_MS)]);
  const results = await Promise.allSettled(items.map(item => untilAborted((async () => work(item, inTime))(), inTime)));
  signal.throwIfAborted();
  return results.map(({ value }) => value ?? null);
}

async function findHits(claim, sources, signal) {
  const wanted = (claim.search_queries ?? []).map(strip).filter(Boolean).slice(0, MAX_QUERIES);
  const queries = (wanted.length ? wanted : [claim.claim_text]).map(query => firstChars(query, MAX_QUERY_CHARS));
  const suitable = sources.filter(source => source.suits(claim));
  const results = await allInTime(suitable, signal, (source, inTime) => source.search(queries, inTime));
  const worked = suitable.filter((_, i) => results[i]);
  return {
    hits: takeTurns(results.filter(Boolean)),
    searched: worked.map(({ name }) => name),
    limits: suitable.filter(source => !worked.includes(source)).map(({ name }) => `This search failed: ${name}.`),
    isWide: worked.some(source => source.isWide),
  };
}

/** Pages that cover most of the claim first, and every site once before any site twice. */
function bestFirst(pages, claim) {
  const ranked = pages.map(page => ({ page, site: siteOf(page.url), covers: coverage(page.text, claim.claim_text) }))
    .sort((a, b) => b.covers - a.covers);
  const isFirst = ({ site }, i) => ranked.findIndex(other => other.site === site) === i;
  return [...ranked.filter(isFirst), ...ranked.filter((page, i) => !isFirst(page, i))].map(({ page }) => page);
}

// ── Reading them ──

async function readSources(call, claim, pages, terms) {
  const room = Math.min(MAX_EXCERPT_CHARS, Math.floor(SOURCE_CHARS / pages.size));
  const sources = Object.fromEntries(Array.from(pages, ([name, { title, url, date, text }]) => [
    name, `Title: ${title}\nSite: ${siteOf(url)}\nDate: ${date || 'unknown'}\n\n${excerpt(text, terms, room)}`,
  ]));
  const message = readingMessage(claim.claim_text, sources);
  let text = message;
  let inWords = false;
  for (let tries = 0; tries < 2; tries++) {
    const { answer } = await call('sources', text, { inWords });
    const { value, problem } = readAnswer('sources', answer);
    if (value) return value;
    text = retryMessage(message, problem);
    inWords = !answer; // a model that ignored the format may keep to it when it is described
  }
  throw new ProviderError('empty', 'The AI model could not compare the sources. Try again or pick another model.');
}

/** Whether a page has the claim word for word, whatever punctuation it ends with. */
function repeats(finder, claimQuote) {
  const wording = stripChars(plainText(claimQuote), ' .,;:!?\u3002\uff01\uff1f"\'');
  const shortest = isUnspaced(wording) ? MIN_COPIED_CHARS_UNSPACED : MIN_COPIED_CHARS;
  return lengthOf(wording) >= shortest && finder.locate(wording) !== null;
}

/**
 * Keep only quotes that are on their page from the first word to the last, in the page's own spelling, with the rest of the
 * sentence around them. If the sentence doesn't stand behind a quote, it is only context.
 * A page that repeats the claim word for word can't support it, but it can still dispute it. The same words on two sites are
 * one source that was copied, so only the first counts.
 *
 * pages: a Map of the names in the message to pages. Returns the evidence, and how many quotes were invented, how many pages
 * repeat the claim, and how many quotes were cut off from what changes their meaning.
 */
function verify(reading, pages, claimQuote) {
  const finders = new Map(Array.from(pages, ([name, page]) => [name, quoteFinder(page.text)]));
  const evidence = [];
  const wordings = [];
  const copies = new Set();
  let [invented, cutOff] = [0, 0];
  for (const item of reading.quotes) {
    const page = pages.get(strip(item.source));
    const finder = finders.get(strip(item.source));
    const at = finder?.locate(item.quote);
    const quote = at ? page.text.slice(...at) : '';
    const length = lengthOf(quote);
    if (length < MIN_QUOTE_CHARS || length > MAX_QUOTE_CHARS) {
      invented += 1;
      continue;
    }
    if (item.stance === 'supports' && repeats(finder, claimQuote)) {
      copies.add(page.url);
      continue;
    }
    const wording = plainText(quote);
    if (wordings.some(other => other.includes(wording) || wording.includes(other))) continue;
    const { before, after } = finder.around(...at);
    const [start, end] = at;
    const language = languageOf(lastChars(page.text.slice(0, start), NEARBY_CHARS) + quote + firstChars(page.text.slice(end), NEARBY_CHARS));
    let { stance, note } = item;
    if (stance !== 'context' && !stands(before, quote, after, language)) {
      cutOff += 1;
      stance = 'context';
      // The AI's note says what it wrongly took the quote for. In other languages, it also says what the quote means.
      note = language === 'en' ? CUT_OFF : `${CUT_OFF} The AI's note: ${note}`;
    } else wordings.push(wording);
    evidence.push({
      url: page.url, title: page.title, site: siteOf(page.url), kind: kindOf(page.url), date: page.date, before, quote, after, stance, note,
    });
  }
  return { evidence, invented, copies: copies.size, cutOff };
}

// ── The verdict ──

/** Count sites, not quotes. A site that says both things counts for neither side. */
export function weigh(evidence) {
  if (!evidence.length) return 'nothing_found';
  const sites = stance => new Set(evidence.filter(item => item.stance === stance).map(({ site }) => site));
  const [all, against] = [sites('supports'), sites('contradicts')];
  const backing = [...all].filter(site => !against.has(site));
  const disputing = [...against].filter(site => !all.has(site));
  if (all.size && !backing.length && !disputing.length) return 'mixed';
  if (backing.length && disputing.length) return 'mixed';
  return backing.length ? 'backed' : disputing.length ? 'disputed' : 'unsettled';
}

/** A strongly disputed claim should not sit under a lower rating than this. One weak page is not enough to change one. */
export function minimumRisk(harm, evidence) {
  const against = evidence.filter(({ stance }) => stance === 'contradicts');
  const isSolid = new Set(against.map(({ site }) => site)).size >= 2 || against.some(({ kind }) => STRONG.includes(kind));
  return weigh(evidence) === 'disputed' && isSolid && ['medium', 'high'].includes(harm) ? harm : null;
}

// ── The whole check ──

async function compare(call, { claim, sourceUrl, sources, signal }) {
  const length = lengthOf(claim.claim_text);
  if (length < MIN_CLAIM_CHARS || length > MAX_CLAIM_CHARS) {
    throw new ProviderError('bad_request', `This claim is too ${length < MIN_CLAIM_CHARS ? 'short' : 'long'} to look up.`);
  }
  const { hits: found, searched, limits, isWide } = await findHits(claim, sources, signal);
  const hits = pickHits(found, sourceUrl);
  const opened = await allInTime(hits, signal, (hit, inTime) => hit.read(inTime));
  if (!isWide) limits.push('The wider web was not searched, so news and official pages may be missing.');

  const subjects = [claim.claim_text, ...claim.search_queries ?? []];
  const about = opened.filter(page => page && isAbout(page.text, subjects));
  // A redirect can lead to the site the claim came from, or to a page we already have.
  const best = bestFirst(pickHits(about, sourceUrl), claim).slice(0, MAX_SOURCES);
  const pages = new Map(best.map((page, i) => [`S${i + 1}`, page]));
  const closed = opened.filter(page => !page).length;
  if (closed) limits.push(`${closed} of the ${opened.length} pages found could not be opened.`);

  let evidence = [];
  let summary = '';
  let copies = 0;
  if (pages.size) {
    const reading = await readSources(call, claim, pages, keyTerms(subjects));
    let invented;
    let cutOff;
    ({ evidence, invented, copies, cutOff } = verify(reading, pages, claim.quote ?? ''));
    limits.push(...reading.gaps);
    if (invented) limits.push('Some quotes were left out because they are not on the page they were said to come from.');
    if (copies) {
      limits.push(`${copies} ${copies === 1 ? 'page repeats' : 'pages repeat'} this claim word for word and may be where it `
        + 'was copied from, so that does not count as support.');
    }
    if (!invented && !copies && !cutOff) summary = strip(reading.summary); // rests only on quotes that count
  }
  const finding = weigh(evidence);
  if (finding === 'nothing_found') summary = copies ? ONLY_COPIES : '';
  return {
    claim_id: claim.claim_id ?? '',
    finding,
    summary: summary || (NOTHING[finding] ?? ''),
    evidence,
    pages_read: pages.size,
    searched,
    limits,
    checked_on: dateToday(),
    minimum_risk: minimumRisk(claim.potential_harm, evidence),
  };
}

/**
 * Look one claim up. Call this from a page of the extension, as ask() in providers.js explains.
 *
 * claim: as analysis.js returns it. sourceUrl: where it was found, because a page can't back itself up.
 * ai: { provider, key, model }, see providers.js. signal: stops everything, with an AbortError.
 * sources: where to look, see sources.js.
 *
 * Returns what the backend's /check answers with, `usage` included. Throws a ProviderError with a `usage` when the AI provider
 * fails. A source that fails only leads to a line in `limits`.
 */
export function checkClaim({ claim, sourceUrl = null, ai, signal = ai.signal ?? new AbortController().signal, sources = OPEN_SOURCES }) {
  return withUsage({ ...ai, signal }, call => compare(call, { claim, sourceUrl, sources, signal }));
}
