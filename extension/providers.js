// Calls an AI provider straight from the extension, with the reader's own key. The backend does this in
// backend/providers. It keeps nothing: the key goes into one request header and nowhere else.
import { costOf } from './prices.js';

// Long, because reasoning models can think for a while before they answer.
const TIMEOUT_MS = 180_000;
const RETRY_S = 2;
const MAX_RETRY_S = 20;
const LONG_WAIT_S = 600; // only the daily limit of OpenRouter's free models takes longer than this
// Half for the answer and half for thinking, which counts too.
const MAX_TOKENS = 16_000;

const KEY = /^[!-~]{1,1000}$/;
const MODEL = /^[\w.:/@+~-]{1,200}$/;

/** A call that failed. `message` is written for the reader and says what to do. It never quotes the provider. */
export class ProviderError extends Error {
  /** status: what the provider answered, if it did. */
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = status;
    this.usage = null; // see ask()
  }
}

// ── Providers ──

const list = value => (Array.isArray(value) ? value : []);
const join = blocks => blocks.map(block => (typeof block.text === 'string' ? block.text : '')).join('');
const last = (events, find) => events.reduce((found, event) => find(event) ?? found, undefined);
const dataUrl = ({ type, data }) => `data:${type};base64,${data}`;

/**
 * Instructions are the same for every check, so providers can keep them and charge less when they come again. Storing
 * them costs 25% extra once, on Claude and on GPT-5.6 and later. That is not worth it for the short ones, which are used
 * once per image, and never for the content, so only the end of the instructions is marked.
 */
const isWorthKeeping = instructions => instructions.length >= 4000;

/** Whether this GPT model takes marks. Older ones keep what they like for free, and reject them. */
function takesMarks(model) {
  const [, major, minor = 0] = /^(?:openai\/)?gpt-(\d+)(?:\.(\d+))?/.exec(model) ?? [];
  return major > 5 || (major === '5' && minor >= 6);
}

const MARK = { prompt_cache_breakpoint: { mode: 'explicit' } };
const ONLY_MARKED = { prompt_cache_options: { mode: 'explicit' } };

const OPENAI = {
  name: 'OpenAI',
  url: 'https://api.openai.com/v1',
  modelsPath: '/models',
  headers: key => ({ Authorization: `Bearer ${key}` }),
  question: ({ model, instructions, text, image, schema }) => ({
    path: '/responses',
    body: {
      model,
      input: [
        // Not in the `instructions` field: GPT-6.2 and later never keep what is in there.
        { role: 'developer', content: [{ type: 'input_text', text: instructions, ...(takesMarks(model) && MARK) }] },
        { role: 'user', content: [
          { type: 'input_text', text }, ...(image ? [{ type: 'input_image', image_url: dataUrl(image) }] : []),
        ] },
      ],
      ...(takesMarks(model) ? ONLY_MARKED : { prompt_cache_key: 'realiserisk' }),
      max_output_tokens: MAX_TOKENS,
      store: false,
      stream: true,
      ...(schema && { text: { format: { type: 'json_schema', name: 'result', schema, strict: true } } }),
    },
  }),
  /** The last event has the whole answer. */
  gather: events => last(events, ({ type, response }) => (type === 'error' ? { status: 'failed' }
    : ['response.completed', 'response.incomplete', 'response.failed'].includes(type) ? response : undefined)),
  read(data) {
    const blocks = list(data.output).filter(item => item?.type === 'message').flatMap(item => list(item.content));
    const reason = data.incomplete_details?.reason;
    return {
      text: join(blocks.filter(block => block?.type === 'output_text')),
      error: data.status === 'failed' && { status: 500 },
      isCut: reason === 'max_output_tokens',
      isRefused: reason === 'content_filter' || blocks.some(block => block?.type === 'refusal'),
    };
  },
};

// On these models a safety refusal can be answered by another Claude model instead (billed to the same key).
const WITH_FALLBACK = [
  'claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5', 'claude-mythos-5-2', 'claude-mythos-5-1',
  'claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5',
];

const ANTHROPIC_ERRORS = { overloaded_error: 529, rate_limit_error: 429, billing_error: 402, timeout_error: 504 };

