// What people run into first. Every message has to say what to do next, and nothing they entered may get lost.
import { expect, test } from './fixtures.mjs';
import {
  button, checkLink, checkText, enterKey, expectResult, headlineOf, hintOf, KEYS, openSettings, saveKey, settingsOf, start, STORY,
  STORY_TEXT,
} from './steps.mjs';

const keepsText = page => expect(page.getByLabel('Text to check')).toHaveValue(STORY_TEXT);

test('backend not running', async ({ open, door, backend }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await door.to(null);
  await checkText(page);
  await expect(hintOf(page)).toHaveText('Could not reach the RealiseRisk backend. Start it, then try again.');
  await keepsText(page);
  await door.to(backend.ports.api);
  await start(page, 'text');
  await expectResult(page, STORY, 'high');
});

test('backend not running when the settings open', async ({ open, door, backend }) => {
  await door.to(null);
  const page = await open();
  await button(page, 'Settings').click();
  await expect(settingsOf(page).getByText('Could not reach the RealiseRisk backend. Start it, then try again.')).toBeVisible();
  await settingsOf(page).getByRole('button', { name: 'Close' }).click();
  await door.to(backend.ports.api);
  await openSettings(page);
});

test('no key yet', async ({ open }) => {
  const page = await open();
  await checkText(page);
  await expect(hintOf(page)).toContainText('No AI provider is set up yet. Open Settings and add an API key.');
  await button(page, 'Open settings').click();
  await enterKey(page, KEYS.works);
  await page.keyboard.press('Escape');
  await keepsText(page);
  await start(page, 'text');
  await expectResult(page, STORY, 'high');
});

for (const [problem, key, message] of [
  ['a refused key', KEYS.refused, 'OpenAI did not accept this API key. Check it in Settings.'],
  ['an account without credit', KEYS.no_credit, 'Your OpenAI account is out of credit or has reached its spending limit.'],
]) {
  test(problem, async ({ open }) => {
    const page = await open();
    await saveKey(page, key);
    await checkText(page);
    await expect(hintOf(page)).toContainText(message);
    await keepsText(page);
    await button(page, 'Open settings').click();
    await expect(settingsOf(page).getByLabel('API key')).toBeVisible();
  });
}

test('a slow answer', async ({ open, context, backend }) => {
  await context.clock.install();
  const page = await open();
  await saveKey(page, KEYS.slow);
  await checkText(page);
  const status = page.locator('.verdict .status');
  await expect(status).toHaveText('Reading');
  await context.clock.fastForward(13_000);
  await expect(status).toHaveText('Checking the claims. This can take a minute');
  await context.clock.fastForward(33_000);
  await expect(status).toHaveText('Still working. Some models take a few minutes');
  await backend.release();
  await expectResult(page, STORY, 'high');
});

test('stopping a slow answer', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.slow);
  await checkText(page);
  await button(page, 'Stop').click();
  await keepsText(page);
  await expect(button(page, 'Check this text')).toBeVisible();
  await expect(hintOf(page)).toBeEmpty();
});

test('an answer that never comes', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.timeout);
  await checkText(page);
  await expect(hintOf(page)).toHaveText('OpenAI took too long to answer. Try again.');
  await keepsText(page);
});

test('an answer that is not JSON', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.not_json);
  await checkText(page);
  await expect(hintOf(page)).toHaveText('OpenAI sent an answer that is not JSON. Try again, or pick another model in Settings.');
  await keepsText(page);
});

test('an answer that makes no sense', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.prose);
  await checkText(page);
  await expect(headlineOf(page)).toHaveText('Not rated');
  await expect(page.getByText('This content could not be analyzed.')).toBeVisible();
  await expect(page.getByText('The AI model did not return a usable answer. Try again or pick another model.')).toBeVisible();
});

test('a page with nothing to read', async ({ open, backend }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkLink(page, `${backend.site}/short`);
  await expect(hintOf(page)).toHaveText('There is too little text on this page to check. Try pasting the text instead.');
  expect((await backend.seen()).sent).toEqual([]); // it cost nothing
});

test('another program where the backend should be', async ({ open, door, backend, app }) => {
  // Browsers don't show a website what an unknown program answered. The extension is allowed to see it.
  const message = app === 'extension'
    ? 'Another program is running where the RealiseRisk backend should be. Stop it, start the backend, then try again.'
    : 'Could not reach the RealiseRisk backend. Start it, then try again.';
  await door.to(backend.ports.site);
  const page = await open();
  await button(page, 'Settings').click();
  await expect(settingsOf(page).getByText(message)).toBeVisible();
  await settingsOf(page).getByRole('button', { name: 'Close' }).click();
  await checkText(page);
  await expect(hintOf(page)).toHaveText(message);
  await keepsText(page);
});
