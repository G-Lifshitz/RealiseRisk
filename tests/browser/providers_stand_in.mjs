// Plays OpenRouter, OpenAI and Anthropic for calls that come straight from the browser. stand_in.py can't do that: it
// answers inside the backend, where Chrome's rules don't apply. This is a real HTTPS server, so they do.
//
// What browsers are allowed is copied from the real services, asked with a made-up key on 29 December 2026.
// The key in a request decides how the AI behaves, as in stand_in.py.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANSWERS } from './fixtures.mjs';

const BEHAVIOR = Object.fromEntries(Object.entries(ANSWERS.keys).map(([name, key]) => [key, name]));
const DIRECT = 'anthropic-dangerous-direct-browser-access';

const halves = text => [text.slice(0, text.length / 2), text.slice(text.length / 2)];

/** answer: what comes when it is asked for in one piece. pieces: that answer, as it comes when it is asked for in pieces. */
const SERVICES = {
  'openrouter.ai': {
    ask: '/api/v1/chat/completions',
    get: { '/api/v1/key': { data: {} }, '/api/v1/models': { data: [{ id: 'openai/stand-in' }] } },
    answer: text => ({
      choices: [{ finish_reason: 'stop', message: { content: text } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.01 },
    }),
    pieces: ({ choices: [{ finish_reason, message: { content } }], usage, ...rest }) => [
      ...halves(content).map(half => ({ ...rest, choices: [{ delta: { content: half }, finish_reason: null }] })),
      { ...rest, choices: [{ delta: { content: '' }, finish_reason }] },
      { ...rest, choices: [], usage },
    ],
    readable: 'Retry-After, X-Should-Retry',
  },
  'api.openai.com': {
    ask: '/v1/responses',
    get: { '/v1/models': { data: [{ id: 'gpt-stand-in' }] } },
    answer: text => ({
      status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
    pieces: response => [{ type: 'response.created', response: { status: 'in_progress' } }, { type: 'response.completed', response }],
    readable: 'X-Request-ID',
  },
  'api.anthropic.com': {
    ask: '/v1/messages',
    get: { '/v1/models?limit=1000': { data: [{ id: 'claude-stand-in' }] } },
    answer: text => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } }),
    pieces: ({ content, stop_reason, usage, ...message }) => [
      { type: 'message_start', message: { ...message, content: [], usage: { ...usage, output_tokens: 1 } } },
      ...content.flatMap(({ text, ...block }, index) => [
        { type: 'content_block_start', index, content_block: text === undefined ? block : { ...block, text: '' } },
        ...halves(text ?? '').map(half => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: half } })),
        { type: 'content_block_stop', index },
      ]),
      { type: 'message_delta', delta: { stop_reason }, usage },
      { type: 'message_stop' },
    ],
    readable: '*',
    // Browsers may only read answers to requests with this header.
    isOpen: ({ headers }) => DIRECT in headers || headers['access-control-request-headers']?.includes(DIRECT),
  },
};

// ── What the AI says ──

const { story: STORY, poster: POSTER } = ANSWERS;

const claimOf = (claim, i) => ({
  claim_id: `C${i + 1}`, quote: claim.quote, claim_text: claim.text, claim_type: claim.type, topic: claim.topic,
  specificity: 'high', checkability: 'high', time_sensitivity: 'low', potential_harm: claim.harm, risk_signals: [claim.signal],
  missing_context: [], recommended_verification_steps: ['Look for a study'], search_queries: [claim.text],
});

const fieldsOf = ({ text, output_config: claude, response_format: router }) =>
  (text?.format.schema ?? claude?.format.schema ?? router?.json_schema.schema ?? {}).properties ?? {};

/** The answer to one kind of question, recognized by the fields it asks for, as in stand_in.py. */
function answerTo(body) {
  const fields = fieldsOf(body);
  const about = JSON.stringify(body).includes(POSTER.claims[0].quote) ? POSTER : STORY;
  const risk = { confidence: 0.8, rationale: ['No study is named'] };
  if ('visible_text' in fields) {
    return { format: 'poster', visible_text: POSTER.visible_text, scene: 'A poster with a bottle', ai_labels: [], ai_artifacts: [], limits: [] };
  }
  if ('corrections' in fields) return { corrections: [], risk_level: about.risk, ...risk, summary: '' };
  if ('claims' in fields) {
    return {
      claims: about.claims.map(claimOf),
      manipulation_signals: { language_cues: [], structure_cues: [], source_cues: [], media_cues: [], engagement_cues: about.pressure },
      transparency: { primary_sources_cited: 'none', evidence_quality_notes: [] },
      ai_generated: { verdict: 'unclear', confidence: 0.3, signals: [] },
      uncertainty_and_limits: [], overall_risk: { level: about.risk, ...risk }, summary: about.summary, notes: '',
    };
  }
  if ('quotes' in fields) return readingOf(body.input?.at(-1).content[0].text ?? body.messages.at(-1).content);
  return { risk: 'low' };
}