const ANTHROPIC = {
  name: 'Claude (Anthropic)',
  url: 'https://api.anthropic.com/v1',
  modelsPath: '/models?limit=1000',
  headers: key => ({
    Authorization: `Bearer ${key}`,
    'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true', // without it, Chrome is not allowed to read the answer
  }),
  question: ({ model, instructions, text, image, schema }) => ({
    path: '/messages',
    headers: WITH_FALLBACK.includes(model) ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {},
    // No temperature (rejected), and thinking stays at the model's own default.
    body: {
      model,
      max_tokens: MAX_TOKENS,
      stream: true,
      system: [{ type: 'text', text: instructions, ...(isWorthKeeping(instructions) && { cache_control: { type: 'ephemeral' } }) }],
      messages: [{ role: 'user', content: [
        ...(image ? [{ type: 'image', source: { type: 'base64', media_type: image.type, data: image.data } }] : []),
        { type: 'text', text },
      ] }],
      ...(schema && { output_config: { format: { type: 'json_schema', schema } } }),
      ...(WITH_FALLBACK.includes(model) && { fallbacks: 'default' }),
    },
  }),
  gather(events) {
    const { error } = events.find(({ type }) => type === 'error') ?? {};
    if (error) return { error };
    const message = { content: [] };
    let isWhole = false;
    for (const { type, message: start, index, content_block: block, delta, usage } of events) {
      if (type === 'message_start') Object.assign(message, { model: start.model, usage: start.usage });
      if (type === 'content_block_start') {
        message.content[index] = { ...block };
        if (block.type === 'fallback') message.model = block.to.model;
      }
      if (type === 'content_block_delta' && delta.type === 'text_delta') message.content[index].text += delta.text;
      if (type === 'message_delta') {
        message.stop_reason = delta.stop_reason;
        message.usage = { ...message.usage, ...usage }; // totals, not what was added
      }
      if (type === 'message_stop') isWhole = true;
    }
    return isWhole ? message : undefined;
  },
  read(data) {
    const stop = data.stop_reason;
    return {
      text: join(list(data.content).filter(block => block?.type === 'text').slice(-1)),
      error: data.error && { status: ANTHROPIC_ERRORS[data.error.type] ?? 500, body: data.error },
      isCut: stop === 'max_tokens',
      isRefused: stop === 'refusal',
      isBroken: stop === 'schema_enforcement_failed',
    };
  },
};

const OPENROUTER = {
  name: 'OpenRouter',
  url: 'https://openrouter.ai/api/v1',
  modelsPath: '/models',
  keyPath: '/key', // the list of models is public, so it says nothing about the key
  headers: key => ({ Authorization: `Bearer ${key}` }),
  question({ model, instructions, text, image, schema }) {
    const mark = takesMarks(model) ? MARK
      : /^~?anthropic\//.test(model) && isWorthKeeping(instructions) && { cache_control: { type: 'ephemeral' } };
    return {
      path: '/chat/completions',
      body: {
        model,
        messages: [
          { role: 'system', content: mark ? [{ type: 'text', text: instructions, ...mark }] : instructions },
          { role: 'user', content: image
            ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: dataUrl(image) } }] : text },
        ],
        ...(takesMarks(model) && ONLY_MARKED),
        session_id: 'realiserisk', // sends every check to the same company, which has the instructions already
        max_tokens: MAX_TOKENS,
        stream: true,
        ...(schema && { response_format: { type: 'json_schema', json_schema: { name: 'result', schema, strict: true } } }),
      },
    };
  },
  gather(events) {
    const choices = events.map(({ choices: [choice] = [] }) => choice).filter(Boolean);
    const written = name => choices.map(({ delta }) => delta?.[name] ?? '').join('');
    const error = last(events, event => event.error);
    const reason = last(choices, choice => choice.finish_reason ?? undefined);
    return error || reason ? {
      error,
      model: last(events, event => event.model),
      usage: last(events, event => event.usage ?? undefined),
      choices: [{ finish_reason: reason, message: { content: written('content'), refusal: written('refusal') } }],
    } : undefined;
  },
  read(data) {
    const choice = list(data.choices)[0] ?? {};
    const reason = choice.finish_reason;
    // A failure can come inside an answer that looks fine from the outside.
    const error = data.error ?? choice.error ?? (reason === 'error' && {});
    return {
      text: typeof choice.message?.content === 'string' ? choice.message.content.replace(/^\s*<think>.*?<\/think>/s, '') : '',
      error: error && { status: error.code >= 400 ? error.code : 502, body: error },
      isCut: reason === 'length',
      isRefused: reason === 'content_filter' || Boolean(choice.message?.refusal),
    };
  },
};

