// The apps never say more than they know: about a source, an author, a date or a rating.
import { expect, test } from './fixtures.mjs';
import { checkLink, checkText, expectResult, HEBREW, KEYS, saveKey, STORY } from './steps.mjs';

/** A part of what is said about the whole text, by its title. */
const fact = (page, title) => page.locator('.fact').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

test('a misquoted source is not shown, and a real quote comes with its whole sentence', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expectResult(page, STORY, 'high');
  // One source says 14,000 where the AI quotes "4,000". Another says "There is no record that" before the
  // words that the AI takes for support.
  const mark = page.getByRole('button', { name: /^Claim 2, medium/ });
  await expect(page.locator('.tally li').nth(1)).toContainText(/settle/);
  await mark.click();
  const quotes = page.locator('.part.on blockquote');
  await expect(quotes).toHaveCount(1);
  await expect(quotes).toHaveText('There is no record that the stall sold 4,000 boxes of tea last winter, the association says.');
  await expect(quotes.locator('span')).toHaveText('the stall sold 4,000 boxes of tea last winter');
  await expect(page.locator('.part.on')).toContainText('Context. Not counted: the rest of its sentence may deny this');
  await expect(page.locator('.part.on')).toContainText('Some quotes were left out because they are not on the page');
});

test('nothing is said about the author or date of a pasted text', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page); // "every buyer felt better by the weekend" is not a byline
  await expectResult(page, STORY, 'high');
  await expect(page.locator('.missing li')).toHaveText(['no source']);
  await expect(fact(page, 'Who, when and sources')).toHaveText('Who, when and sourcesNo sources cited');
});

test('the author and date of a page are found in its metadata', async ({ open, backend }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkLink(page, `${backend.site}/story`);
  await expectResult(page, STORY, 'high');
  await expect(fact(page, 'Who, when and sources')).toContainText('Author named, dated');
});

test('a raised rating names the disputed claim first, and nothing is given in percent', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page);
  await expectResult(page, STORY, 'high');
  await expect(fact(page, 'Why this rating').locator('li')).toHaveText([
    `Claim 1: disputed by 2 sources. ${STORY.claims[0].text}`, 'No study is named',
  ]);
  await expect(page.locator('body')).not.toContainText(/\d%|confident/);
});

test('the number of a claim is where reading starts, in Hebrew on the right', async ({ open }) => {
  const page = await open();
  await saveKey(page, KEYS.works);
  await checkText(page, HEBREW.text);
  const mark = page.getByRole('button', { name: /^Claim 1, low/ });
  await expect(mark).toBeVisible();
  // The quote starts after a prefix that is written onto its first word, so the whole word is marked.
  await expect(mark.locator('.w').first()).toHaveText('\u05e9\u05d4\u05d2\u05e9\u05e8');
  const [number, words] = await Promise.all([mark.locator('.no').boundingBox(), mark.boundingBox()]);
  expect(Math.abs(number.x + number.width - words.x - words.width)).toBeLessThanOrEqual(1);
});
