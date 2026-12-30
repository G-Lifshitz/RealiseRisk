// What is sent to each provider, how answers are read, and how failures are reported. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { ask, listModels, ProviderError } from '../../extension/providers.js';

const KEY = 'fake-user-key';
const SCHEMA = {
  type: 'object',
  properties: { risk: { type: 'string', enum: ['low', 'high'] } },
  required: ['risk'],
  additionalProperties: false,
};

/** An answer with `text` in it, in the form of each provider. Each read 90 tokens, 60 of them reused and 10 stored. */
const ANSWERS = {
  openrouter: text => ({
    model: 'model-that-answered', choices: [{ finish_reason: 'stop', message: { content: text } }],
    usage: { prompt_tokens: 90, prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 10 }, completion_tokens: 7, cost: 0.25 },
  }),
  openai: text => ({
    model: 'model-that-answered', status: 'completed',
    usage: { input_tokens: 90, input_tokens_details: { cached_tokens: 60, cache_write_tokens: 10 }, output_tokens: 7 },
    output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }],
  }),
  anthropic: text => ({
    model: 'model-that-answered', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
    usage: { input_tokens: 20, cache_read_input_tokens: 60, cache_creation_input_tokens: 10, output_tokens: 7 },
  }),
};
const HOSTS = { openrouter: 'openrouter.ai', openai: 'api.openai.com', anthropic: 'api.anthropic.com' };
const PIXELS = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PIXELS_AS_TEXT = 'iVBORw0KGgoBAgM=';

const realFetch = globalThis.fetch;
let replies;
let sent;

/** Queue an answer: an object, a text, or an error for fetch to throw. */
const reply = (body, { status = 200, headers } = {}) => replies.push({ body, status, headers });
const bodyOf = (i = 0) => JSON.parse(sent[i].body);

beforeEach(() => {
  replies = [];
  sent = [];
  globalThis.fetch = async (url, options) => {
    options.signal.throwIfAborted();
    sent.push({ url, ...options });
    const next = replies.shift();
    assert.ok(next, `Unexpected request to ${url}`);
    if (next.body instanceof Error) throw next.body;
    return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), next);
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  assert.equal(replies.length, 0, 'Some answers were never asked for');
});

const run = (provider, options) => ask({
  provider, key: KEY, model: 'some/model-1', instructions: 'Be exact.', text: 'Hello', schema: SCHEMA, ...options,
});

async function failure(promise) {
  let error;
  await assert.rejects(promise, e => {
    error = e;
    return e instanceof ProviderError;
  });
  const shown = `${error.stack} ${JSON.stringify(error)} ${error.cause}`;
  assert.ok(!shown.includes(KEY) && !shown.includes('echo'), 'The error repeats what the provider said');
  return error;
}

// ── Every provider ──

for (const id of Object.keys(ANSWERS)) {
  test(`${id}: the key goes into a header and the answer comes back parsed`, async () => {
    reply(ANSWERS[id]('{"risk": "low"}'));
    const { answer, model, usage } = await run(id);
    assert.deepEqual(answer, { risk: 'low' });
    assert.equal(model, 'model-that-answered');
    assert.deepEqual(usage, {
      calls: 1, input_tokens: 90, reused_tokens: 60, stored_tokens: 10, output_tokens: 7, cost_usd: id === 'openrouter' ? 0.25 : null,
    });
    const [{ url, headers, body, redirect, credentials }] = sent;
    assert.equal(new URL(url).host, HOSTS[id]);
    assert.equal(headers.Authorization, `Bearer ${KEY}`);
    assert.ok(!url.includes(KEY) && !body.includes(KEY));
    assert.ok(!body.includes('temperature'));
    assert.deepEqual([redirect, credentials], ['error', 'omit']);
  });

  test(`${id}: a model without structured answers gets the format in its instructions`, async () => {
    reply({ error: { message: 'json_schema is not supported' } }, { status: 400 });
    reply(ANSWERS[id]('Here you are:\n```json\n{"risk": "high"}\n```'));
    assert.deepEqual((await run(id)).answer, { risk: 'high' });
    assert.ok(sent[0].body.includes('json_schema') && !sent[1].body.includes('json_schema'));
    assert.match(sent[1].body, /Be exact\..*JSON schema.*additionalProperties/);
  });

  test(`${id}: an answer in another format is asked for once more, and both are counted`, async () => {
    reply(ANSWERS[id]('I would rather talk about the weather.'));
    reply(ANSWERS[id]('{"risk": '));
    const error = await failure(run(id));
    assert.equal(error.code, 'bad_answer');
    assert.deepEqual([error.usage.calls, error.usage.output_tokens], [2, 14]);
  });

  test(`${id}: an image goes along with its real type`, async () => {
    reply({ error: { message: 'no images' } }, { status: 400 });
    reply({ error: { message: 'no images' } }, { status: 400 });
    const error = await failure(run(id, { image: new Blob([PIXELS], { type: 'image/jpeg' }) }));
    assert.equal(error.code, 'unsupported');
    assert.match(error.message, /Pick a model that accepts images/);
    assert.ok(sent[0].body.includes(PIXELS_AS_TEXT) && sent[0].body.includes('image/png'));
  });

  test(`${id}: odd answers are errors, not crashes`, async () => {
    for (const odd of [{}, { output: 5, choices: 5, content: 5 }, { output: [null], choices: [null], content: [null] }, ANSWERS[id](' ')]) {
      reply(odd);
      assert.equal((await failure(run(id))).code, 'empty');
    }
  });
}

