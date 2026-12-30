// The whole extension without a backend, for people who only install it and enter a key.
import { clickButton, closePanel, workerOf } from './fixtures.mjs';
import { expect, test } from './direct.mjs';
import {
  button, checkImage, checkLink, checkText, enterKey, expectResult, headlineOf, hintOf, IMAGE, KEYS, noticeOf, openSettings, POSTER,
  press, saveKey, settingsOf, start, STORY,
} from './steps.mjs';

const LOOKED_UP = '3 claims looked up: 1 disputed, 1 backed, 1 not settled';
const questions = providers => providers.sent.filter(({ body }) => body);

async function useProvider(panel, name, key = KEYS.works) {
  await openSettings(panel);
  await settingsOf(panel).getByRole('radio', { name }).check();
  await expect(settingsOf(panel).getByText(`It goes only to ${name}.`)).toBeVisible();
  await enterKey(panel, key);
  await settingsOf(panel).getByRole('button', { name: 'Close' }).click();
}

async function openPanel(context, page) {
  const opened = context.waitForEvent('page');
  await clickButton(context, page);
  const panel = await opened;
  await expect(button(panel, 'Settings')).toBeVisible();
  return panel;
}

async function openAgain(context, page, panel) {
  await closePanel(panel);
  return openPanel(context, page);
}

/** The finished result, look-ups included. They raise the rating, because medical research disputes the first claim. */
async function expectLookedUp(panel) {
  await expect(panel.locator('.looked')).toHaveText(LOOKED_UP);
  await expectResult(panel, STORY, 'high');
}

/** Everything the extension has stored, as text. */
const stored = async context => (await workerOf(context)).evaluate(async () => {
  const [local, session] = await Promise.all([chrome.storage.local.get(), chrome.storage.session.get()]);
  return { settings: JSON.stringify(local), rest: JSON.stringify(session) };
});

for (const [name, host] of [['OpenRouter', 'openrouter.ai'], ['OpenAI', 'api.openai.com'], ['Claude (Anthropic)', 'api.anthropic.com']]) {
  test(`checks the open page with ${name}`, async ({ open, providers, sources, context }) => {
    const panel = await open({ path: '/story' });
    await useProvider(panel, name);
    await press(panel, 'story');
    await expect(noticeOf(panel)).toContainText(`RealiseRisk sends what you check to ${name}: the text of a page, text you paste, or an image.`);
    await expect(noticeOf(panel)).toContainText('Search words from its claims go to Wikipedia and, for health and science, to Europe PMC.');
    expect(questions(providers)).toEqual([]);
    await noticeOf(panel).getByRole('button', { name: 'OK, send it' }).click();
    await expectLookedUp(panel);
    await expect(panel.locator('.cost')).toContainText({
      OpenRouter: 'Estimated AI cost: $0.05', OpenAI: 'AI tokens used: 75', 'Claude (Anthropic)': 'Estimated AI cost: <$0.01',
    }[name]);
    await expect(panel.locator('.missing li')).toHaveText(['no source']); // its author and date were found

    expect(questions(providers).map(request => request.host)).toEqual(Array(5).fill(host));
    const [{ body }] = questions(providers);
    expect(body).toContain(STORY.claims[0].quote);
    expect(body).not.toMatch(/All our other stories|The end of the page/);
    for (const { path, headers: { authorization, ...headers }, body: sent } of providers.sent) {
      expect(authorization).toBe(`Bearer ${KEYS.works}`);
      expect(JSON.stringify([path, headers, sent])).not.toContain(KEYS.works);
    }
    const searched = JSON.stringify(sources.asked);
    expect(searched).toContain('A herbal tea cures the common cold');
    expect(searched).not.toMatch(new RegExp(`${KEYS.works}|news\\.example|cookie`));
    const { settings, rest } = await stored(context);
    expect(settings).toContain(KEYS.works);
    expect(rest).toContain(STORY.summary);
    expect(rest).not.toContain(KEYS.works);
    expect(await panel.content()).not.toContain(KEYS.works);
  });
}