/**
 * Answers come in pieces, because that is what lets Stop end them: OpenRouter only stops, and stops charging, when it can
 * see that nobody is reading any more. `gather` puts the pieces together to what `read` takes, or gives nothing when the
 * end is missing.
 */
const PROVIDERS = { openrouter: OPENROUTER, openai: OPENAI, anthropic: ANTHROPIC };

// ── Errors ──

const NO_CREDIT = [
  'insufficient_quota', 'credit_balance', 'credit balance', 'spend_limit', 'usage_limit_exceeded', 'billing_error',
  'insufficient balance', 'api usage limits', 'openrouter_key_limit', 'openrouter_guardrail_budget', 'openrouter_workspace_budget',
];
const BAD_KEY = ['invalid_api_key', 'incorrect api key', 'invalid api key'];
const NO_MODEL = ['model_not_found', 'unknown model', 'invalid model', 'not a valid model'];
const BLOCKED = ['moderation', 'content_policy', 'flagged', 'request blocked'];

const refused = (name, status) =>
  new ProviderError('refused', `${name} declined to analyze this content. Try another model in Settings.`, status);
const timedOut = (name, status) => new ProviderError('timeout', `${name} took too long to answer. Try again.`, status);

/** Turn a provider's error into a stable code and our own words. `body` is searched but never quoted: it can contain a key. */
function errorFor(name, status, body, hasImage) {
  const text = (JSON.stringify(body) ?? '').toLowerCase();
  const has = markers => markers.some(marker => text.includes(marker));
  const error = (code, message) => new ProviderError(code, message, status);

  // OpenRouter: other checks that are still running have reserved the credit. It comes back when they end.
  if (status === 402 && text.includes('in_flight_budget')) {
    return error('rate_limited', `${name} is still settling your last checks. Try again in a minute.`);
  }
  if (status === 402 || (status < 500 && has(NO_CREDIT))) {
    return error('no_credit', `Your ${name} account is out of credit or has reached its spending limit. `
      + 'Add credit or raise the limit on the provider\'s website, then try again.');
  }
  if (status === 401 && text.includes('cors requests are not allowed')) {
    return error('browser_blocked', `Your organization at ${name} does not allow calls from a browser. `
      + 'Use a key from another organization, or pick another provider in Settings.');
  }
  if (status === 401 || ([400, 403].includes(status) && has(BAD_KEY))) {
    return error('invalid_key', `${name} did not accept this API key. Check it in Settings.`);
  }
  if (status === 403 && has(BLOCKED)) return refused(name, status);
  if (status === 403) {
    return error('invalid_key', `This API key is not allowed to do that on ${name}. Check its permissions and region.`);
  }
  if (status === 404 && text.includes('data policy')) {
    return error('model_not_found', `Your privacy settings at ${name} rule out every company that runs this model. `
      + 'Change them on its website, or pick another model in Settings.');
  }
  if (status === 404 || ([400, 422].includes(status) && has(NO_MODEL))) {
    return error('model_not_found', `${name} does not offer this model to your key. Pick another one in Settings.`);
  }
  if (status === 429 || (status === 413 && text.includes('rate_limit'))) {
    return error('rate_limited', `${name} is limiting how much this key can do right now. Try again in a minute.`);
  }
  if (status === 413) return error('unsupported', `This content is too large for ${name}. Try something shorter or smaller.`);
  if (status === 408 || status === 504) return timedOut(name, status);
  if (status >= 500) return error('provider_unavailable', `${name} is having problems right now. Try again later.`);
  if (hasImage && [400, 415, 422].includes(status)) {
    return error('unsupported', `${name} could not read this image. Pick a model that accepts images in Settings.`);
  }
  if (status === 400 || status === 422) {
    return error('bad_request', `${name} rejected the request. Try another model in Settings.`);
  }
  return error('provider_unavailable', `${name} sent an unexpected answer (HTTP ${status}). Try again later.`);
}