// ── Answers in pieces ──

/** The events of an answer that says { "risk": "low" }, as each provider's documentation shows them. */
const PIECES = {
  openrouter: [
    { model: 'model-that-answered', choices: [{ delta: { role: 'assistant', content: '{"risk": ' }, finish_reason: null }] },
    { model: 'model-that-answered', choices: [{ delta: { content: '"low"}' }, finish_reason: null }] },
    { model: 'model-that-answered', choices: [{ delta: { content: '' }, finish_reason: 'stop' }] },
    { model: 'model-that-answered', choices: [], usage: ANSWERS.openrouter('').usage },
  ],
  openai: [
    { type: 'response.created', response: { status: 'in_progress', output: [] } },
    { type: 'response.output_text.delta', delta: '{"risk": "low"}' },
    { type: 'response.completed', response: ANSWERS.openai('{"risk": "low"}') },
  ],
  anthropic: [
    { type: 'message_start', message: { model: 'model-that-answered', content: [], usage: { ...ANSWERS.anthropic('').usage, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'abc' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'ping' },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '{"risk": ' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '"low"}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
    { type: 'message_stop' },
  ],
};
const replyInPieces = events => reply(
  `: still working\n\n${events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`,
  { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
);

for (const [id, events] of Object.entries(PIECES)) {
  test(`${id}: an answer in pieces is the same as a whole one`, async () => {
    reply(ANSWERS[id]('{"risk": "low"}'));
    const whole = await run(id);
    replyInPieces(events);
    const inPieces = await run(id);
    assert.equal(bodyOf(1).stream, true);
    assert.deepEqual(inPieces, whole);
  });

  test(`${id}: an answer that breaks off is an error, and may have cost something`, async () => {
    for (const some of [events.slice(0, 2), [], [{ type: 'content_block_delta', index: 3, delta: { type: 'text_delta' } }]]) {
      replyInPieces(some);
      const error = await failure(run(id));
      assert.equal(error.code, 'provider_unavailable');
      assert.match(error.message, /stopped before its answer was complete/);
      assert.deepEqual([error.usage.calls, error.usage.cost_usd], [1, null]);
    }
  });
}

test('an answer in pieces can end in an error, be cut off or be refused', async () => {
  const [start] = PIECES.anthropic;
  const claudeEnds = reason => [start, { type: 'message_delta', delta: { stop_reason: reason }, usage: {} }, { type: 'message_stop' }];
  for (const [id, events, code] of [
    ['openrouter', [{ error: { code: 429, message: 'echo' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] }], 'rate_limited'],
    ['openrouter', [{ choices: [{ delta: { content: '{' }, finish_reason: 'length' }] }], 'truncated'],
    ['openai', [{ type: 'error', code: 'server_error', message: 'echo' }], 'provider_unavailable'],
    ['openai', [{ type: 'response.failed', response: { status: 'failed', error: { message: 'echo' } } }], 'provider_unavailable'],
    ['openai', [{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }], 'truncated'],
    ['anthropic', [start, { type: 'error', error: { type: 'overloaded_error', message: 'echo' } }], 'provider_unavailable'],
    ['anthropic', [start, { type: 'error', error: { type: 'rate_limit_error', message: 'echo' } }], 'rate_limited'],
    ['anthropic', claudeEnds('max_tokens'), 'truncated'],
    ['anthropic', claudeEnds('refusal'), 'refused'],
  ]) {
    replyInPieces(events);
    assert.equal((await failure(run(id))).code, code, `${id}, ${JSON.stringify(events.at(-1))}`);
  }
});

test('says which Claude model took over', async () => {
  const [start, ...rest] = PIECES.anthropic;
  const handover = { type: 'fallback', from: { model: 'model-that-answered' }, to: { model: 'other-model' } };
  replyInPieces([start, { type: 'content_block_start', index: 0, content_block: handover }, ...rest.slice(3)]);
  const { model, answer } = await run('anthropic');
  assert.deepEqual([model, answer], ['other-model', { risk: 'low' }]);
});

test('an OpenAI account that gets no answers in pieces is asked for a whole one', async () => {
  reply({ error: { message: 'Your organization must be verified to stream this model.', param: 'stream' } }, { status: 400 });
  reply(ANSWERS.openai('{"risk": "low"}'));
  const { answer, usage } = await run('openai');
  assert.deepEqual([answer, usage.calls], [{ risk: 'low' }, 1]);
  const { stream, ...body } = bodyOf(0);
  assert.deepEqual(bodyOf(1), body);
});

test('a stopped call is only cut off once the answer has begun, because Chrome doesn\'t hang up before that', async () => {
  let begin;
  let connection;
  globalThis.fetch = (url, { signal }) => {
    connection = signal;
    return new Promise(done => { begin = done; });
  };
  const stop = new AbortController();
  const stopped = assert.rejects(run('openrouter', { signal: stop.signal }), { name: 'AbortError' });
  stop.abort();
  await stopped;
  assert.equal(connection.aborted, false);
  begin(new Response(''));
  await new Promise(done => { setTimeout(done); });
  assert.equal(connection.aborted, true);
});

// ── Requests ──

test('OpenAI request', async () => {
  reply(ANSWERS.openai('{}'));
  await run('openai', { image: new Blob([PIXELS]) });
  assert.equal(sent[0].url, 'https://api.openai.com/v1/responses');
  const body = bodyOf();
  assert.equal(body.store, false);
  assert.ok(body.max_output_tokens > 8000); // room for thinking
  assert.deepEqual(body.text.format, { type: 'json_schema', name: 'result', schema: SCHEMA, strict: true });
  assert.deepEqual(body.input, [
    { role: 'developer', content: [{ type: 'input_text', text: 'Be exact.' }] },
    { role: 'user', content: [
      { type: 'input_text', text: 'Hello' }, { type: 'input_image', image_url: `data:image/png;base64,${PIXELS_AS_TEXT}` },
    ] },
  ]);
});

test('Anthropic request', async () => {
  reply(ANSWERS.anthropic('{}'));
  await run('anthropic', { image: new Blob([PIXELS]), model: 'claude-opus-5-6' });
  const [{ url, headers }] = sent;
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(headers['anthropic-version'], '2026-10-21');
  assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.match(headers['anthropic-beta'], /server-side-fallback/);
  const body = bodyOf();
  assert.equal(body.fallbacks, 'default');
  assert.deepEqual(body.output_config, { format: { type: 'json_schema', schema: SCHEMA } });
  assert.deepEqual(body.system, [{ type: 'text', text: 'Be exact.' }]);
  assert.deepEqual(body.messages[0].content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PIXELS_AS_TEXT } }, { type: 'text', text: 'Hello' },
  ]);

  reply(ANSWERS.anthropic('{}'));
  await run('anthropic', { model: 'claude-haiku-5-5' });
  assert.ok(!('fallbacks' in bodyOf(1)) && !('anthropic-beta' in sent[1].headers));
});

