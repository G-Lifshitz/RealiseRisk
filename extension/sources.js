// Searches and reads the open sources that answer calls from a browser, so the extension needs no permission for their sites.
// They get the search words and a general name for this app, and nothing about the reader.
//
// Wikipedia: "origin=*" makes the call anonymous, and lets any page read the answer. Calls go one at a time.
//   https://www.mediawiki.org/wiki/API:Cross-site_requests
//   https://www.mediawiki.org/wiki/API:Etiquette
//   https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits
//   https://www.mediawiki.org/wiki/Extension:TextExtracts
// Europe PMC: at most 10 calls per second.
//   https://europepmc.org/RestfulWebService
//   https://groups.google.com/a/ebi.ac.uk/g/epmc-webservices/c/x3PLL09mels
import { pause } from './providers.js';
import { firstChars, lengthOf, SPACE, strip } from './text.js';

const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';
const EUROPE_PMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
const RESEARCH_TOPICS = ['public_health', 'science', 'climate'];

const SEARCH_MS = 10_000;
const READ_MS = 8000;
const MAX_BYTES = 3_000_000;
const MIN_CHARS = 100; // a page with less says nothing
const RETRY_MS = 1500;
const MAX_WAIT_MS = 10_000;

// ── Requests ──

/** The body as text. Stops reading when there is more than we are willing to hold. */
async function readText(res) {
  const decoder = new TextDecoder();
  let [text, size] = ['', 0];
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error('This answer is too large.');
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** What `promise` gives, or an error as soon as `signal` says to stop. */
export const untilAborted = (promise, signal) => new Promise((resolve, reject) => {
  const stop = () => reject(signal.reason);
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop, { once: true });
  promise.then(resolve, reject);
});

/** Every problem is an error: what is slow, broken or not JSON counts as not found. */
async function getJson(address, params, { signal, timeoutMs, headers, onRefusal }) {
  const res = await fetch(`${address}?${new URLSearchParams(params)}`, {
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store', // so the search words don't stay in the browser
    referrerPolicy: 'no-referrer',
  });
  if (!res.ok) {
    onRefusal?.(res);
    throw new Error(`HTTP ${res.status}`);
  }
  return JSON.parse(await readText(res));
}

/** Remembers what was found while this page is open, up to `size` things. */
function memory(size) {
  const items = new Map();
  return async (key, find) => {
    const item = items.get(key) ?? await find();
    items.delete(key); // so that it becomes the newest
    if (item) items.set(key, item);
    if (items.size > size) items.delete(items.keys().next().value);
    return item;
  };
}

/** The first of each list, then the second of each, and so on, so no search crowds out the others. */
export function takeTurns(lists) {
  const longest = Math.max(0, ...lists.map(list => list.length));
  return Array.from({ length: longest }, (_, i) => lists.filter(list => i < list.length).map(list => list[i])).flat();
}

// ── Wikipedia ──

const titlesFor = memory(256);
const articleFor = memory(16); // claims in one text often lead to the same article
const LEFTOVERS = /\[(?:edit(?: \| edit source)?|\d+|[a-z]|citation needed)\]/g;

let lastCall = Promise.resolve();
let quietUntil = 0;

/** Waits until every earlier call to Wikipedia has ended, also those for other claims. */
async function inTurn(signal, work) {
  const before = lastCall;
  let done;
  lastCall = new Promise(resolve => { done = resolve; });
  try {
    await untilAborted(before, signal);
    return await work();
  } finally {
    done(before); // after giving up early, the next one still waits for those before us
  }
}

const askWikipedia = (params, { signal, timeoutMs }) => inTurn(signal, () => {
  if (Date.now() < quietUntil) throw new Error('Wikipedia asked us to wait.');
  return getJson(WIKIPEDIA, { action: 'query', format: 'json', formatversion: 2, origin: '*', ...params }, {
    signal,
    timeoutMs,
    headers: { 'Api-User-Agent': 'source-checker/1.0' }, // the name that the backend uses as well
    onRefusal(res) {
      quietUntil = Date.now() + (Number.parseFloat(res.headers.get('retry-after')) || 0) * 1000;
    },
  });
});

