// The popup: connects the shared screen in ui/ to the backend and to the page you are on.
import { analyzeWith, checkWith } from './ui/api.js';
import { mountProof } from './ui/proof.js';

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const pageUrl = /^https?:/.test(tab?.url) ? tab.url : '';

/** Text selected on the page. Opening the popup is what allows us to look, and only on this tab. */
async function selectedText() {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => getSelection().toString().trim(),
    });
    return result;
  } catch {
    return ''; // Chrome's own pages and the Web Store can't be read
  }
}

/** The page in this tab as you see it, so pages behind a login or a bot check can be read too. */
async function pageHtml(url) {
  if (url !== pageUrl) return undefined;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const page = document.documentElement.cloneNode(true);
        page.querySelectorAll('script, style, svg, noscript, iframe, template, input, textarea, [contenteditable]').forEach(node => node.remove());
        return page.outerHTML;
      },
    });
    return result.length <= 5_000_000 ? result : undefined;
  } catch {
    return undefined; // the backend opens the link itself
  }
}

const screen = mountProof(document.getElementById('app'), {
  analyze: analyzeWith(RealiseRiskSettings, 'extension', { pageHtml }),
  lookUp: checkWith(RealiseRiskSettings),
  settings: RealiseRiskSettings,
  kind: pageUrl ? 'url' : 'text',
  shortcuts: {
    text: { label: 'Use selected text', get: selectedText, from: pageUrl, empty: 'Select some text on the page first.' },
    url: { label: 'Use this page', get: () => pageUrl, empty: "This page can't be checked by link." },
  },
});

/** Images often come from another site that may not let us load them. */
async function fillImage(url) {
  try {
    const blob = await (await fetch(url)).blob();
    if (!blob.type.startsWith('image/')) throw new Error('not an image');
    screen.fill('image', new File([blob], 'image', { type: blob.type }));
  } catch {
    screen.fill('image', null);
    screen.warn("This site doesn't let extensions load the image. Copy it and paste it here, or save it and choose the file.");
  }
}

// Something chosen from the right-click menu is waiting to be checked.
const { pending } = await chrome.storage.session.get('pending');
await chrome.storage.session.remove('pending');
if (pending?.kind === 'image') await fillImage(pending.value);
else if (pending) screen.fill(pending.kind, pending.value, pageUrl);
else if (pageUrl) screen.fill('url', pageUrl);
