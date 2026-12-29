// Plays Wikipedia and Europe PMC for look-ups that come straight from the browser. They know the sources in answers.json.
import https from 'node:https';
import { ANSWERS } from './fixtures.mjs';
import { certificate } from './providers_stand_in.mjs';

const [TEA, REVIEW, MARKET, , BOXES] = ANSWERS.sources;
const ARTICLES = { 'Herbal tea': TEA, 'Harbour market': MARKET, 'Tea trade': BOXES };
const titlesFor = query => Object.keys(ARTICLES).filter(title => query.includes(ARTICLES[title].about));

const SITES = {
  'en.wikipedia.org': ({ list, srsearch, titles }) => ({
    query: list ? { search: titlesFor(srsearch).map(title => ({ title })) } : { pages: [{ title: titles, extract: ARTICLES[titles].text }] },
  }),
  'www.ebi.ac.uk': ({ query }) => ({
    resultList: {
      result: query.includes(REVIEW.about)
        ? [{ source: 'MED', id: '1', title: 'Tea and colds: a review', abstractText: REVIEW.text, firstPublicationDate: '2024-05-01' }] : [],
    },
  }),
};

/**
 * Returns { port, asked, broken, hold, release, stop }. `asked` has the host, headers and search of every request. `broken`: the
 * hosts that fail. hold() and release(): make all of them wait, and let them go on.
 */
export async function startSources() {
  const asked = [];
  const broken = new Set();
  let [held, release] = [null, () => {}];
  const server = https.createServer(certificate(), async (req, res) => {
    const { host, 'access-control-request-headers': wanted = '' } = req.headers;
    const params = Object.fromEntries(new URL(req.url, 'https://x').searchParams);
    // Wikipedia only lets other sites read answers to calls that say they are anonymous.
    if (host !== 'en.wikipedia.org' || params.origin === '*') res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.writeHead(200, { 'Access-Control-Allow-Headers': wanted }).end();
    asked.push({ host, headers: req.headers, params });
    await held;
    if (broken.has(host)) return res.writeHead(503).end();
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(SITES[host](params)));
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  return {
    port: server.address().port,
    asked,
    broken,
    hold: () => { held = new Promise(done => { release = done; }); },
    release: () => release(),
    stop: () => {
      server.closeAllConnections();
      return new Promise(done => { server.close(done); });
    },
  };
}
