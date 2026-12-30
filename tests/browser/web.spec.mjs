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

test('the landing page runs a sample, leads to the others and takes no key', async ({ page, door, size }) => {
  await door.to(null);
  const asked = [];
  page.on('request', request => asked.push(new URL(request.url()).origin));
  const problems = [];
  page.on('console', message => message.type() === 'error' && problems.push(message.text()));
  await page.goto('http://news.example/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Check it before you share it');
  const install = page.getByRole('link', { name: 'Get the extension' });
  await expect(install).toHaveCount(2);
  for (const button of await install.all()) await expect(button).toHaveAttribute('href', /^https:\/\/github\.com\/G-Lifshitz\/RealiseRisk#/);
  await expect(page.locator('input, textarea, select, form, [contenteditable]')).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // The app at the top marks the first sample, and leaves the reader where they are.
  await page.locator('.app').scrollIntoViewIfNeeded();
  const app = page.frameLocator('.app iframe');
  await expect(app.locator('.verdict h1')).toHaveText('High risk', { timeout: 20_000 });
  await expect(app.getByText('This is a sample result, written in advance.')).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  expect(await app.locator('.table').evaluate(() => document.querySelector('base').target)).toBe('_blank');
  const whole = page.getByRole('link', { name: 'Open this sample' });
  if (size.width < 1000) await expect(whole).toHaveAttribute('href', 'app.html#health-hoax');
  else {
    await expect(whole).toBeHidden();
    await app.getByRole('button', { name: /^Claim 1, high potential harm/ }).click();
    await expect(app.getByRole('link', { name: 'cdc.gov' })).toBeVisible();
  }

  // Every sample it lists is there with its rating, and opens at once.
  const samples = await page.evaluate(() => fetch('samples.json').then(res => res.json()));
  const links = page.locator('#samples').getByRole('link');
  await expect(links).toHaveCount(samples.length);
  for (const [i, { id, label, about, result }] of samples.entries()) {
    await expect(links.nth(i)).toHaveAttribute('href', `app.html#${id}`);
    await expect(links.nth(i)).toHaveText(new RegExp(`^${result.overall_risk.level} risk ${label} ${about}$`, 'i'));
  }
  await links.filter({ hasText: 'Great Wall trivia' }).click();
  await expect(page.locator('.verdict h1')).toHaveText('Medium risk', { timeout: 20_000 });
  await expect(page.getByText('This is a sample result, written in advance.')).toBeVisible();
  expect(problems).toEqual([]);
  expect(new Set(asked)).toEqual(new Set(['http://news.example']));
});

test('the quotes on the landing page are those of the samples', async ({ page }) => {
  await page.goto('http://news.example/');
  const samples = await page.evaluate(() => fetch('samples.json').then(res => res.json()));
  const { checks } = samples.find(sample => sample.id === 'great-wall');
  const slips = await page.locator('.sides article').evaluateAll(all => all.map(slip => ({
    quote: slip.querySelector('blockquote').textContent, url: slip.querySelector('a').href, tag: slip.querySelector('.tag').textContent,
  })));
  expect(slips).toHaveLength(2);
  for (const [i, stance] of ['contradicts', 'supports'].entries()) {
    const { quote, url, tag } = slips[i];
    const { evidence } = Object.values(checks).find(check => check.evidence.some(source => source.quote === quote));
    expect(evidence).toContainEqual(expect.objectContaining({ quote, url, stance }));
    expect(tag).toBe(`${i ? 'Backed' : 'Disputed'} by ${evidence.filter(source => source.stance === stance).length} sources`);
  }
});

test('on this computer, the address without a page opens the app', async ({ open, page }) => {
  await open();
  expect(page.url()).toBe('http://localhost:5500/app.html');
});
