// What only the web app does, and how it fits a phone and a desktop screen.
import { expect, test } from './fixtures.mjs';
import { checkText, expectResult, KEYS, openSettings, saveKey, start, STORY } from './steps.mjs';

const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('fits the screen at every step', async ({ open, size }) => {
  const page = await open();
  expect(await overflow(page), 'Before a check').toBeLessThanOrEqual(0);
  await openSettings(page);
  expect(await overflow(page), 'With the settings open').toBeLessThanOrEqual(0);
  await page.keyboard.press('Escape');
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
