// Calls to the AI providers straight from the extension. Chrome decides what an extension may send and read, so this runs
// in the real extension, as it ships and without permission for these sites. So do the files of the analysis.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { test as base, expect } from './fixtures.mjs';
import { startProviders } from './providers_stand_in.mjs';
import { IMAGE, KEYS } from './steps.mjs';

const EXTENSION = fileURLToPath(new URL('../../extension', import.meta.url));
const HOSTS = { openrouter: 'openrouter.ai', openai: 'api.openai.com', anthropic: 'api.anthropic.com' };

const test = base.extend({
  providers: async ({}, use) => {
    const providers = await startProviders();
    await use(providers);
    await providers.stop();
  },

  /** A new browser profile that reaches the stand-in under the names of the providers, and nothing else. No backend. */
  context: async ({ providers }, use) => {
    const rules = [...Object.values(HOSTS).map(host => `MAP ${host}:443 127.0.0.1:${providers.port}`), 'MAP * ~NOTFOUND'];
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        `--host-resolver-rules=${rules.join(', ')}`, '--ignore-certificate-errors',
        `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`,
      ],
    });
    await use(context);
    await context.close();
  },

  /** Calls a function of a file of the extension on one of its pages. Returns what it gives back, or { error }. */
  call: async ({ context, page }, use) => {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const start = await worker.evaluate(() => {
      const { action, side_panel: panel } = chrome.runtime.getManifest();
      return chrome.runtime.getURL(action?.default_popup ?? panel.default_path);
    });
    await page.goto(start);
    await use((name, options, file = 'providers.js') => page.evaluate(async ([fn, { image, stopAfter, ...rest }, from]) => {
      const module = await import(chrome.runtime.getURL(from));
      const stop = new AbortController();
      if (stopAfter) setTimeout(() => stop.abort(), stopAfter);
      const picture = image && new File([Uint8Array.from(atob(image), char => char.charCodeAt(0))], 'image.png');
      try {
        return await module[fn]({ ...rest, image: picture, signal: stop.signal });
      } catch (e) {
        return { error: { name: e.name, code: e.code, message: e.message, usage: e.usage } };
      }
    }, [name, options, file]));
  },
});
test.skip(({ app }) => app !== 'extension', 'Only the extension calls providers itself');

const question = (provider, key) => ({
  provider, key, model: provider === 'anthropic' ? 'claude-opus-5-6' : 'stand-in', instructions: 'Be exact.', text: 'Hello',
  schema: { type: 'object', properties: { risk: { type: 'string' } }, required: ['risk'], additionalProperties: false },
});

test('gets an answer about an image from every provider, and the key goes nowhere but its header', async ({ call, providers }) => {
  const image = readFileSync(IMAGE).toString('base64');
  for (const [provider, host] of Object.entries(HOSTS)) {
    const { answer, usage } = await call('ask', { ...question(provider, KEYS.works), image });
    expect(answer).toEqual({ risk: 'low' });
    expect(usage).toMatchObject({ calls: 1, input_tokens: 10, output_tokens: 5 });

    const { path, headers, body, ...request } = providers.sent.pop();
    expect(request.host).toBe(host);
    expect(headers.authorization).toBe(`Bearer ${KEYS.works}`);
    expect(headers.origin).toMatch(/^chrome-extension:/);
    expect(headers.cookie).toBeUndefined();
    expect(body).toContain(image);
    const { authorization, ...others } = headers;
    expect(JSON.stringify([path, others, body])).not.toContain(KEYS.works);
  }
  expect(providers.sent).toEqual([]);
});

test('lists the models of every provider, and says when a key is wrong', async ({ call }) => {
  const models = { openrouter: 'openai/stand-in', openai: 'gpt-stand-in', anthropic: 'claude-stand-in' };
  for (const [provider, id] of Object.entries(models)) {
    expect(await call('listModels', { provider, key: KEYS.works })).toEqual([{ id, name: id }]);
    const { error } = await call('listModels', { provider, key: KEYS.refused });
    expect(error).toMatchObject({ code: 'invalid_key', message: expect.stringContaining('Check it in Settings') });
    expect(error.message).not.toContain(KEYS.refused);
  }
});

test('Chrome lets the extension read what went wrong at every provider', async ({ call }) => {
  for (const provider of Object.keys(HOSTS)) {
    for (const [behavior, code] of [['no_credit', 'no_credit'], ['not_json', 'provider_unavailable'], ['prose', 'bad_answer']]) {
      const { error } = await call('ask', question(provider, KEYS[behavior]));
      expect(error, `${provider}, ${behavior}`).toMatchObject({ name: 'ProviderError', code });
    }
  }
});

// Chrome also hangs up on the provider then, but not while Playwright is watching, so that can't be checked here.
test('stops waiting when a check is stopped, and does not ask again', async ({ call, providers }) => {
  for (const provider of Object.keys(HOSTS)) {
    const { error } = await call('ask', { ...question(provider, KEYS.slow), stopAfter: 500 });
    expect(error.name).toBe('AbortError');
  }
  expect(providers.sent.map(({ host }) => host)).toEqual(Object.values(HOSTS));
});

test('gives up on a provider that never answers', async ({ call }) => {
  const { error } = await call('ask', { ...question('openrouter', KEYS.slow), timeoutMs: 300 });
  expect(error).toMatchObject({ code: 'timeout', usage: { calls: 1, cost_usd: null } });
});

test('a whole check gives the same result in Chrome as in the backend', async ({ call, providers }) => {
  const examples = JSON.parse(readFileSync(new URL('../shared/checks.json', import.meta.url), 'utf8'));
  const ai = { provider: 'anthropic', key: KEYS.works, model: 'claude-opus-5-6' };
  for (const name of ['text, with stored and reused instructions', 'an image']) {
    const { given, gives } = examples.find(example => example.name === name);
    providers.answers.push(...given.answers.map(({ body }) => body));
    const { text, image: { data, filename } = {} } = given;
    const result = await call(data ? 'analyzeImage' : 'analyzeText', { text, image: data && btoa(data), filename, ai }, 'analysis.js');
    expect(result).toEqual(gives.result);
  }
  expect(providers.answers).toEqual([]);
});
