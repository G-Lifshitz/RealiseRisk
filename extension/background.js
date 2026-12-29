// The background worker: opens the panel, and runs the checks so that they go on when the panel is closed.
import './settings.js';
import { Keeper } from './keeper.js';
import { analyzeWith, checkWith } from './ui/api.js';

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

/** Chrome ends a worker after 30 quiet seconds, even while it waits for an answer. Asking Chrome anything counts as noise. */
async function awake(promise) {
  const noise = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  try {
    return await promise;
  } finally {
    clearInterval(noise);
  }
}

const { session } = chrome.storage;
const keeper = new Keeper({
  awake,
  store: {
    get: async key => (await session.get(key))[key],
    set: (key, value) => session.set({ [key]: value }),
    remove: key => session.remove(key),
  },
  lookUp: checkWith(RealiseRiskSettings),
  async analyze({ html, ...input }) {
    if (input.kind === 'image') {
      const blob = await (await fetch(input.value)).blob();
      input.value = new File([blob], input.name, { type: blob.type });
    }
    return analyzeWith(RealiseRiskSettings, 'extension', { pageHtml: () => html })(input);
  },
});

/** The panel asks for { do: 'open' | 'start' | 'check' | 'stop', windowId, ... } and then watches what is kept. */
chrome.runtime.onMessage.addListener((message, sender, answer) => {
  const { do: what, windowId, ...rest } = message;
  if (sender.id !== chrome.runtime.id || !['open', 'start', 'check', 'stop'].includes(what)) return false;
  keeper[what](windowId, rest).then(value => answer({ value }), e => answer({ error: e.message }));
  return true; // the answer comes later
});

chrome.windows.onRemoved.addListener(async windowId => {
  await keeper.stop(windowId);
  await session.remove(`clicked:${windowId}`);
});
