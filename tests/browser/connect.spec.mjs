// Getting a key from OpenRouter by approving it there, and its free models. Chrome's own window for signing in is real.
import { expect, test } from './direct.mjs';
import { workerOf } from './fixtures.mjs';
import {
  button, checkText, enterText, expectResult, KEYS, noticeOf, openSettings, press, saveKey, settingsOf, start, STORY,
} from './steps.mjs';

const connect = panel => settingsOf(panel).getByRole('button', { name: 'Connect with OpenRouter' });
const status = panel => settingsOf(panel).locator('.set-status');
const kept = async context => (await workerOf(context)).evaluate(() => chrome.storage.local.get('realiserisk-ai'));
const questions = providers => providers.sent.filter(({ path }) => path.includes('/chat/'));

/** Press Connect, and get the window that opens. */
async function goToOpenRouter(context, panel) {
  const opened = context.waitForEvent('page');
  await connect(panel).click();
  const page = await opened;
  await expect(page.getByRole('link', { name: 'Approve', exact: true })).toBeVisible();
  return page;
}

test('connects with one click and an OK at OpenRouter, and then checks', async ({ open, context, providers }) => {
  const panel = await open();
  await openSettings(panel);
  await expect(settingsOf(panel).getByLabel('API key')).toBeHidden();
  const page = await goToOpenRouter(context, panel);
  await expect(page.getByText('Limit: $5')).toBeVisible();
  await page.getByRole('link', { name: 'Approve', exact: true }).click();
  await expect(status(panel)).toHaveText('Connected. Close Settings and start a check.');
  await expect(settingsOf(panel).getByLabel('API key')).toHaveValue(KEYS.works);
  expect(await kept(context)).toEqual({
    'realiserisk-ai': { backend: false, provider: 'openrouter', saved: { openrouter: { key: KEYS.works } } },
  });

  const [visit, exchange] = providers.sent;
  const asked = new URL(visit.path, 'https://openrouter.ai').searchParams;
  const { code_verifier: verifier, ...sent } = JSON.parse(exchange.body);
  expect(asked.get('code_challenge_method')).toBe('S256');
  expect(sent).toEqual({ code: 'code-1', code_challenge_method: 'S256' });
  expect(verifier).toMatch(/^[\w-]{43}$/);
  expect(visit.path).not.toContain(verifier);
  expect(exchange.path).toBe('/api/v1/auth/keys');
  expect(exchange.headers).not.toHaveProperty('cookie');
  expect(exchange.headers).not.toHaveProperty('referer');

  await settingsOf(panel).getByRole('button', { name: 'Close' }).click();
  await start(panel, 'story');
  await expectResult(panel, STORY, 'high');
  expect(await panel.content()).not.toContain(KEYS.works);
  expect(await panel.content()).not.toContain(verifier);
});

test('changes nothing when it does not work out, and starts from scratch the next time', async ({ open, context, providers }) => {
  const panel = await open();
  await openSettings(panel);
  await settingsOf(panel).getByRole('radio', { name: 'OpenAI' }).check();
  await settingsOf(panel).getByLabel('API key').fill(KEYS.slow);
  await settingsOf(panel).getByLabel('API key').press('Tab');
  await expect(status(panel)).toHaveText('Saved.');
  await settingsOf(panel).getByLabel('OpenRouter').check();
  const before = await kept(context);

  for (const [end, reason] of [
    [page => page.close(), 'The OpenRouter window was closed or could not be opened.'],
    [page => page.getByRole('link', { name: 'Deny' }).click(), 'OpenRouter was not allowed to connect.'],
    [page => page.getByRole('link', { name: 'somebody else' }).click(), 'OpenRouter did not connect. Try again, or paste a key instead.'],
  ]) {
    await end(await goToOpenRouter(context, panel));
    await expect(status(panel)).toHaveText(`${reason} Nothing was changed.`);
    await expect(connect(panel)).toBeEnabled();
  }
  expect(providers.sent.filter(({ path }) => path === '/api/v1/auth/keys')).toEqual([]);

  providers.breakExchange();
  await (await goToOpenRouter(context, panel)).getByRole('link', { name: 'Approve', exact: true }).click();
  await expect(status(panel)).toHaveText('OpenRouter did not connect. Try again, or paste a key instead. Nothing was changed.');
  expect(await kept(context)).toEqual(before);

  const visits = providers.sent.filter(({ path }) => path.startsWith('/auth?')).map(({ path }) => new URL(path, 'https://x').searchParams);
  for (const name of ['code_challenge', 'state']) expect(new Set(visits.map(asked => asked.get(name))).size).toBe(4);
});

test('a free model is a choice, and is asked about before the first check with it', async ({ open, providers }) => {
  const panel = await open();
  await saveKey(panel, KEYS.works);
  await openSettings(panel);
  const free = settingsOf(panel).getByLabel('Use free models');
  await expect(free).not.toBeChecked();
  await expect(settingsOf(panel).getByText('may keep what you check and train their AI on it')).toBeVisible();
  await settingsOf(panel).getByRole('button', { name: 'Close' }).click();
  await checkText(panel);
  await expectResult(panel, STORY, 'high');
  expect(JSON.parse(questions(providers)[0].body).model).toBe('openai/gpt-6.2-sol');
  await button(panel, 'New check').click();

  await openSettings(panel);
  await free.check();
  await expect(settingsOf(panel).getByRole('combobox', { name: 'Model' })).toHaveValue('openrouter/free');
  await expect(status(panel)).toHaveText('Saved.');
  await settingsOf(panel).getByRole('button', { name: 'Close' }).click();
  const before = questions(providers).length;
  await enterText(panel);
  await press(panel, 'text');
  await expect(noticeOf(panel)).toContainText('The companies that run them may keep what you check and train their AI on it');
  expect(questions(providers)).toHaveLength(before);
  await noticeOf(panel).getByRole('button', { name: 'OK, send it' }).click();
  await expectResult(panel, STORY, 'high');
  expect(JSON.parse(questions(providers)[before].body).model).toBe('openrouter/free');
});
