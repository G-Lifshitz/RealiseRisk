// The side panel stays while the reader moves on: what it may read, and what it keeps.
import { clickButton, closePanel, expect, test } from './fixtures.mjs';
import { button, checkText, expectResult, headlineOf, KEYS, saveKey, start, STORY } from './steps.mjs';

const analyses = async backend => (await backend.seen()).sent.filter(({ url }) => url.endsWith('/responses')).length;
const CLICK_FIRST = 'Click the RealiseRisk button in Chrome\u2019s toolbar. That lets it read this tab, and no other.';

/** Open the panel again on the page in `page`, after it was closed. */
async function openAgain(context, page) {
  const opened = context.waitForEvent('page');
  await clickButton(context, page);
  return opened;
}

test('keeps the result and its cost when the panel is closed, and pays for nothing again', async ({ open, context, page, backend }) => {
  let panel = await open();
  await saveKey(panel, KEYS.works);
  await start(panel, 'story');
  await expectResult(panel, STORY, 'high');
  await expect(panel.locator('.looked')).toHaveText(/^3 claims looked up/);
  const cost = await panel.locator('.cost').textContent();
  const paid = await analyses(backend);

  await closePanel(panel);
  panel = await openAgain(context, page);
  await expectResult(panel, STORY, 'high');
  await expect(panel.locator('.looked')).toHaveText(/^3 claims looked up/);
  await expect(panel.locator('.cost')).toHaveText(cost);
  expect(await analyses(backend)).toBe(paid);

  await button(panel, 'New check').click(); // forgets it
  await closePanel(panel);
  panel = await openAgain(context, page);
  await expect(panel.getByRole('heading', { name: STORY.title })).toBeVisible();
  await expect(headlineOf(panel)).toBeHidden();
});

test('a check goes on while the panel is closed', async ({ open, context, page, backend }) => {
  let panel = await open();
  await saveKey(panel, KEYS.slow);
  await start(panel, 'story');
  await expect.poll(() => analyses(backend)).toBe(1);
  await closePanel(panel);
  panel = await openAgain(context, page);
  await expect(button(panel, 'Stop')).toBeVisible();
  await expect(panel.getByText('http://news.example/story')).toBeVisible();
  await backend.release();
  await expectResult(panel, STORY, 'high');
});

test('can be stopped after the panel was closed', async ({ open, context, page, backend }) => {
  let panel = await open();
  await saveKey(panel, KEYS.slow);
  await start(panel, 'story');
  await expect.poll(() => analyses(backend)).toBe(1);
  await closePanel(panel);
  panel = await openAgain(context, page);
  await button(panel, 'Stop').click();
  await expect(button(panel, 'Check this story')).toBeVisible();
  await expect.poll(async () => (await backend.seen()).dropped, 'AI calls that were cancelled').toBe(1);
});

test('asks for a click on another tab, and then checks that one', async ({ open, context, page }) => {
  const panel = await open();
  await saveKey(panel, KEYS.works);
  const other = await context.newPage();
  await other.goto('http://news.example/members');
  await expect(panel.getByText(CLICK_FIRST)).toBeVisible();
  await expect(button(panel, 'Check this story')).toBeHidden();
  await clickButton(context, other);
  await expect(panel.getByRole('heading', { name: STORY.title })).toBeVisible();
  await start(panel, 'story');
  await expect(panel.getByText('http://news.example/members')).toBeVisible();
  await expectResult(panel, STORY, 'high');

  await page.bringToFront(); // the first tab is still open to us
  await expect(panel.getByText('About a page on news.example, not the one in this tab.')).toBeVisible();
  await expect(headlineOf(panel)).toHaveText('High risk');
  await panel.getByRole('button', { name: 'Check this page' }).click();
  await start(panel, 'story');
  await expect(panel.getByText('http://news.example/story')).toBeVisible();
  await expectResult(panel, STORY, 'high');
});

test('follows the tab within a site, and asks again after it went to another one', async ({ open, page, context }) => {
  const panel = await open({ path: '/short' });
  await saveKey(panel, KEYS.works);
  await expect(panel.getByRole('heading', { name: 'Almost nothing' })).toBeVisible();
  await page.goto('http://news.example/members');
  await expect(panel.getByRole('heading', { name: STORY.title })).toBeVisible();
  await start(panel, 'story');
  await expectResult(panel, STORY, 'high'); // the page as the reader sees it, not the login page
  await button(panel, 'New check').click();

  await page.goto('http://localhost:5500/story');
  await expect(panel.getByText(CLICK_FIRST)).toBeVisible();
  await clickButton(context, page);
  await start(panel, 'story');
  await expect(panel.getByText('http://localhost:5500/story')).toBeVisible();
  await expectResult(panel, STORY, 'high');
});

test('says so on a page that Chrome keeps from extensions', async ({ open, context, page }) => {
  const panel = await open();
  await page.goto('about:blank');
  await clickButton(context, page);
  await expect(panel.getByRole('heading', { name: 'Chrome doesn\u2019t let extensions read this page' })).toBeVisible();
  await saveKey(panel, KEYS.works);
  await checkText(panel);
  await expectResult(panel, STORY, 'high');
});