test('reads what the reader sees, without what they typed', async ({ open, providers }) => {
  const panel = await open({ path: '/members' });
  await saveKey(panel, KEYS.works);
  await start(panel, 'story');
  await expectLookedUp(panel);
  expect(questions(providers)[0].body).not.toMatch(/private (address|draft)|Log in/);
});

test('checks pasted text, and does not pay twice for the same', async ({ open, providers, sources, page, context }) => {
  let panel = await open();
  await saveKey(panel, KEYS.works);
  await checkText(panel);
  await expectLookedUp(panel);
  const searches = sources.asked.length;
  await button(panel, 'New check').click();
  panel = await openAgain(context, page, panel);
  await checkText(panel);
  await expectLookedUp(panel);
  await expect(panel.locator('.cost')).toContainText('AI cost, saved check: none');
  expect(questions(providers)).toHaveLength(5);
  expect(sources.asked).toHaveLength(searches);
});

test('checks selected text and an image', async ({ open, providers }) => {
  const panel = await open({ prepare: page => page.locator('p').nth(1).selectText() });
  await saveKey(panel, KEYS.works);
  await button(panel, 'Paste text').click();
  await button(panel, 'Use selected text').click();
  await start(panel, 'text');
  await expect(headlineOf(panel)).toHaveText('High risk');
  await expect(panel.getByText('Only the selected text was checked')).toBeVisible();
  await button(panel, 'New check').click();

  const before = questions(providers).length;
  await checkImage(panel, IMAGE);
  await expectResult(panel, POSTER);
  await expect(panel.locator('.looked')).toHaveText('1 claim looked up: without a source');
  expect(questions(providers)).toHaveLength(before + 3); // it is described, analyzed and reviewed, and no page was found to read
});

test('says what to do with a link to another page', async ({ open, providers }) => {
  const panel = await open({ path: '/short' });
  await saveKey(panel, KEYS.works);
  await button(panel, 'Paste link').click();
  await expect(panel.getByText('Only the page in this tab.')).toBeVisible();
  await checkLink(panel, 'http://news.example/story');
  await expect(hintOf(panel)).toHaveText('RealiseRisk can\u2019t open a link by itself. Open that page, click the RealiseRisk button in '
    + 'Chrome\u2019s toolbar and check it there.');
  await checkLink(panel, 'https://www.youtube.com/watch?v=1');
  await expect(hintOf(panel)).toContainText('Checking a video needs the RealiseRisk backend.');
  await checkLink(panel, 'http://news.example/short'); // the page in this tab
  await expect(hintOf(panel)).toHaveText('There is too little text on this page to check. Try pasting the text instead.');
  expect(questions(providers)).toEqual([]);
});

test('says what to do without a key and with a wrong one', async ({ open, providers }) => {
  const panel = await open();
  await checkText(panel);
  await expect(hintOf(panel)).toContainText('No AI provider is set up yet. Open Settings to connect one.');
  await button(panel, 'Open settings').click();
  await settingsOf(panel).getByRole('button', { name: 'Paste a key instead' }).click();
  await settingsOf(panel).getByLabel('API key').fill(KEYS.refused);
  await settingsOf(panel).getByRole('button', { name: 'Test key' }).click();
  await expect(settingsOf(panel).getByText('OpenRouter did not accept this API key. Check it in Settings.')).toBeVisible();
  await settingsOf(panel).getByRole('button', { name: 'Close' }).click();
  await start(panel, 'text');
  await expect(hintOf(panel)).toContainText('OpenRouter did not accept this API key. Check it in Settings.');
  expect(await panel.content()).not.toContain(KEYS.refused);

  await button(panel, 'Open settings').click();
  await settingsOf(panel).getByLabel('API key').fill(KEYS.works);
  await settingsOf(panel).getByRole('button', { name: 'Test key' }).click();
  await expect(settingsOf(panel).getByText('Works. 1 models to choose from.')).toBeVisible();
  await settingsOf(panel).getByRole('button', { name: 'Close' }).click();
  await start(panel, 'text');
  await expectLookedUp(panel);
  expect(providers.sent.every(({ path }) => !path.includes('key='))).toBe(true);
});

