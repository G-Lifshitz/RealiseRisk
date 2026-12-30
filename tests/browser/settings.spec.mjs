// The settings panel, and where a saved key goes.
import { expect, test } from './fixtures.mjs';
import { button, checkText, enterKey, expectResult, KEYS, openSettings, saveKey, settingsOf, STORY } from './steps.mjs';

test('opens and closes with the button and with Escape', async ({ open }) => {
  const page = await open();
  const toggle = button(page, 'Settings');
  await openSettings(page);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(settingsOf(page).getByRole('radio', { name: 'Tabloid' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(settingsOf(page).getByLabel('API key')).toBeHidden();
});

test('tests a key and offers the models it can use', async ({ open }) => {
  const page = await open();
  await openSettings(page);
  const settings = settingsOf(page);
  await settings.getByLabel('API key').fill(KEYS.works);
  await settings.getByRole('button', { name: 'Test key' }).click();
  await expect(settings.getByText('Works. 2 models to choose from.')).toBeVisible();
  await settings.getByRole('combobox', { name: 'Model' }).selectOption('stand-in-model');
  await expect(settings.getByText('Saved.')).toBeVisible();
});

test('says so when a tested key is refused', async ({ open }) => {
  const page = await open();
  await openSettings(page);
  await settingsOf(page).getByLabel('API key').fill(KEYS.refused);
  await settingsOf(page).getByRole('button', { name: 'Test key' }).click();
  await expect(settingsOf(page).getByText('OpenAI did not accept this API key. Check it in Settings.')).toBeVisible();
});

test('keeps a key until it is removed', async ({ open }) => {
  let page = await open();
  await saveKey(page, KEYS.works);
  page = await open();
  await openSettings(page);
  await expect(settingsOf(page).getByLabel('API key')).toHaveValue(KEYS.works);
  await expect(settingsOf(page).getByLabel('API key')).toHaveAttribute('type', 'password');
  await settingsOf(page).getByRole('button', { name: 'Remove key' }).click();
  await expect(settingsOf(page).getByText('Key removed.')).toBeVisible();
  page = await open();
  await openSettings(page);
  await expect(settingsOf(page).getByLabel('API key')).toHaveValue('');
});

test('looks nothing up when that is turned off', async ({ open, backend }) => {
  const page = await open();
  await openSettings(page);
  await enterKey(page, KEYS.works);
  await settingsOf(page).getByLabel('Look up claims in other sources').uncheck();
  await page.keyboard.press('Escape');
  await checkText(page);
  await expectResult(page, STORY); // the rating is not raised
  expect(backend.log()).not.toContain('POST /check');
});

test('sends a key only to its provider, never in an address, the page or the log', async ({ open, context, backend }) => {
  const addresses = [];
  const bodies = [];
  context.on('request', request => {
    addresses.push(request.url());
    bodies.push(request.postData() ?? '');
  });
  const page = await open();
  await openSettings(page);
  await enterKey(page, KEYS.works);
  await settingsOf(page).getByRole('button', { name: 'Show' }).click();
  await settingsOf(page).getByRole('button', { name: 'Test key' }).click();
  await expect(settingsOf(page).getByText('Works.')).toBeVisible();
  await settingsOf(page).getByRole('button', { name: 'Close' }).click();
  await checkText(page);
  await expectResult(page, STORY, 'high');
  await openSettings(page); // again, because the saved key is filled in now
  await expect(settingsOf(page).getByLabel('API key')).toHaveValue(KEYS.works);

  const { sent } = await backend.seen();
  expect(sent.length).toBeGreaterThan(2);
  for (const { url, key } of sent) {
    expect(url).toMatch(/^https:\/\/api\.openai\.com\/v1\/(models|responses)$/);
    expect(key).toBe(KEYS.works);
  }
  // First that each place has what it should, so an empty one can't pass.
  await expect.poll(backend.log).toMatch(/POST \/check.* 200/);
  expect(backend.log()).toContain('AI call: gpt-6.2-sol');
  expect(addresses.join()).toContain('http://127.0.0.1:8000/analyze/text');
  expect(bodies.join()).toContain('cures the common cold');
  const places = {
    addresses: [...addresses, page.url()].join(), bodies: bodies.join(), page: await page.content(), log: backend.log(),
  };
  for (const [place, content] of Object.entries(places)) {
    expect(content.includes(KEYS.works), `The key is in the ${place}`).toBe(false);
  }
});

test('keeps a refused key out of the log and the message', async ({ open, backend }) => {
  const page = await open();
  await saveKey(page, KEYS.refused);
  await checkText(page);
  await expect(page.getByText('did not accept this API key')).toBeVisible(); // the provider's own message has the key in it
  await expect.poll(backend.log).toMatch(/POST \/analyze\/text.* 401/);
  expect(backend.log()).not.toContain(KEYS.refused);
  expect(await page.content()).not.toContain(KEYS.refused);
});
