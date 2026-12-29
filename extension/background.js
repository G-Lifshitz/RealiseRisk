// The background worker: opens the panel, and passes what it asks for on to the hidden page that runs the checks.
import './settings.js';
import { keyOf } from './keeper.js';

const MENU = {
  text: { title: 'Check selection with RealiseRisk', contexts: ['selection'], value: info => info.selectionText },
  image: { title: 'Check image with RealiseRisk', contexts: ['image'], value: info => info.srcUrl },
  page: { title: 'Check this page with RealiseRisk', contexts: ['page'], value: (info, tab) => tab?.url },
};

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  for (const [id, { title, contexts }] of Object.entries(MENU)) chrome.contextMenus.create({ id, title, contexts });
});

/**
 * Open the panel, or tell it what was clicked if it is open. A click gives us access to that tab until it goes to
 * another site, and to no other tab. Chrome opens a panel only right after a click, so that comes first.
 */
function open(tab, clicked) {
  const opened = chrome.sidePanel.open({ windowId: tab.windowId });
  return Promise.all([opened, chrome.storage.session.set({ [`clicked:${tab.windowId}`]: { ...clicked, at: Date.now() } })]);
}

chrome.action.onClicked.addListener(tab => open(tab, { kind: 'button' }));
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const kind = info.menuItemId;
  const value = MENU[kind]?.value(info, tab);
  if (value) return open(tab, { kind, value });
});

// ── The hidden page, see offscreen.js ──

const HIDDEN = chrome.runtime.getURL('offscreen.html');
const isHiddenOpen = async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
let opening = null;

async function openHidden() {
  if (!opening && await isHiddenOpen()) return;
  opening ??= chrome.offscreen.createDocument({
    url: HIDDEN,
    reasons: ['DOM_PARSER'],
    justification: 'Finds the article on the page you check, and waits for the AI\u2019s answer about it, which can take minutes.',
  }).finally(() => { opening = null; });
  await opening;
}

async function askHidden(message) {
  for (let tries = 0; tries < 2; tries++) { // it may have been closing just then
    await openHidden();
    const answer = await chrome.runtime.sendMessage({ ...message, to: 'offscreen' }).catch(() => null);
    if (answer) return answer;
  }
  throw new Error('Chrome could not start the check. Try again.');
}

// ── Messages ──

const { session } = chrome.storage;
const STORE = {
  get: async key => (await session.get(key))[key],
  set: (key, value) => session.set({ [key]: value }),
  remove: key => session.remove(key),
};

/** The panel asks for { do: 'open' | 'start' | 'check' | 'stop', windowId, ... } and then watches what is kept. */
async function pass({ do: what, windowId, ...rest }) {
  const isWork = ['start', 'check'].includes(what);
  if (!isWork && !await isHiddenOpen() && !await STORE.get(keyOf(windowId))) return { value: null }; // nothing runs or is kept
  const route = isWork ? await RealiseRiskSettings.route() : undefined;
  return askHidden({ do: what, windowId, ...rest, route });
}

chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== chrome.runtime.id) return false;
  const isStore = Object.hasOwn(STORE, message.store ?? '') && sender.url === HIDDEN;
  if (!isStore && !['open', 'start', 'check', 'stop'].includes(message.do)) return false;
  const work = isStore ? STORE[message.store](message.key, message.value).then(value => ({ value })) : pass(message);
  work.then(answer, e => answer({ error: e.message }));
  return true; // the answer comes later
});

chrome.windows.onRemoved.addListener(async windowId => {
  if (await isHiddenOpen()) await askHidden({ do: 'stop', windowId });
  await session.remove([keyOf(windowId), `clicked:${windowId}`]);
});
