// Checking text, a link and an image, in both apps.
import { expect, test } from './fixtures.mjs';
import { button, checkImage, checkLink, checkText, expectResult, headlineOf, KEYS, POSTER, saveKey, STORY } from './steps.mjs';

test('marks the claims in pasted text', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expectResult(page, STORY, 'high');
});

test('tells screen readers about the result only what is on the screen', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expectResult(page, STORY, 'high');
  const heard = await page.locator('.verdict').ariaSnapshot();
  expect(heard).toContain(STORY.summary);
  expect(heard).not.toContain('This is a sample result');
  await expect(headlineOf(page)).toBeFocused();
});

test('tells screen readers nothing about the last result after "New check"', async ({ open, backend }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkLink(page, `${backend.site}/story`);
  await expectResult(page, STORY, 'high');
  const link = page.locator('.source-in');
  const missing = page.locator('.missing li');
  await expect(link).toBeVisible();
  await expect(missing).toHaveText(['no source']);
  await expect(missing).toBeVisible();
  await button(page, 'New check').click();
  await expect(link).toBeHidden();
  await expect(missing).toBeHidden();
});

test('says what the check used, look-ups included', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expect(page.locator('.cost')).toContainText('AI tokens used'); // the stand-in is OpenAI, whose prices we don't know
  await expect(page.locator('.cost')).toContainText(/[1-9]/);
});

test('marks the claims behind a link', async ({ open, backend }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkLink(page, `${backend.site}/story`);
  await expectResult(page, STORY, 'high');
});

test('marks the claims in an image', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkImage(page);
  await expect(page.getByAltText('The image you checked')).toBeVisible();
  await expectResult(page, POSTER);
});
