import assert from 'node:assert/strict';
import test from 'node:test';

import { noticeFor, receiverKey, receiverOf } from '../../web/ui/notice.js';

const list = (extra = {}, byDefault = null) => ({
  default_provider: byDefault,
  providers: [
    { id: 'openai', name: 'OpenAI', custom_base_url: false, default_base_url: null, server_address: null, ...extra },
    { id: 'ollama', name: 'Ollama (on your computer)', custom_base_url: true, default_base_url: 'http://localhost:11434/v1', server_address: null, ...extra },
    { id: 'custom', name: 'Other (OpenAI-compatible)', custom_base_url: true, default_base_url: null, server_address: null, ...extra },
  ],
});
const receiver = (provider, fields = {}, extra) => receiverOf(list(extra), { provider, saved: { [provider]: fields } });
const words = (to, options = { lookUp: true, readsPages: true }) => {
  const { title, lines } = noticeFor(to, options);
  return [title, ...lines].join(' ');
};

test('names the company that gets the text', () => {
  assert.match(words(receiver('openai')), /^This goes to OpenAI RealiseRisk sends what you check to OpenAI/);
  assert.equal(receiverOf(list({}, 'openai'), { provider: '', saved: {} }).name, 'OpenAI'); // what the backend is set up with
  assert.equal(receiverOf(list(), { provider: '', saved: {} }), null);
});

test('says "stays on your computer" only when that is true', () => {
  const stays = to => /stays on your computer/.test(words(to));
  assert.ok(stays(receiver('ollama')));
  assert.ok(stays(receiver('ollama', { baseUrl: 'http://127.0.0.1:9000' })));
  assert.ok(!stays(receiver('ollama', { baseUrl: 'https://ai.example.com' })));
  assert.ok(!stays(receiver('ollama', { model: 'gpt-oss:120b-cloud' })));
  assert.ok(!stays(receiver('ollama', {}, { server_address: 'elsewhere' })));
  // A server on this computer can pass everything on to a company.
  assert.match(words(receiver('custom', { baseUrl: 'http://localhost:4000' })), /depends on how that server is set up/);
  assert.match(words(receiver('custom', { baseUrl: 'https://ai.example.com/v1' })), /This goes to the AI server at ai\.example\.com/);
});

test('even a local model leads to searches, unless they are turned off', () => {
  assert.match(words(receiver('ollama')), /Search words from its claims still go to Wikipedia/);
  assert.doesNotMatch(words(receiver('ollama'), { lookUp: false }), /Wikipedia/);
});

test('without the backend, it names what can be checked and searched then', () => {
  const direct = words(receiver('openai'), { lookUp: true, readsPages: true, isDirect: true });
  assert.match(direct, /the text of a page, text you paste, or an image\./);
  assert.match(direct, /Search words from its claims go to Wikipedia and, for health and science, to Europe PMC\./);
  assert.doesNotMatch(direct, /video|link/);
});

test('it only names videos where they can be checked', () => {
  assert.match(words(receiver('openai')), /the text of a page or link, text you paste, an image, or a video\u2019s sound\./);
  const extension = words(receiver('openai'), { lookUp: true, readsPages: true, videos: false });
  assert.match(extension, /the text of a page or link, text you paste, or an image\./);
});

test('free models are said to keep what they get, and are another receiver', () => {
  const [paid, free] = [receiver('openai'), { ...receiver('openai'), isFree: true }];
  assert.match(words(free), /may keep what you check and train their AI on it/);
  assert.doesNotMatch(words(paid), /train their AI/);
  assert.notEqual(receiverKey(free), receiverKey(paid));
  assert.equal(receiverKey({ ...paid, isFree: undefined }), receiverKey(paid)); // so nobody is asked again without a reason
});

test('another receiver has another key, another model does not', () => {
  const key = (...of) => receiverKey(receiver(...of));
  assert.equal(key('openai'), key('openai', { model: 'gpt-x' }));
  const keys = [key('openai'), key('ollama'), key('ollama', { baseUrl: 'https://ai.example.com' }), key('ollama', { model: 'x-cloud' })];
  assert.equal(new Set(keys).size, keys.length);
});
