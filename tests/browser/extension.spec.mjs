// What only the extension does: working with the page it is opened on.
import { expect, test, workerOf } from './fixtures.mjs';
import {
  button, checkLink, checkText, closeSettings, enterText, expectResult, headlineOf, hintOf, KEYS, NO_VIDEOS,
  openSettings, POSTER, press, saveKey, settingsOf, start, STORY,
} from './steps.mjs';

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

test('never lets the backend download a video', async ({ open, context, backend }) => {
  const sent = [];
  context.on('request', request => sent.push([new URL(request.url()).pathname, request.postData()]));
  const links = () => sent.filter(([path]) => /^\/(page|analyze\/url)$/.test(path)).map(([path, body]) => [path, JSON.parse(body).video]);
  const panel = await open();
  await saveKey(panel, KEYS.works);
  await button(panel, 'Paste link').click();
  await expect(panel.getByText('Articles and posts. For a video, use the RealiseRisk web app.')).toBeVisible();
  for (const link of ['https://www.youtube.com/watch?v=1', 'https://vm.tiktok.com./abc', 'youtu.be/1']) {
    await checkLink(panel, link);
    await expect(hintOf(panel)).toHaveText(NO_VIDEOS);
  }
  expect(links()).toEqual([]);
  expect((await backend.seen()).sent).toEqual([]);

  await checkLink(panel, 'http://news.example/story');
  await expectResult(panel, STORY, 'high');
  expect(links()).toEqual([['/page', false], ['/analyze/url', false]]);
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

const BACKEND_SWITCH = 'Use the RealiseRisk backend on this computer';
const hasAccess = async context => (await workerOf(context)).evaluate(
  () => chrome.permissions.contains({ origins: ['http://127.0.0.1:8000/*'] }),
);

/** Nobody can click in Chrome's own question here, so this gives its answer. Returns what was asked for. */
async function answerChrome(panel, answer) {
  await panel.evaluate(isYes => {
    globalThis.asked = [];
    chrome.permissions.request = async wanted => {
      globalThis.asked.push(wanted);
      return isYes;
    };
  }, answer);
  return () => panel.evaluate(() => globalThis.asked);
}
const ONLY_THE_BACKEND = [{ origins: ['http://127.0.0.1:8000/*'] }];

test('turning the backend off gives back the access to it, and a no from Chrome leaves it off', async ({ open, context, backend }) => {
  const panel = await open();
  await openSettings(panel);
  const isOn = settingsOf(panel).getByLabel(BACKEND_SWITCH);
  await expect(isOn).toBeChecked();
  expect(await hasAccess(context)).toBe(true); // kept from the version before, so nobody is asked after the update
  await isOn.uncheck();
  await expect(settingsOf(panel).locator('.set-provs label')).toHaveCount(3);
  await expect.poll(() => hasAccess(context)).toBe(false);

  const asked = await answerChrome(panel, false);
  await isOn.click();
  await expect.poll(asked).toEqual(ONLY_THE_BACKEND);
  await expect(isOn).not.toBeChecked();
  await expect(settingsOf(panel).locator('.set-provs label')).toHaveCount(3);
  await backend.reset();
  await closeSettings(panel);
  await checkText(panel);
  await expect(hintOf(panel)).toContainText('No AI provider is set up yet.');
  expect(backend.log()).toBe('');
});

test('says what to click when Chrome no longer lets it reach the backend', async ({ open, context, backend }) => {
  const panel = await open();
  await saveKey(panel, KEYS.works);
  await (await workerOf(context)).evaluate(() => chrome.permissions.remove({ origins: ['http://127.0.0.1:8000/*'] }));
  await backend.reset();
  await enterText(panel);
  await press(panel, 'text');
  await expect(hintOf(panel)).toContainText('Chrome needs your OK before RealiseRisk can use the backend on this computer. Click Allow in Settings.');
  await button(panel, 'Open settings').click();
  const asked = await answerChrome(panel, true);
  await settingsOf(panel).getByRole('button', { name: 'Allow' }).click();
  await expect.poll(asked).toEqual(ONLY_THE_BACKEND);
  expect(backend.log()).toBe('');

  await settingsOf(panel).getByLabel(BACKEND_SWITCH).uncheck(); // the way on without it
  await expect(settingsOf(panel).locator('.set-provs label')).toHaveCount(3);
  await expect(settingsOf(panel).getByLabel('API key')).toHaveValue(KEYS.works);
});

test('the backend can be turned on in Settings, which brings back every provider', async ({ open, context }) => {
  await keep(context, { backend: false });
  const panel = await open();
  await openSettings(panel);
  const settings = settingsOf(panel);
  await expect(settings.locator('.set-provs label')).toHaveCount(3);
  await settings.getByLabel(BACKEND_SWITCH).check();
  await expect(settings.getByRole('radio', { name: 'Mistral' })).toBeVisible();
  await expect(settings.getByLabel(BACKEND_SWITCH)).toBeFocused();
  await settings.getByRole('radio', { name: 'OpenAI', exact: true }).check();
  await expect(settings.getByText('It goes to the RealiseRisk backend on this computer, which sends it only to OpenAI.')).toBeVisible();
  await settings.getByRole('radio', { name: 'Mistral' }).check();
  await settings.getByLabel(BACKEND_SWITCH).uncheck();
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
