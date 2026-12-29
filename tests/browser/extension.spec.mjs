// What only the extension does: working with the page it is opened on.
import { expect, test } from './fixtures.mjs';
import { button, expectResult, headlineOf, hintOf, KEYS, POSTER, saveKey, start, STORY } from './steps.mjs';

test('checks the open page as the reader sees it, without what they typed', async ({ open, context }) => {
  const sent = [];
  context.on('request', request => sent.push([request.url(), request.postData() ?? '']));
  const popup = await open({
    path: '/members', // a stranger who opens this address gets a login page
    async prepare(page) {
      await page.locator('input').fill('private note');
      await page.locator('textarea').fill('private message');
    },
  });
  await expect(popup.getByText('You\u2019re reading news.example')).toBeVisible();
  await expect(popup.getByRole('heading', { name: STORY.title })).toBeVisible();
  await saveKey(popup, KEYS.works);
  await start(popup, 'story');
  await expect(popup.getByText('http://news.example/members')).toBeVisible();
  await expectResult(popup, STORY, 'high');
  const pages = sent.filter(([url]) => /\/(page|analyze\/url)$/.test(url));
  expect(pages).toHaveLength(2);
  for (const [, body] of pages) {
    expect(body).toContain(STORY.claims[0].quote);
    expect(body).not.toMatch(/private (note|message)/);
  }
});

test('checks the text selected on the page', async ({ open }) => {
  const popup = await open({ prepare: page => page.locator('p').first().selectText() });
  await saveKey(popup, KEYS.works);
  await button(popup, 'Paste text').click();
  await button(popup, 'Use selected text').click();
  await expect(popup.getByLabel('Text to check')).toHaveValue(STORY.paragraphs[0]);
  await start(popup, 'text');
  await expect(headlineOf(popup)).toHaveText('High risk');
  await expect(popup.getByRole('button', { name: `Claim 1, high potential harm: ${STORY.claims[0].text}` })).toBeVisible();
  await expect(popup.getByText('Only the selected text was checked')).toBeVisible();
});

test('asks for a selection when there is none', async ({ open }) => {
  const popup = await open();
  await button(popup, 'Paste text').click();
  await button(popup, 'Use selected text').click();
  await expect(hintOf(popup)).toHaveText('Select some text on the page first.');
});

/** Choose something from the right-click menu. Headless Chromium has no menu to click, so the event is sent instead. */
async function rightClick(context, info) {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const popup = context.waitForEvent('page');
  await worker.evaluate(async sent => {
    const [tab] = await chrome.tabs.query({ active: true });
    chrome.contextMenus.onClicked.dispatch(sent, tab);
  }, info);
  return popup;
}

test('takes a text from the right-click menu', async ({ context, page }) => {
  await page.goto('http://news.example/story');
  const popup = await rightClick(context, { menuItemId: 'text', selectionText: POSTER.visible_text });
  await expect(popup.getByLabel('Text to check')).toHaveValue(POSTER.visible_text);
});

test('says what to do when an image from the right-click menu is out of reach', async ({ context, page }) => {
  await page.goto('http://news.example/story');
  const popup = await rightClick(context, { menuItemId: 'image', srcUrl: 'http://news.example/icon.svg' });
  await expect(hintOf(popup)).toContainText('Copy it and paste it here, or save it and choose the file.');
});
