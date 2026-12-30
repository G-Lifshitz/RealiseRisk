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
  await page.goto('http://news.example/app.html'); // any address but this computer's own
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

test('the landing page shows a marked story, leads to a sample and takes no key', async ({ page, door }) => {
  await door.to(null);
  const asked = [];
  page.on('request', request => asked.push(new URL(request.url()).origin));
  const problems = [];
  page.on('console', message => message.type() === 'error' && problems.push(message.text()));
  await page.goto('http://news.example/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('See who backs a claim, and who disputes it');
  await expect(page.getByRole('link', { name: 'Install it in Chrome' })).toHaveAttribute('href', /^https:\/\/github\.com\/G-Lifshitz\/RealiseRisk#/);
  await expect(page.locator('input:not([type=checkbox]), textarea, select, form, [contenteditable]')).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // The story on it is marked, and its marks open.
  const claim = page.getByRole('button', { name: /^Claim 1, high potential harm/ });
  await page.locator('#found').scrollIntoViewIfNeeded(); // on a phone the story is further down
  await expect(page.getByText('Press any mark to see why it is there.')).toBeVisible();
  await claim.press('Enter');
  await expect(claim).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('No doctor, study or institution is named').filter({ visible: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(claim).toHaveAttribute('aria-expanded', 'false');

  // Every sample it lists is there, and opens at once.
  const samples = await page.evaluate(() => fetch('samples.json').then(res => res.json()));
  await expect(page.locator('#samples a')).toHaveCount(samples.length);
  for (const { id, label } of samples) {
    await expect(page.locator('#samples').getByRole('link', { name: label })).toHaveAttribute('href', `app.html#${id}`);
  }
  await page.locator('#samples').getByRole('link', { name: 'Great Wall trivia' }).click();
  await expect(page.locator('.verdict h1')).toHaveText('Medium risk', { timeout: 20_000 });
  await expect(page.getByText('This is a sample result, written in advance.')).toBeVisible();
  expect(problems).toEqual([]);
  expect(new Set(asked)).toEqual(new Set(['http://news.example']));
});

test('the quotes on the landing page are those of the samples', async ({ page }) => {
  await page.goto('http://news.example/');
  const samples = await page.evaluate(() => fetch('samples.json').then(res => res.json()));
  const evidence = samples.flatMap(sample => Object.values(sample.checks).flatMap(check => check.evidence));
  const clips = await page.locator('#found .clip, .sides .clip').evaluateAll(all => all.map(clip => ({
    quote: clip.querySelector('blockquote').textContent, url: clip.querySelector('a').href,
  })));
  expect(clips).toHaveLength(4);
  for (const { quote, url } of clips) expect(evidence).toContainEqual(expect.objectContaining({ quote, url }));
});

test('on this computer, the address without a page opens the app', async ({ open, page }) => {
  await open();
  expect(page.url()).toBe('http://localhost:5500/app.html');
});