// ── Requests ──

/** Waits, and fails at once when `signal` says to stop. */
export const pause = (ms, signal) => new Promise((resolve, reject) => {
  signal?.throwIfAborted();
  const stop = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };
  const timer = setTimeout(() => {
    signal?.removeEventListener('abort', stop);
    resolve();
  }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/** What `promise` gives, or an error as soon as `signal` says to stop. */
export const untilAborted = (promise, signal) => new Promise((resolve, reject) => {
  const stop = () => reject(signal.reason);
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop, { once: true });
  promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
});

const parse = text => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** The events of an answer that came in pieces. Other lines only keep the connection open. */
const eventsIn = text => text.split('\n').filter(line => line.startsWith('data:')).map(line => parse(line.slice(5)))
  .filter(event => event && typeof event === 'object');

async function fetchJson(provider, key, { path, headers, body }, { signal, timeoutMs = TIMEOUT_MS }) {
  const timer = AbortSignal.timeout(timeoutMs);
  const stopping = signal ? AbortSignal.any([signal, timer]) : timer;
  stopping.throwIfAborted();
  const connection = new AbortController();
  let res;
  let text;
  try {
    const response = fetch(provider.url + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...provider.headers(key), ...headers, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: connection.signal,
      redirect: 'error', // so a key only ever goes to the host it was meant for
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    // For an extension, Chrome only hangs up on an answer that has begun. Before that it lets the request go on unseen,
    // and the provider would write and charge for all of it.
    stopping.addEventListener('abort', () => response.then(() => connection.abort(), () => {}), { once: true });
    res = await untilAborted(response, stopping);
    text = await untilAborted(res.text(), stopping);
  } catch {
    signal?.throwIfAborted();
    throw timer.aborted ? timedOut(provider.name) : new ProviderError(
      'provider_unavailable', `Could not connect to ${provider.name}. Check your internet connection, then try again.`,
    );
  }
  if (!res.headers.get('content-type')?.startsWith('text/event-stream')) return { res, data: parse(text) };
  try {
    const data = provider.gather(eventsIn(text));
    if (data) return { res, data };
  } catch {
    // events that don't fit together
  }
  throw new ProviderError('provider_unavailable', `${provider.name} stopped before its answer was complete. Try again.`, res.status);
}

/** OpenAI only sends pieces of its newest models' answers to organizations that showed who they are. */
const mayNotStream = data => data?.error?.param === 'stream' || /verified to stream/i.test(data?.error?.message);

/** Send a request and return the JSON object. Tries once more when the provider is busy. */
async function send(provider, key, request, options) {
  for (let isRetry = false; ; isRetry = true) {
    let { res, data } = await fetchJson(provider, key, request, options);
    if (res.status === 400 && request.body?.stream && mayNotStream(data)) {
      const { stream, ...body } = request.body;
      request = { ...request, body };
      ({ res, data } = await fetchJson(provider, key, request, options));
    }
    if (res.ok) {
      if (data && typeof data === 'object') return data;
      throw new ProviderError('provider_unavailable',
        `${provider.name} sent an answer that is not JSON. Try again, or pick another model in Settings.`, res.status);
    }
    const failure = errorFor(provider.name, res.status, data, options.hasImage);
    const isBusy = res.status >= 500 || (failure.code === 'rate_limited' && res.status !== 413);
    // OpenAI doesn't let browsers read these two headers.
    if (isRetry || !isBusy || res.headers.get('x-should-retry') === 'false') throw failure;
    const asked = Number.parseFloat(res.headers.get('retry-after'));
    const free = Number(res.headers.get('x-ratelimit-reset')); // from OpenRouter for its free models, in milliseconds
    const untilFree = (free - Date.now()) / 1000;
    const seconds = asked >= 0 ? asked : untilFree > 0 ? untilFree : RETRY_S;
    if (seconds > MAX_RETRY_S) {
      if (failure.code === 'rate_limited') {
        failure.message = seconds === untilFree && seconds > LONG_WAIT_S
          ? `You have used all of today\u2019s free requests on ${provider.name}. There are new ones at `
            + `${new Date(free).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Until then, pick a paid model in Settings.`
          : `${provider.name} asks you to wait ${Math.round(seconds)} seconds before trying again.`;
      }
      throw failure;
    }
    await pause(seconds * 1000, options.signal);
  }
}

function providerFor(id, key) {
  if (!Object.hasOwn(PROVIDERS, id)) throw new ProviderError('bad_request', 'Unknown AI provider. Pick one in Settings.');
  const provider = PROVIDERS[id];
  if (!key) throw new ProviderError('not_configured', `Add an API key for ${provider.name} in Settings.`);
  if (!KEY.test(key)) {
    throw new ProviderError('invalid_key', 'This API key contains characters that can\'t be right. Paste it again.');
  }
  return provider;
}

// ── Answers ──

/** The JSON object in a reply, or null. Text around it is ignored, because another try costs money. */
const readJson = text => parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));

