// What only the extension does: working with the page it is opened on.
import { expect, test, workerOf } from './fixtures.mjs';
import { button, checkText, expectResult, headlineOf, hintOf, KEYS, openSettings, POSTER, saveKey, settingsOf, start, STORY } from './steps.mjs';

test('checks the open page as the reader sees it, without what they typed', async ({ open, context }) => {
  const sent = [];
  context.on('request', request => sent.push([request.url(), request.postData() ?? '']));
  const panel = await open({
    path: '/members', // a stranger who opens this address gets a login page
    prepare: page => page.locator('[contenteditable]').fill('private message'),
  });
  await expect(panel.getByText('You\u2019re reading news.example')).toBeVisible();
  await expect(panel.getByRole('heading', { name: STORY.title })).toBeVisible();
  await saveKey(panel, KEYS.works);
  await start(panel, 'story');
  await expect(panel.getByText('http://news.example/members')).toBeVisible();
  await expectResult(panel, STORY, 'high');
  const pages = sent.filter(([url]) => /\/(page|analyze\/url)$/.test(url));
  expect(pages).toHaveLength(2);
  for (const [, body] of pages) {
    expect(body).toContain(STORY.claims[0].quote);
    expect(body).not.toMatch(/private (address|draft|message)/);
  }
});

test('checks the text selected on the page', async ({ open }) => {
  const panel = await open({ prepare: page => page.locator('p').first().selectText() });
  await saveKey(panel, KEYS.works);
  await button(panel, 'Paste text').click();
  await button(panel, 'Use selected text').click();
  await expect(panel.getByLabel('Text to check')).toHaveValue(STORY.paragraphs[0]);
  await start(panel, 'text');
  await expect(headlineOf(panel)).toHaveText('High risk');
  await expect(panel.getByRole('button', { name: `Claim 1, high potential harm: ${STORY.claims[0].text}` })).toBeVisible();
  await expect(panel.getByText('Only the selected text was checked')).toBeVisible();
});

test('asks for a selection when there is none', async ({ open }) => {
  const panel = await open();
  await button(panel, 'Paste text').click();
  await button(panel, 'Use selected text').click();
  await expect(hintOf(panel)).toContainText('Select some text on the page first');
});

/**
 * Choose something from the right-click menu while the panel is open. Headless Chromium has no menu to click, so the event
 * is sent instead. Chrome doesn't take that for a click, so this can't show that the menu opens a closed panel.
 */
async function rightClick(context, info) {
  const worker = await workerOf(context);
  await worker.evaluate(async sent => {
    const [tab] = await chrome.tabs.query({ active: true });
    chrome.contextMenus.onClicked.dispatch(sent, tab);
  }, info);
}

test('takes a text from the right-click menu', async ({ context, open }) => {
  const panel = await open();
  await rightClick(context, { menuItemId: 'text', selectionText: POSTER.visible_text });
  await expect(panel.getByLabel('Text to check')).toHaveValue(POSTER.visible_text);
});

test('takes an image of another site from the right-click menu', async ({ context, open }) => {
  const panel = await open();
  await rightClick(context, { menuItemId: 'image', srcUrl: 'http://pictures.example/poster.png' });
  await expect(panel.getByAltText('Image to check')).toBeVisible();
});

test('says what to do when an image from the right-click menu is out of reach', async ({ context, open }) => {
  const panel = await open();
  await rightClick(context, { menuItemId: 'image', srcUrl: 'blob:http://news.example/3f1c' });
  await expect(hintOf(panel)).toContainText('Copy it and paste it here, or save it and choose the file.');
});

/** Settings of the extension, as they are stored. */
const keep = async (context, settings) => (await workerOf(context)).evaluate(
  value => chrome.storage.local.set({ 'realiserisk-ai': value }), settings,
);

test('the backend can be turned on in Settings, which brings back every provider', async ({ open, context }) => {
  await keep(context, { backend: false });
  const panel = await open();
  await openSettings(panel);
  const settings = settingsOf(panel);
  await expect(settings.locator('.set-provs label')).toHaveCount(3);
  await settings.getByLabel('Use the RealiseRisk backend on this computer').check();
  await expect(settings.getByRole('radio', { name: 'Mistral' })).toBeVisible();
  await expect(settings.getByLabel('Use the RealiseRisk backend on this computer')).toBeFocused();
  await settings.getByRole('radio', { name: 'OpenAI', exact: true }).check();
  await expect(settings.getByText('It goes to the RealiseRisk backend on this computer, which sends it only to OpenAI.')).toBeVisible();
  await settings.getByRole('radio', { name: 'Mistral' }).check();
  await settings.getByLabel('Use the RealiseRisk backend on this computer').uncheck();
  await expect(settings.locator('.set-provs label')).toHaveCount(3);
  await expect(settings.getByRole('radio', { name: 'OpenRouter' })).toBeChecked();
});

test('settings from before the extension worked alone keep using the backend', async ({ open, context, backend }) => {
  await keep(context, { provider: 'openai', saved: { openai: { key: KEYS.works } } });
  const panel = await open();
  await checkText(panel);
  await expectResult(panel, STORY, 'high');
  expect((await backend.seen()).sent.length).toBeGreaterThan(0);
});
