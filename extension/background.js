// The right-click menu. The popup does everything else.
importScripts('settings.js'); // keeps websites out of the extension's storage from the start

const MENU = {
  text: { title: 'Check selection with RealiseRisk', contexts: ['selection'], value: info => info.selectionText },
  image: { title: 'Check image with RealiseRisk', contexts: ['image'], value: info => info.srcUrl },
  url: { title: 'Check this page with RealiseRisk', contexts: ['page'], value: (info, tab) => tab?.url },
};

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  for (const [id, { title, contexts }] of Object.entries(MENU)) chrome.contextMenus.create({ id, title, contexts });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const kind = info.menuItemId;
  const value = MENU[kind].value(info, tab);
  if (!value) return;
  await chrome.storage.session.set({ pending: { kind, value } });
  await chrome.action.openPopup();
});
