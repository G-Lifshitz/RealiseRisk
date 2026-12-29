// Plays OpenRouter, OpenAI and Anthropic for calls that come straight from the browser. stand_in.py can't do that: it
// answers inside the backend, where Chrome's rules don't apply. This is a real HTTPS server, so they do.
//
// What browsers are allowed is copied from the real services, asked with a made-up key on 29 December 2026.
// The key in a request decides how the AI behaves, as in stand_in.py.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANSWERS } from './fixtures.mjs';

const BEHAVIOR = Object.fromEntries(Object.entries(ANSWERS.keys).map(([name, key]) => [key, name]));
const DIRECT = 'anthropic-dangerous-direct-browser-access';

const SERVICES = {
  'openrouter.ai': {
    ask: '/api/v1/chat/completions',
    get: { '/api/v1/key': { data: {} }, '/api/v1/models': { data: [{ id: 'openai/stand-in' }] } },
    answer: text => ({
      choices: [{ finish_reason: 'stop', message: { content: text } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.01 },
    }),
    readable: 'Retry-After, X-Should-Retry',
  },
  'api.openai.com': {
    ask: '/v1/responses',
    get: { '/v1/models': { data: [{ id: 'gpt-stand-in' }] } },
    answer: text => ({
      status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
    readable: 'X-Request-ID',
  },
  'api.anthropic.com': {
    ask: '/v1/messages',
    get: { '/v1/models?limit=1000': { data: [{ id: 'claude-stand-in' }] } },
    answer: text => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } }),
    readable: '*',
    // Browsers may only read answers to requests with this header.
    isOpen: ({ headers }) => DIRECT in headers || headers['access-control-request-headers']?.includes(DIRECT),
  },
};

/** A certificate for a server that only exists during the test. Chrome is told to accept it. */
function certificate() {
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
 * Returns { port, sent, answers, stop }. `sent` has every request except the browser's own questions about permission.
 * `answers`: whole answers to give first, one for each question.
 */
export async function startProviders() {
  const sent = [];
  const answers = [];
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

    const key = req.headers.authorization?.replace('Bearer ', '');
    const behavior = BEHAVIOR[key];
    if (!behavior || behavior === 'refused') return reply(401, { error: { message: `Incorrect API key provided: ${key}` } });
    if (req.method === 'GET') return reply(service.get[req.url] ? 200 : 404, service.get[req.url] ?? {});
    if (req.url !== service.ask) return reply(404, {});
    if (behavior === 'no_credit') return reply(429, { error: { code: 'insufficient_quota' } });
    if (behavior === 'not_json') return reply(200, '<html>Bad gateway</html>');
    if (behavior === 'slow') return undefined; // never
    if (answers.length) return reply(200, answers.shift());
    return reply(200, service.answer(behavior === 'prose' ? 'I would rather talk about the weather.' : '{"risk": "low"}'));
  });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  return {
    port: server.address().port,
    sent,
    answers,
    stop: () => {
      server.closeAllConnections();
      return new Promise(done => { server.close(done); });
    },
  };
}