test('a check goes on while the panel is closed and the worker is gone', async ({ open, providers, page, context }) => {
  let panel = await open();
  await saveKey(panel, KEYS.slow);
  await start(panel, 'story');
  await expect.poll(() => questions(providers).length).toBe(1);
  await closePanel(panel);

  const own = (await workerOf(context)).url();
  const browser = await context.browser().newBrowserCDPSession();
  const { targetInfos } = await browser.send('Target.getTargets');
  const worker = targetInfos.find(({ type, url }) => type === 'service_worker' && url === own);
  await browser.send('Target.closeTarget', { targetId: worker.targetId });
  await browser.detach();
  providers.release();
  await expect.poll(() => questions(providers).length).toBe(2);

  panel = await openPanel(context, page);
  await expectLookedUp(panel);
  expect(questions(providers)).toHaveLength(5);
});

test('Stop cancels the request to the provider, also after the panel was closed', async ({ open, providers, page, context }) => {
  let panel = await open();
  await saveKey(panel, KEYS.slow);
  await start(panel, 'story');
  await expect.poll(() => questions(providers).length).toBe(1);
  panel = await openAgain(context, page, panel);
  await button(panel, 'Stop').click();
  await expect(button(panel, 'Check this story')).toBeVisible();
  await expect(hintOf(panel)).toBeEmpty();
  await expect.poll(providers.dropped).toBe(1);
  expect(questions(providers)).toHaveLength(1);
});

test('look-ups go on while the panel is closed, and are paid for once', async ({ open, providers, sources, page, context }) => {
  let panel = await open();
  await saveKey(panel, KEYS.works);
  sources.hold();
  await start(panel, 'story');
  await expect.poll(() => sources.asked.length).toBeGreaterThan(1);
  await closePanel(panel);
  sources.release();
  await expect.poll(() => questions(providers).length).toBe(4); // two run at once, and an open panel starts the next one
  panel = await openPanel(context, page);
  await expectLookedUp(panel);
  await expect(panel.locator('.cost')).toContainText('Estimated AI cost: $0.05');
  expect(questions(providers)).toHaveLength(5);
});

test('Stop during a look-up cancels it at the provider', async ({ open, providers }) => {
  const panel = await open();
  providers.slowOnly('quotes');
  await saveKey(panel, KEYS.slow);
  await start(panel, 'story');
  await expect.poll(() => questions(providers).length).toBe(4); // two run at once
  await button(panel, 'New check').click();
  await expect.poll(providers.dropped).toBe(2);
  await expect(button(panel, 'Check this story')).toBeVisible();
  expect(questions(providers)).toHaveLength(4);
});

test('says when a source could not be searched, and asks again the next time', async ({ open, providers, sources }) => {
  const panel = await open();
  await saveKey(panel, KEYS.works);
  sources.broken.add('en.wikipedia.org');
  await checkText(panel);
  await expect(panel.locator('.looked')).toHaveText('3 claims looked up: 1 disputed, 2 without a source');
  await panel.getByRole('button', { name: /^Claim 3/ }).click();
  await expect(panel.getByText('This search failed: Wikipedia.').filter({ visible: true })).toBeVisible();
  await expect(panel.getByText('The wider web was not searched').filter({ visible: true })).toBeVisible();
  expect(questions(providers)).toHaveLength(3);

  sources.broken.clear();
  await button(panel, 'New check').click();
  await checkText(panel);
  await expect(panel.locator('.looked')).toHaveText(LOOKED_UP);
  expect(questions(providers)).toHaveLength(5); // the claims that nothing was found for
});

test('settings need no backend, and say what it would add', async ({ open }) => {
  const panel = await open();
  await openSettings(panel);
  const settings = settingsOf(panel);
  await expect(settings.locator('.set-provs label')).toHaveText(['OpenRouter', 'OpenAI', 'Claude (Anthropic)']);
  await expect(settings.getByText('It goes only to OpenRouter.')).toBeVisible();
  await expect(settings.getByLabel('Look up claims in other sources')).toBeChecked();
  await expect(settings.getByText('Only the backend can search the whole web.')).toBeVisible();
  await expect(settings.getByLabel('Use the RealiseRisk backend on this computer')).not.toBeChecked();
  await expect(settings.getByText('backend. Start it')).toBeHidden();
});