function readAnswer(provider, data, hasImage, keepText) {
  const { name } = provider;
  const { text, error, isCut, isRefused, isBroken } = provider.read(data);
  if (error) throw errorFor(name, error.status, error.body, hasImage);
  if (isRefused) throw refused(name);
  if (isCut) throw new ProviderError('truncated', `The answer from ${name} was cut off. Try a shorter text.`);
  if (!isBroken && !text.trim()) throw new ProviderError('empty', `${name} sent an empty answer. Try again or pick another model.`);
  const answer = isBroken ? null : readJson(text);
  if (!answer && (isBroken || !keepText)) {
    throw new ProviderError('bad_answer', `${name} did not answer in the way we need. Try again, or pick another model in Settings.`);
  }
  return { answer, text };
}

/** For models without structured answers: describe the JSON in the instructions instead. */
const withSchema = (instructions, schema) => `${instructions}\n\nReply with one JSON object only, no other text. `
  + `It must match this JSON schema:\n${JSON.stringify(schema)}`;

/**
 * Adds up what calls used, under the names of the backend's `usage`. stored_tokens: part of input_tokens, and dearer.
 * cost_usd: OpenRouter says what a call cost, and prices.js knows it for Claude. It is null when it is not known for every call.
 */
function counter(provider) {
  const used = { calls: 0, input_tokens: 0, reused_tokens: 0, stored_tokens: 0, output_tokens: 0, cost_usd: 0 };
  const first = (...values) => values.find(value => value > 0 && Number.isFinite(value)) ?? 0;
  return {
    used,
    /** Without `usage`: a call that may have been billed, but we were not told what it used. */
    add(usage, model) {
      const { input_tokens_details: a, prompt_tokens_details: b, is_byok: isOwnKey } = usage ?? {};
      // Claude counts reused and stored tokens apart from the others. The others include them.
      const [reused, stored] = [first(usage?.cache_read_input_tokens), first(usage?.cache_creation_input_tokens)];
      used.calls += 1;
      used.input_tokens += first(usage?.input_tokens, usage?.prompt_tokens) + reused + stored;
      used.reused_tokens += reused || first(a?.cached_tokens, b?.cached_tokens);
      used.stored_tokens += stored || first(a?.cache_write_tokens, b?.cache_write_tokens);
      used.output_tokens += first(usage?.output_tokens, usage?.completion_tokens);
      // With a key of their own at the company behind OpenRouter, people pay most of it there.
      const cost = provider === ANTHROPIC && usage ? costOf(model, usage) : usage?.cost;
      const isKnown = cost !== null && cost >= 0 && Number.isFinite(cost) && !isOwnKey;
      used.cost_usd = isKnown && used.cost_usd !== null ? used.cost_usd + cost : null;
    },
  };
}