test('OpenRouter request', async () => {
  reply(ANSWERS.openrouter('<think>{"risk": "high"}</think>{"risk": "low"}'));
  const { answer } = await run('openrouter', { image: new Blob([PIXELS]) });
  assert.deepEqual(answer, { risk: 'low' });
  assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  const body = bodyOf();
  assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'result', schema: SCHEMA, strict: true } });
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'Be exact.' },
    { role: 'user', content: [
      { type: 'text', text: 'Hello' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${PIXELS_AS_TEXT}` } },
    ] },
  ]);
});

test('only the instructions are kept for the next check, never the content', async () => {
  const long = 'Be exact. '.repeat(500);
  const marksFor = async (id, model, instructions = long) => {
    sent = [];
    reply(ANSWERS[id]('{}'));
    await run(id, { model, instructions });
    const body = bodyOf();
    const [first, ...others] = body.system ? [body.system[0], body.messages] : [
      (body.input ?? body.messages)[0].content[0], (body.input ?? body.messages)[1],
    ];
    assert.doesNotMatch(JSON.stringify(others), /cache/);
    return { mark: first.cache_control?.type ?? first.prompt_cache_breakpoint?.mode, mode: body.prompt_cache_options?.mode };
  };
  const kept = { mark: 'explicit', mode: 'explicit' };
  for (const model of ['gpt-6.2-sol', 'gpt-6-luna', 'gpt-5.6', 'gpt-5.10']) assert.deepEqual(await marksFor('openai', model), kept);
  assert.deepEqual(await marksFor('openrouter', 'openai/gpt-6.2-sol'), kept);
  // These reject the marks, and keep the instructions without being asked.
  const none = { mark: undefined, mode: undefined };
  for (const model of ['gpt-5.5', 'gpt-5', 'gpt-4o', 'o3']) assert.deepEqual(await marksFor('openai', model), none);
  assert.deepEqual(await marksFor('openrouter', 'mistralai/mistral-large'), none);

  const claude = { mark: 'ephemeral', mode: undefined };
  assert.deepEqual(await marksFor('anthropic', 'claude-opus-5-6'), claude);
  assert.deepEqual(await marksFor('openrouter', 'anthropic/claude-opus-5.6'), claude);
  assert.deepEqual(await marksFor('anthropic', 'claude-opus-5-6', 'Short.'), none);
});

test('a cost is only given when it is known for every call', async () => {
  const without = usage => ({ ...ANSWERS.openrouter('{}'), usage });
  for (const [answer, cost] of [[without(undefined), null], [without({ cost: 0.1, is_byok: true }), null], [without({ cost: 0 }), 0]]) {
    reply(answer);
    assert.equal((await run('openrouter')).usage.cost_usd, cost);
  }
});

test('the cost of Claude is worked out from its prices, for the model that answered', async () => {
  reply({ ...ANSWERS.anthropic('{}'), model: 'claude-opus-5-6' });
  const { usage } = await run('anthropic');
  assert.ok(Math.abs(usage.cost_usd - (20 * 4 + 7 * 20 + 60 * 0.2 + 10 * 5) / 1e6) < 1e-12);
});

test('the format can go into the instructions from the start', async () => {
  reply(ANSWERS.openai('{"risk": "low"}'));
  assert.deepEqual((await run('openai', { inWords: true })).answer, { risk: 'low' });
  assert.ok(!('text' in bodyOf()) && sent[0].body.includes('JSON schema'));
});

test('an answer that is not JSON can be kept instead of asking again', async () => {
  reply(ANSWERS.openai('A photo of a dog.'));
  const { answer, text, usage } = await run('openai', { keepText: true });
  assert.deepEqual([answer, text, usage.calls], [null, 'A photo of a dog.', 1]);
});

// ── Failures ──

const UNUSABLE = [
  ['openai', { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }, 'refused'],
  ['openai', { status: 'incomplete', incomplete_details: { reason: 'content_filter' } }, 'refused'],
  ['openai', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }, 'truncated'],
  ['openai', { status: 'failed', error: { code: 'server_error', message: 'echo' } }, 'provider_unavailable'],
  ['anthropic', { stop_reason: 'refusal', content: [] }, 'refused'],
  ['anthropic', { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] }, 'truncated'],
  ['openrouter', { choices: [{ finish_reason: 'content_filter', message: {} }] }, 'refused'],
  ['openrouter', { choices: [{ finish_reason: 'length', message: { content: '{' } }] }, 'truncated'],
  ['openrouter', { error: { code: 402, message: 'echo' } }, 'no_credit'],
  ['openrouter', { choices: [{ error: { code: 'odd' }, message: { content: '{}' } }] }, 'provider_unavailable'],
  ['openrouter', { choices: [{ finish_reason: 'error', message: { content: '{}' } }] }, 'provider_unavailable'],
];

test('unusable answers are clear errors', async () => {
  for (const [id, answer, code] of UNUSABLE) {
    reply(answer);
    assert.equal((await failure(run(id))).code, code, `${id} ${JSON.stringify(answer)}`);
  }
});

test('Claude says when it could not keep to the format, and is asked once more without it', async () => {
  reply({ stop_reason: 'schema_enforcement_failed', content: [{ type: 'text', text: '{"risk": "wrong"}' }] });
  reply(ANSWERS.anthropic('{"risk": "low"}'));
  assert.deepEqual((await run('anthropic')).answer, { risk: 'low' });
  assert.ok(!('output_config' in bodyOf(1)));
});

const ERRORS = [
  [401, { message: `Incorrect API key provided: ${KEY}` }, 'invalid_key', /Check it in Settings/],
  [403, { message: 'no access' }, 'invalid_key', /Check its permissions/],
  [402, { message: 'pay' }, 'no_credit', /Add credit/],
  [429, { code: 'insufficient_quota' }, 'no_credit', /Add credit/],
  [429, { code: 'project_spend_limit_exceeded' }, 'no_credit', /raise the limit/],
  [400, { message: 'Your credit balance is too low' }, 'no_credit', /Add credit/],
  [400, { message: 'You have reached your specified API usage limits.' }, 'no_credit', /raise the limit/],
  [403, { metadata: { limit_source: 'openrouter_key_limit' } }, 'no_credit', /raise the limit/],
  [402, { metadata: { limit_source: 'openrouter_in_flight_budget' } }, 'rate_limited', /Try again in a minute/],
  [401, { message: 'CORS requests are not allowed for this Organization' }, 'browser_blocked', /another provider/],
  [403, { metadata: { reasons: ['echo'], flagged_input: 'echo' } }, 'refused', /another model/],
  [404, { message: 'not here' }, 'model_not_found', /Pick another one/],
  [413, { message: 'big' }, 'unsupported', /shorter/],
  [408, {}, 'timeout', /Try again/],
  [404, { message: 'No endpoints found matching your data policy' }, 'model_not_found', /privacy settings at/],
  [429, { message: 'slow down' }, 'rate_limited', /Try again in a minute/],
  [500, { message: 'oops' }, 'provider_unavailable', /Try again later/],
  [529, { type: 'overloaded_error' }, 'provider_unavailable', /Try again later/],
  [418, {}, 'provider_unavailable', /Try again later/],
];

test('errors have a stable code, say what to do and never quote the provider', async () => {
  for (const [status, error, code, advice] of ERRORS) {
    const times = status >= 500 || code === 'rate_limited' ? 2 : 1;
    for (let i = 0; i < times; i++) reply({ error: { ...error, echo: KEY } }, { status, headers: { 'Retry-After': '0' } });
    const e = await failure(run('openai'));
    assert.deepEqual([e.code, e.status], [code, status]);
    assert.match(e.message, advice);
  }
});

test('a busy provider is asked once more', async () => {
  reply({}, { status: 529, headers: { 'Retry-After': '0' } });
  reply(ANSWERS.openai('{"risk": "low"}'));
  assert.deepEqual((await run('openai')).answer, { risk: 'low' });
});

test('pointless retries are skipped', async () => {
  for (const [status, headers] of [[429, { 'Retry-After': '300' }], [500, { 'x-should-retry': 'false' }], [401, {}]]) {
    sent = [];
    reply({}, { status, headers });
    const error = await failure(run('openai'));
    assert.equal(sent.length, 1);
    if (headers['Retry-After']) assert.match(error.message, /wait 300 seconds/);
  }
});

test('OpenRouter says when there are free requests again', async () => {
  for (const [seconds, message] of [[45, /asks you to wait 4[45] seconds/], [3 * 3600, /used all of today\u2019s free requests.*new ones at \d\d:\d\d/]]) {
    sent = [];
    reply({}, { status: 429, headers: { 'X-RateLimit-Reset': String(Date.now() + seconds * 1000) } });
    const error = await failure(run('openrouter'));
    assert.equal(error.code, 'rate_limited');
    assert.match(error.message, message);
    assert.equal(sent.length, 1);
  }
});

test('an answer that is not JSON is a clear error', async () => {
  reply('<html>echo</html>');
  assert.match((await failure(run('openai'))).message, /not JSON\. Try again/);
});

test('a lost connection says to check it', async () => {
  reply(new TypeError(`echo ${KEY}`));
  const error = await failure(run('openai'));
  assert.equal(error.code, 'provider_unavailable');
  assert.match(error.message, /Check your internet connection/);
});

/** A provider that never answers, but stops when it is told to. */
const silence = (url, { signal }) => new Promise((_, reject) => {
  sent.push({ url });
  signal.addEventListener('abort', () => reject(signal.reason));
});

test('a provider that never answers is given up on, and the call is counted because it may be billed', async () => {
  globalThis.fetch = silence;
  const awake = setTimeout(() => {}, 5000); // the timer inside doesn't keep Node running
  const error = await failure(run('openai', { timeoutMs: 20 }));
  clearTimeout(awake);
  assert.equal(error.code, 'timeout');
  assert.equal(error.usage.calls, 1);
  assert.equal(sent.length, 1);
});

test('a call can be cancelled before it starts, during the answer and before a retry', async () => {
  const cancelled = { name: 'AbortError' };
  await assert.rejects(run('openai', { signal: AbortSignal.abort() }), cancelled);
  assert.equal(sent.length, 0);

  const soon = () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20);
    return stop.signal;
  };
  reply({}, { status: 500, headers: { 'Retry-After': '15' } });
  await assert.rejects(run('openai', { signal: soon() }), cancelled);
  assert.equal(sent.length, 1);

  globalThis.fetch = silence;
  await assert.rejects(run('openai', { signal: soon() }), cancelled);
});

test('nothing is sent without a usable provider, key and model', async () => {
  for (const [options, code] of [
    [{ provider: 'constructor' }, 'bad_request'], [{ key: '' }, 'not_configured'], [{ key: 'two words' }, 'invalid_key'],
    [{ key: 'k\u00e9y' }, 'invalid_key'], [{ model: '' }, 'not_configured'], [{ model: '<b>' }, 'bad_request'],
  ]) {
    assert.equal((await failure(run('openai', options))).code, code);
  }
  assert.equal(sent.length, 0);
});

// ── Models ──

test('lists the models that can chat, by name', async () => {
  const ids = ['gpt-b', 'gpt-a', 'whisper-1', 'text-embedding-3', '<img src=x>', 7];
  reply({ data: [...ids.map(id => ({ id })), null] });
  assert.deepEqual(await listModels({ provider: 'openai', key: KEY }), [{ id: 'gpt-a', name: 'gpt-a' }, { id: 'gpt-b', name: 'gpt-b' }]);
  assert.deepEqual([sent[0].method, sent[0].url, sent[0].body], ['GET', 'https://api.openai.com/v1/models', undefined]);

  reply({ data: [{ id: 'claude-x', display_name: 'Claude X' }] });
  assert.deepEqual(await listModels({ provider: 'anthropic', key: KEY }), [{ id: 'claude-x', name: 'Claude X' }]);
});

test('OpenRouter checks the key first, because its list of models is public', async () => {
  reply({ error: { message: 'echo' } }, { status: 401 });
  assert.equal((await failure(listModels({ provider: 'openrouter', key: KEY }))).code, 'invalid_key');
  assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/key');

  reply({ data: {} });
  reply({ data: [{ id: 'openai/gpt-x' }, { id: 'openai/gpt-x:batch' }] });
  assert.deepEqual(await listModels({ provider: 'openrouter', key: KEY }), [{ id: 'openai/gpt-x', name: 'openai/gpt-x' }]);
});
