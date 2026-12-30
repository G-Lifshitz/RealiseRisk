// What only the web app does, and how it fits a phone and a desktop screen.
import { expect, test } from './fixtures.mjs';
import { checkText, closeSettings, expectResult, KEYS, openSettings, saveKey, start, STORY } from './steps.mjs';

const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('fits the screen at every step', async ({ open, size }) => {
  const page = await open();
  expect(await overflow(page), 'Before a check').toBeLessThanOrEqual(0);
  await openSettings(page);
  expect(await overflow(page), 'With the settings open').toBeLessThanOrEqual(0);
  await closeSettings(page, { withEscape: true });
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expectResult(page, STORY, 'high');
  expect(await overflow(page), 'With results').toBeLessThanOrEqual(0);

  // Notes stand in the margin where there is one.
  const notes = page.locator('.mnote.claim-note');
  if (size.width < 1100) await expect(notes).toHaveCount(0);
  else {
    await expect(notes).toHaveCount(STORY.claims.length);
    await expect(notes.first()).toContainText('Disputed by 2 sources');
    await expect(notes.first()).toBeInViewport({ ratio: 1 });
  }

  // Opening a mark parts the paper and shows the quotes.
  await page.getByRole('button', { name: /^Claim 1, high/ }).click();
  await expect(page.getByText('No herbal tea has been shown to cure the common cold.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'example.org' })).toHaveAttribute('href', /^https:\/\/clinic\.example\.org\/colds#:~:text=/);
  expect(await overflow(page), 'With a claim open').toBeLessThanOrEqual(0);
});

test('shows a sample without a backend', async ({ open, door }) => {
  await door.to(null);
  const page = await open();
  await page.locator('.samples').getByRole('button').first().click();
  await start(page, 'text');
  await expect(page.locator('.verdict h1')).toHaveText(/risk$/);
  await expect(page.getByText('This is a sample result, written in advance.')).toBeVisible();
});

test('a hosted copy says what RealiseRisk does, and offers only what works there', async ({ page, door }) => {
  await door.to(null);
  const asked = [];
  page.on('request', request => asked.push(new URL(request.url()).origin));
  await page.goto('http://news.example/'); // any address but this computer's own
  await expect(page.getByRole('heading', { name: /^RealiseRisk marks the claims in what you read/ })).toBeVisible();
  for (const field of [page.getByRole('textbox'), page.locator('.go'), page.getByText('Paste link'), page.getByText('Add image')]) {
    await expect(field.filter({ visible: true })).toHaveCount(0);
  }
  await page.getByRole('button', { name: /^Great Wall trivia/ }).click(); // and no second click
  await expect(page.locator('.verdict h1')).toHaveText(/risk$/, { timeout: 20_000 });
  await expect(page.getByText('This is a sample result, written in advance.')).toBeVisible();
  await page.getByRole('button', { name: 'All samples' }).click();
  await expect(page.getByRole('button', { name: /^Miracle cure post/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'run RealiseRisk on your computer' })).toBeVisible();
  expect(new Set(asked)).toEqual(new Set(['http://news.example']));
});