/** What a request needs of an image: its type, which the name of a file can get wrong, and the data as text. */
async function readImage(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let data = '';
  for (let at = 0; at < bytes.length; at += 0x8000) data += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  const type = data.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : /^GIF8[79]a/.test(data) ? 'image/gif'
      : data.startsWith('RIFF') && data.startsWith('WEBP', 8) ? 'image/webp'
        : data.startsWith('\xff\xd8') ? 'image/jpeg' : '';
  if (!type) {
    throw new ProviderError('vision_failed', 'AI models can\'t read this kind of image file. '
      + 'Save it as a JPEG or PNG, then try again.');
  }
  return { type, data: btoa(data) };
}

/**
 * Ask a model one thing and get JSON back.
 *
 * provider: openrouter, openai or anthropic. model: its name there. instructions: the fixed part, the same for every check.
 * text: the rest. image: a Blob or File, if there is one.
 * schema: the format of the answer, in the strict form that backend/providers/schema.py makes: every property required,
 * no extra ones, no $ref. The answer still has to be checked, since not every model follows it.
 * inWords: describe the format in the instructions from the start, for a model that did not keep to it before.
 * keepText: when the answer is not JSON, give it back as { answer: null, text } instead of asking once more.
 * signal: stops the call, with an AbortError. The provider sees that too, but may charge for what it had written, or for all
 * of it: https://openrouter.ai/docs/api/reference/streaming.md lists the companies that go on anyway.
 *
 * Call this from a page of the extension: Chrome stops the background worker when an answer takes over 30 seconds.
 *
 * Returns { answer, text, model, usage }: `text` is the answer as it was written, and `model` is the one that answered.
 * Throws a ProviderError with a `usage` of its own, because a useless answer costs money too.
 */
export async function ask({
  provider: id, key, model, instructions, text, image, schema, inWords = false, keepText = false, signal, timeoutMs,
}) {
  const provider = providerFor(id, key);
  if (!model) throw new ProviderError('not_configured', `Pick a model for ${provider.name} in Settings.`);
  if (!MODEL.test(model)) throw new ProviderError('bad_request', 'This model name contains characters that are not allowed.');

  const hasImage = Boolean(image);
  const question = { model, instructions, text, image: hasImage && await readImage(image) };
  const count = counter(provider);
  const attempt = async format => {
    const request = provider.question({ ...question, ...format });
    const data = await send(provider, key, request, { signal, timeoutMs, hasImage });
    const answeredBy = typeof data.model === 'string' ? data.model : model;
    count.add(data.usage, answeredBy);
    return { ...readAnswer(provider, data, hasImage, keepText), model: answeredBy, usage: count.used };
  };
  try {
    try {
      if (!inWords) return await attempt({ schema });
    } catch (e) {
      // Older or smaller models may not know structured answers. They reject the request, or answer in their own way.
      if (!['bad_request', 'unsupported', 'bad_answer'].includes(e.code) || e.status === 413) throw e;
    }
    return await attempt({ instructions: withSchema(instructions, schema) });
  } catch (e) {
    if (e instanceof ProviderError) {
      // The provider may have finished the answer, or a part of it, and charged for that.
      if (e.code === 'timeout' || e.status === 200) count.add();
      e.usage = count.used;
    }
    throw e;
  }
}

const NOT_CHAT = new RegExp('embed|whisper|transcri|tts|speech|voice|audio|realtime|live|image|imagine|dall-e|video|sora|veo|'
  + 'moderation|guard|orpheus|ocr|babbage|davinci|instruct-0914|gpt-3\\.5-turbo-instruct|:batch$', 'i');

/** Models this key can use, as [{ id, name }]. Costs nothing, and fails when the key is wrong. The names are not ours. */
export async function listModels({ provider: id, key, signal, timeoutMs }) {
  const provider = providerFor(id, key);
  const get = path => send(provider, key, { path }, { signal, timeoutMs });
  if (provider.keyPath) await get(provider.keyPath);
  const { data } = await get(provider.modelsPath);
  return list(data)
    .filter(model => typeof model?.id === 'string' && MODEL.test(model.id) && !NOT_CHAT.test(model.id))
    .map(({ id: model, display_name: name }) => ({ id: model, name: typeof name === 'string' && name ? name : model }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
