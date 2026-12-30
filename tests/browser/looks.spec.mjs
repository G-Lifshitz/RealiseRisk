// The two looks, Tabloid and Receipts.
import { expect, test } from './fixtures.mjs';
import {
  button, checkText, closeSettings, expectResult, KEYS, openSettings, saveKey, settingsOf, STORY,
} from './steps.mjs';

/** The name is hidden behind a small picture, so people click the label. */
const pick = (page, look) => settingsOf(page).locator('label', { hasText: look }).click();
const found = page => page.locator('.tally').getByRole('button').first();

test('switching the look keeps the result, and is remembered', async ({ open }) => {
  let page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expectResult(page, STORY, 'high');
  await expect(found(page).getByText('Disputed by 2 sources')).toBeVisible();
  const tabloid = await page.locator('.verdict h1').evaluate(node => getComputedStyle(node).fontFamily);

  await openSettings(page);
  await pick(page, 'Receipts');
  await expect(page.locator('html')).toHaveAttribute('data-look', 'receipts');
  await expectResult(page, STORY, 'high'); // the lines break elsewhere now, so every mark is drawn again
  await expect(found(page).getByText('2 sources', { exact: true })).toBeVisible();
  await expect(found(page).getByText('Disputed by 2 sources')).toBeHidden();
  expect(await page.locator('.verdict h1').evaluate(node => getComputedStyle(node).fontFamily)).not.toBe(tabloid);

  page = await open();
  await expect(page.locator('html')).toHaveAttribute('data-look', 'receipts');
  await openSettings(page);
  await pick(page, 'Tabloid');
  await expect(page.locator('html')).toHaveAttribute('data-look', 'tabloid');
});

test('checks a text in the Receipts look, and can switch while it waits', async ({ open, backend }) => {
  const page = await open();
  await openSettings(page);
  await pick(page, 'Receipts');
  await closeSettings(page, { withEscape: true });
  await saveKey(page, KEYS.slow);
  await checkText(page);
  await expect(page.locator('.printed .piece').first()).toBeVisible(); // comes out of the printer
  await openSettings(page);
  await pick(page, 'Tabloid');
  await expect(page.locator('.cutting').first()).toBeVisible(); // lands on the pile
  await expect(page.locator('.printed')).toHaveCount(0);
  await pick(page, 'Receipts');
  await expect(page.locator('.printed .piece').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await backend.release();
  await expectResult(page, STORY, 'high');
});