/** A quote from every source in the message, under the name it has there. */
function readingOf(content) {
  const message = typeof content === 'string' ? content : content.map(({ text }) => text).join('');
  const quotes = message.split(/^(?=S\d+:$)/m).slice(1).flatMap(part => ANSWERS.sources
    .filter(({ text }) => part.includes(text))
    .map(({ quote, stance }) => ({ source: part.split(':')[0], quote, note: 'Says so directly.', stance })));
  return { quotes, summary: 'What the sources say.', gaps: [] };
}

/**
 * OpenRouter's own page for approving an app, and the exchange of the code it gives for a key, as described at
 * https://openrouter.ai/docs/guides/overview/auth/oauth. A code works once, and only with the verifier of its attempt.
 */
function approvals() {
  const challenges = new Map(); // code -> challenge
  return {
    page(url) {
      const asked = new URL(url, 'https://openrouter.ai').searchParams;
      const code = `code-${challenges.size + 1}`;
      challenges.set(code, asked.get('code_challenge'));
      const back = answer => `${asked.get('callback_url')}?${new URLSearchParams(answer)}`;
      const links = {
        Approve: back({ code, state: asked.get('state') }),
        Deny: back({ error: 'access_denied' }),
        'Approve for somebody else': back({ code, state: 'another' }),
      };
      return `<!doctype html><title>OpenRouter</title><p>Limit: $${asked.get('limit')}</p>${Object.entries(links)
        .map(([name, link]) => `<a href="${link.replaceAll('&', '&amp;')}">${name}</a>`).join(' ')}`;
    },
    exchange({ code, code_verifier: verifier, code_challenge_method: method }) {
      const isRight = method === 'S256' && challenges.get(code) === createHash('sha256').update(verifier).digest('base64url');
      challenges.delete(code);
      return isRight ? [200, { key: ANSWERS.keys.works }] : [403, { error: { code: 403, message: `Invalid code or code_verifier: ${verifier}` } }];
    },
  };
}

/** A certificate for a server that only exists during the test. Chrome is told to accept it. */
export function certificate() {
  const folder = mkdtempSync(join(tmpdir(), 'realiserisk-'));
  const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=stand-in',
      '-keyout', key, '-out', cert], { stdio: 'pipe' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

/**
 * Returns { port, sent, answers, dropped, release, slowOnly, breakExchange, stop }. `sent` has every request except the browser's own questions about
 * permission. `answers`: whole answers to give first, one for each question. dropped(): how many requests the browser gave
 * up. release(): lets slow answers through. slowOnly(field): only answers with this field are slow.
 * breakExchange(): approving works, but getting a key for it doesn't.
 */
export async function startProviders() {
  const sent = [];
  const answers = [];
  const approval = approvals();
  let isExchangeBroken = false;
  let dropped = 0;
  let slowStep; // a field of the answers that are slow, or all of them
  let release;
  const released = new Promise(done => { release = done; });
  const server = https.createServer(certificate(), async (req, res) => {
    const service = SERVICES[req.headers.host];
    if (!service) return res.writeHead(500).end();
    const reply = (status, body, headers) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (service.isOpen?.(req) ?? true) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', service.readable);
    }
    if (req.method === 'OPTIONS') {
      return reply(200, '', { 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '' });
    }

    const request = { host: req.headers.host, path: req.url, headers: req.headers, body: '' };
    sent.push(request);
    for await (const chunk of req) request.body += chunk;

    if (request.host === 'openrouter.ai' && req.url.startsWith('/auth?')) {
      return res.writeHead(200, { 'Content-Type': 'text/html' }).end(approval.page(req.url));
    }
    if (request.host === 'openrouter.ai' && req.url === '/api/v1/auth/keys') {
      return isExchangeBroken ? reply(500, '<html>Bad gateway</html>') : reply(...approval.exchange(JSON.parse(request.body)));
    }

    const key = req.headers.authorization?.replace('Bearer ', '');
    const behavior = BEHAVIOR[key];
    if (!behavior || behavior === 'refused') return reply(401, { error: { message: `Incorrect API key provided: ${key}` } });
    if (req.method === 'GET') return reply(service.get[req.url] ? 200 : 404, service.get[req.url] ?? {});
    if (req.url !== service.ask) return reply(404, {});
    if (behavior === 'no_credit') return reply(429, { error: { code: 'insufficient_quota' } });
    if (behavior === 'not_json') return reply(200, '<html>Bad gateway</html>');
    const question = JSON.parse(request.body);
    if (question.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': the answer is on its way\n\n');
    }
    if (behavior === 'slow' && (!slowStep || slowStep in fieldsOf(question))) {
      res.on('close', () => { if (!res.writableEnded) dropped += 1; });
      await released;
    }
    const answer = answers.shift()
      ?? service.answer(behavior === 'prose' ? 'I would rather talk about the weather.' : JSON.stringify(answerTo(question)));
    if (!question.stream) return reply(200, answer);
    res.end(service.pieces(answer).map(piece => `data: ${JSON.stringify(piece)}\n\n`).join(''));
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  return {
    port: server.address().port,
    sent,
    answers,
    dropped: () => dropped,
    release,
    slowOnly: field => { slowStep = field; },
    breakExchange: () => { isExchangeBroken = true; },
    stop: () => {
      server.closeAllConnections();
      return new Promise(done => { server.close(done); });
    },
  };
}
