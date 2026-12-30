// Plays OpenAI, Wikipedia and Europe PMC for the store screenshots. The article, the sources and the AI's answers are invented.
// The names of the sources are invented too, so no real site is shown with words that it never wrote.
import { readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { join } from 'node:path';
import { certificate } from '../../tests/browser/providers_stand_in.mjs';

const PILLS = {
  claim_id: 'C1',
  quote: 'Anyone on sleeping pills can stop taking them after the third cup',
  claim_text: 'People who take sleeping pills can stop after three cups of seaweed tea.',
  claim_type: 'medical_claim',
  topic: 'public_health',
  specificity: 'high',
  checkability: 'high',
  time_sensitivity: 'low',
  potential_harm: 'high',
  risk_signals: ['Tells people to stop a medicine', 'No doctor or study is named'],
  missing_context: ['What the pills were prescribed for', 'Stopping suddenly can have effects of its own'],
  recommended_verification_steps: ['Ask a doctor or pharmacist before changing any medicine'],
  search_queries: ['stopping sleeping pills'],
};
const SURVEY = {
  ...PILLS,
  claim_id: 'C2',
  quote: 'nine out of ten people in the village now sleep through the night',
  claim_text: 'Nine out of ten people in the village sleep through the night because of the tea.',
  claim_type: 'numerical_claim',
  topic: 'other',
  potential_harm: 'medium',
  risk_signals: ['A precise number without a source'],
  missing_context: ['Who counted, and how many people were asked'],
  recommended_verification_steps: ['Ask the paper where the number comes from'],
  search_queries: ['village sleep survey'],
};
const HISTORY = {
  ...PILLS,
  claim_id: 'C3',
  quote: 'Fishing families have brewed the tea here for over a hundred years',
  claim_text: 'Local fishing families have made the tea for more than a hundred years.',
  claim_type: 'verifiable_fact',
  topic: 'other',
  potential_harm: 'low',
  risk_signals: [],
  missing_context: ['Age says nothing about whether it works'],
  recommended_verification_steps: ['Check a local archive'],
  search_queries: ['seaweed tea fishing families'],
};
const RISK = {
  risk_level: 'high', confidence: 0.86, rationale: ['It tells people to stop a prescribed medicine', 'Its numbers have no source'],
};
const ANALYSIS = {
  claims: [PILLS, SURVEY, HISTORY],
  manipulation_signals: {
    language_cues: ['Miracle wording: "washes bad nights away"'],
    structure_cues: [],
    source_cues: ['Vague authority: "Experts are stunned"'],
    media_cues: [],
    engagement_cues: ['Push to share: "Send this to someone who can\'t sleep"'],
  },
  transparency: { primary_sources_cited: 'none', evidence_quality_notes: ['No study, doctor or survey is named'] },
  ai_generated: { verdict: 'unclear', confidence: 0.4, signals: [] },
  uncertainty_and_limits: ['The picture on the page was not checked.'],
  overall_risk: { level: RISK.risk_level, confidence: RISK.confidence, rationale: RISK.rationale },
  summary: 'A story about a sleep remedy that tells readers to drop their medicine and names no source for it.',
  notes: '',
};

const [STOPPING, NO_TEA, OLD] = [
  'People who take sleeping pills every night should not stop them suddenly.',
  'No tea has been shown to do the job of a prescribed sleeping pill.',
  'Fishing families have made seaweed tea for more than a hundred years.',
];
const REVIEW = {
  source: 'MED', id: '1', title: 'Stopping sleeping pills: a review', firstPublicationDate: '2026-10-14',
  abstractText: `${STOPPING} Bad nights often come back for a while, and some people feel unwell. A doctor or pharmacist can help `
    + 'to lower the dose in small steps.',
};
/** search words -> title and text of an article. The words are those of the claims above. */
const ARTICLES = {
  [PILLS.search_queries[0]]: ['Sleeping pill', `Sleeping pills help people to fall asleep or to stay asleep. ${NO_TEA} People who want to `
    + 'stop taking them can ask a doctor how to do that.'],
  [HISTORY.search_queries[0]]: ['Seaweed tea', `Seaweed tea is a warm drink made from dried seaweed. ${OLD} Old recipe books describe it as `
    + 'a drink for cold days, and say nothing about sleep.'],
};
/** What the AI says about the sources of a claim: a summary, then [quote, stance, note] for each quote. */
const READINGS = {
  [PILLS.claim_text]: ['One source warns against stopping suddenly. The other knows of no tea that replaces the pills.', [
    [STOPPING, 'contradicts', 'Advises against stopping at once.'],
    [NO_TEA, 'contradicts', 'No tea is known to replace the pills.'],
  ]],
  [HISTORY.claim_text]: ['One source confirms that the drink is that old.', [[OLD, 'supports', 'Confirms the age of the drink.']]],
};

/** The message names the sources S1, S2 and so on. */
function read(message) {
  const [summary, quotes] = Object.entries(READINGS).find(([claim]) => message.includes(claim))[1];
  const sources = message.split(/^(?=S\d+:$)/m).slice(1);
  const nameOf = quote => sources.find(text => text.includes(quote)).split(':')[0];
  return { quotes: quotes.map(([quote, stance, note]) => ({ source: nameOf(quote), quote, stance, note })), summary, gaps: [] };
}

function answer({ text, input }) {
  const wanted = text.format.schema.properties;
  if ('claims' in wanted) return ANALYSIS;
  if ('corrections' in wanted) return { corrections: [], ...RISK, summary: '' };
  return read(input.at(-1).content[0].text);
}

const SITES = {
  'api.openai.com': (_, question) => ({
    type: 'response.completed',
    response: {
      status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer(question)) }] }],
      usage: { input_tokens: Math.round(JSON.stringify(question).length / 4), output_tokens: 600 }, // about as much as a real one
    },
  }),
  'en.wikipedia.org': ({ srsearch, titles }) => (srsearch
    ? { query: { search: ARTICLES[srsearch] ? [{ title: ARTICLES[srsearch][0] }] : [] } }
    : { query: { pages: [{ title: titles, extract: Object.values(ARTICLES).find(([title]) => title === titles)[1] }] } }),
  'www.ebi.ac.uk': ({ query }) => ({ resultList: { result: query.includes(PILLS.search_queries[0]) ? [REVIEW] : [] } }),
};
export const HOSTS = Object.keys(SITES);

/** Starts a server for all of them. Returns { port, stop }. */
export async function startStandIn() {
  const server = https.createServer(certificate(), async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      return res.writeHead(200, { 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '' }).end();
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const params = Object.fromEntries(new URL(req.url, 'https://x').searchParams);
    const reply = JSON.stringify(SITES[req.headers.host](params, body && JSON.parse(body)));
    if (!body) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(reply);
    return res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(`data: ${reply}\n\n`);
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  return {
    port: server.address().port,
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** In this copy of the extension, what comes from Wikipedia and Europe PMC gets an invented address of the same kind. */
export function renameSources(extension) {
  const change = (name, pairs) => {
    const file = join(extension, name);
    let text = readFileSync(file, 'utf8');
    for (const [from, to] of pairs) {
      if (!text.includes(from)) throw new Error(`${name} no longer has ${from}. Change renameSources() in stand_in.mjs.`);
      text = text.replaceAll(from, to);
    }
    writeFileSync(file, text);
  };
  change('sources.js', [['en.wikipedia.org/wiki/', 'encyclopedia.example/'], ['europepmc.org/article/', 'medical-reviews.example/']]);
  change('sites.json', [['"wikipedia.org"', '"encyclopedia.example"'], ['"europepmc.org"', '"medical-reviews.example"']]);
}