async function searchTitles(query, signal) {
  const search = async () => {
    const { query: found } = await askWikipedia(
      { list: 'search', srsearch: query, srlimit: 3, srprop: '' }, { signal, timeoutMs: SEARCH_MS },
    );
    return found.search.map(({ title }) => title); // when busy, it answers 200 without "query"
  };
  try {
    return await search();
  } catch (e) {
    const wait = Math.max(RETRY_MS, quietUntil - Date.now() + 100); // timers can be a little early
    if (wait > MAX_WAIT_MS) throw e;
    await pause(wait, signal);
    return search();
  }
}

async function readArticle(title, url, signal) {
  const { query } = await askWikipedia(
    { prop: 'extracts', explaintext: 1, exsectionformat: 'plain', redirects: 1, titles: title }, { signal, timeoutMs: READ_MS },
  );
  const text = strip((query.pages[0].extract ?? '').replace(LEFTOVERS, ''));
  // Wikipedia only knows when an article was started, years before most of the text, so there is no date.
  return lengthOf(text) < MIN_CHARS ? null : { url, title: firstChars(title, 200), text, date: null };
}

const addressOf = title => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))
  .replaceAll('%2F', '/').replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`;

const wikipedia = {
  name: 'Wikipedia',
  suits: () => true,
  async search(queries, signal) {
    const results = [];
    for (const query of queries) results.push(await titlesFor(query, () => searchTitles(query, signal)));
    return takeTurns(results.map(titles => titles.map(title => {
      const url = addressOf(title);
      return { url, read: stop => articleFor(url, () => readArticle(title, url, stop)) };
    })));
  },
};

// ── Europe PMC ──

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const unescape = text => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (entity, decimal, hex, name) => {
  if (name) return ENTITIES[name] ?? entity;
  const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
  return code && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
});
const withoutTags = html => strip(unescape(unescape(html).replace(/<\/?h4>/g, '\n').replace(/<[^>]+>/g, '')));

/** Reviews in Europe PMC, which includes PubMed. A review weighs many studies, so it says more than a single one. */
async function searchReviews(query, signal) {
  const words = query.replace(new RegExp(`[^\\p{L}\\p{N}_${SPACE}-]`, 'gu'), ' ');
  const { resultList } = await getJson(EUROPE_PMC, {
    query: `TITLE_ABS:(${words}) AND (PUB_TYPE:"review" OR PUB_TYPE:"systematic-review" OR PUB_TYPE:"meta-analysis")`,
    format: 'json', resultType: 'core', pageSize: 4,
  }, { signal, timeoutMs: SEARCH_MS });
  return resultList.result.map(({ source, id, title, abstractText, firstPublicationDate }) => {
    const url = `https://europepmc.org/article/${source}/${id}`;
    return { url, title: withoutTags(title ?? ''), text: withoutTags(abstractText ?? ''), date: firstPublicationDate ?? null };
  }).filter(({ text }) => lengthOf(text) >= MIN_CHARS).map(page => ({ url: page.url, read: () => page }));
}

const europePmc = {
  name: 'Medical research (Europe PMC)',
  suits: ({ topic, claim_type: type }) => RESEARCH_TOPICS.includes(topic) || type === 'medical_claim',
  /** Counts as failed only when every search does. */
  async search(queries, signal) {
    const results = await Promise.allSettled(queries.map(query => searchReviews(query, signal)));
    const worked = results.filter(({ status }) => status === 'fulfilled').map(({ value }) => value);
    if (!worked.length) throw results[0].reason;
    return takeTurns(worked);
  },
};

/**
 * Where checkClaim() looks. To add a source, give it a list with one more:
 * name: for the reader.
 * suits(claim): whether it has anything on such a claim.
 * search(queries, signal): what it found, best first, as [{ url, read }]. read(signal) gives { url, title, text, date }, or null
 * when there is nothing to read. Both may fail or take too long, and then the check goes on without them.
 * isWide: it searches the whole web, so readers need not be told that nobody did.
 */
export const OPEN_SOURCES = [wikipedia, europePmc];
