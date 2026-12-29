// Nothing is sent before the reader agrees to where it goes.
import { expect, test } from './fixtures.mjs';
import {
  button, checkText, enterText, expectResult, hintOf, KEYS, noticeOf, openSettings, press, saveKey, settingsOf, STORY, STORY_TEXT,
} from './steps.mjs';

const agree = page => noticeOf(page).getByRole('button', { name: 'OK, send it' }).click();

/** What went from the app to the backend with something of the reader's in it, and from the backend to the AI. */
const sent = async backend => [...backend.log().matchAll(/"POST ([^ ]+)/g)].map(([, path]) => path).filter(path => path !== '/stop')
  .concat((await backend.seen()).sent.map(({ url }) => url));

test('asks before the first check, sends nothing until then, and asks only once', async ({ open, backend }) => {
  let page = await open();
  await saveKey(page, KEYS.works);
  await enterText(page);
  await press(page, 'text');
  await expect(noticeOf(page)).toContainText('RealiseRisk sends what you check to OpenAI');
  await expect(noticeOf(page).getByRole('heading')).toBeFocused();
  await noticeOf(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(noticeOf(page)).toBeHidden();
  await expect(page.getByLabel('Text to check')).toHaveValue(STORY_TEXT);
  expect(await sent(backend)).toEqual([]);

  await press(page, 'text'); // a no is not remembered
  await agree(page);
  await expectResult(page, STORY, 'high');

  await button(page, 'New check').click();
  page = await open(); // a yes is, also after closing the app
  await enterText(page);
  await press(page, 'text');
  await expectResult(page, STORY, 'high');
});

test('asks again when the provider changes', async ({ open, backend }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expect(page.locator('.looked')).toHaveText(/^3 claims looked up/);
  await button(page, 'New check').click();
  const before = await sent(backend);

  await openSettings(page);
  await settingsOf(page).getByRole('radio', { name: 'Claude (Anthropic)' }).check();
  await settingsOf(page).getByLabel('API key').fill('another-key');
  await settingsOf(page).getByLabel('API key').press('Tab');
  await expect(settingsOf(page).getByText('Saved.')).toBeVisible();
  await settingsOf(page).getByRole('button', { name: 'Close' }).click();
  await press(page, 'text');
  await expect(noticeOf(page)).toContainText('RealiseRisk sends what you check to Claude');

  await noticeOf(page).getByRole('button', { name: 'Cancel' }).click();
  expect(await sent(backend)).toEqual(before);
});

test('says that a local model keeps it on this computer', async ({ open, backend }) => {
  const page = await open();
  await openSettings(page);
  await settingsOf(page).getByRole('radio', { name: /^Ollama/ }).check();
  await settingsOf(page).getByRole('button', { name: 'Close' }).click();
  await enterText(page);
  await press(page, 'text');
  await expect(noticeOf(page)).toContainText('stays on your computer');
  expect(await sent(backend)).toEqual([]);
  await expect(hintOf(page)).toBeEmpty();
});
