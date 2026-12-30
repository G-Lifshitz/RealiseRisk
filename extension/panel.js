// The side panel: connects the shared screen in ui/ to the page you are on, and to the hidden page that runs the checks.
import { keyOf } from './keeper.js';
import { mountProof } from './ui/proof.js';

const settings = RealiseRiskSettings;
await settings.load(); // so it is known whether there is a backend
const { session } = chrome.storage;
const { id: windowId } = await chrome.windows.getCurrent();
const KEPT = keyOf(windowId);
const CLICKED = `clicked:${windowId}`;

/** Ask the hidden page for something. The worker passes it on. */
async function ask(what, rest) {
  const { value, error } = await chrome.runtime.sendMessage({ do: what, windowId, ...rest });
  if (error) throw new Error(error);
  return value;
}

// ── The page in the current tab ──

let tab;
let screen;

/**
 * Chrome tells us a tab's address only if RealiseRisk was clicked on it, and only until it goes to another site.
 * `clicked` is true right after a click: a page that is still closed to us then will stay closed.
 */
async function lookAtTab({ clicked = false } = {}) {
  [tab] = await chrome.tabs.query({ active: true, windowId });
  const isOpen = /^https?:/.test(tab?.url);
  return { url: isOpen ? tab.url : '', title: isOpen ? tab.title : '', isClosed: clicked && !isOpen };
}
const showTab = async how => screen.setCurrent(await lookAtTab(how));

/** Run a function in the current tab. Fails unless the reader clicked RealiseRisk there. */
async function inPage(func) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func });
  return result;
}

const selectedText = () => inPage(() => getSelection().toString().trim()).catch(() => ''); // the page is closed to us

/** The page in this tab as you see it, so pages behind a login or a bot check can be read too. */
async function pageHtml(url) {
  if (url !== tab?.url) return undefined;
  try {
    const page = await inPage(() => {
      const copy = document.documentElement.cloneNode(true);
      // What stays of the scripts is data: what the page says about its author and date.
      copy.querySelectorAll('script:not([type="application/ld+json"]), style, svg, noscript, iframe, template, input, textarea, '
        + '[contenteditable]').forEach(node => node.remove());
      return { html: copy.outerHTML, url: location.href };
    });
    // The tab may have moved on to another page since.
    return page.url === url && page.html.length <= 5_000_000 ? page.html : undefined;
  } catch {
    return undefined; // the backend opens the link itself, and without one the check says what to do
  }
}

// ── The check that the hidden page runs and keeps ──

let kept;
const waiting = new Map(); // what looks for something -> how to give up
session.onChanged.addListener(changes => {
  if (!(KEPT in changes)) return;
  kept = changes[KEPT].newValue;
  [...waiting.keys()].forEach(look => look());
});

/** Wait until `find(kept)` finds something. Fails when the check is stopped. */
const until = find => new Promise((done, fail) => {
  const look = () => {
    const found = kept && find(kept);
    if (!found) return;
    waiting.delete(look);
    done(found);
  };
  waiting.set(look, fail);
  look();
});

async function follow(id, onText) {
  until(now => now.id === id && now.page).then(({ text, title }) => onText(text, title), () => {});
  const { result, error } = await until(now => now.id === id && (now.result || now.error) && now);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return result;
}

const dataUrl = file => new Promise((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(reader.result);
  reader.onerror = () => fail(new Error('This image can\u2019t be opened. Try another file.'));
  reader.readAsDataURL(file);
});

async function analyze({ kind, value, sourceUrl, onText, isResumed }) {
  if (isResumed) return follow(kept.id, onText);
  const id = crypto.randomUUID();
  const input = { kind, sourceUrl, ...(kind === 'image' ? { value: await dataUrl(value), name: value.name } : { value }) };
  const html = kind === 'page' || kind === 'url' ? await pageHtml(value) : undefined;
  await ask('start', { id, input, html });
  return follow(id, onText);
}

async function lookUp({ claim }) {
  const { claim_id } = claim;
  const turn = await ask('check', { id: kept?.id, claim });
  const check = await until(({ checks }) => checks[claim_id]?.turn >= turn && checks[claim_id].state !== 'busy' && checks[claim_id]);
  if (check.state === 'failed') throw Object.assign(new Error(check.message), { usage: check.usage });
  return check.result;
}

// ── Images from the page ──

const PASTE_IT = 'Copy it and paste it here, or save it and choose the file.';

/** Images often come from another site that doesn't let us load them. A backend can, without a permission for that site. */
async function loadImage(url) {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    if (res.ok && blob.type.startsWith('image/')) return blob;
  } catch {
    // tried again below
  }
  if (settings.isDirect || !/^https?:/.test(url)) throw new Error(`Chrome doesn\u2019t let us load this image. ${PASTE_IT}`);
  await settings.needAccess();
  const options = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) };
  const res = await fetch(`${settings.API}/image`, options).catch(() => null);
  if (res?.ok) return res.blob();
  const { error } = await res?.json().catch(() => ({})) ?? {};
  throw new Error(`${error?.message || 'This image could not be loaded.'} ${PASTE_IT}`);
}

async function fillImage(url) {
  screen.fill('image', null);
  try {
    const blob = await loadImage(url);
    screen.fill('image', new File([blob], 'image', { type: blob.type }));
  } catch (e) {
    screen.warn(e.message);
  }
}

// ── Start ──

/** What was clicked to get here: the button in the toolbar, or something in the right-click menu. */
async function takeClick({ kind, value }) {
  await session.remove(CLICKED);
  const current = await lookAtTab({ clicked: true });
  screen.setCurrent(current);
  if (kind === 'image') await fillImage(value);
  else if (kind === 'text') screen.fill('text', value, current.url);
  else if (kind === 'page') screen.fill('page');
}

const { [CLICKED]: clicked } = await session.get(CLICKED);
kept = await ask('open');
screen = mountProof(document.getElementById('app'), {
  analyze,
  lookUp,
  settings,
  forget: () => {
    waiting.forEach(fail => fail(new DOMException('Stopped', 'AbortError')));
    waiting.clear();
    kept = undefined;
    ask('stop');
  },
  current: await lookAtTab({ clicked: Boolean(clicked) }),
  shortcuts: {
    text: { label: 'Use selected text', get: selectedText, empty: 'Select some text on the page first, then click the RealiseRisk button in Chrome\u2019s toolbar.' },
  },
});

session.onChanged.addListener(changes => {
  if (changes[CLICKED]?.newValue) takeClick(changes[CLICKED].newValue);
});
chrome.tabs.onActivated.addListener(info => { if (info.windowId === windowId) showTab(); });
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tab?.id && (change.status || change.title || change.url)) showTab(); });

if (kept && (!clicked || clicked.kind === 'button')) {
  const { input, result, since, checks, used } = kept;
  const isImage = input.kind === 'image';
  const picture = isImage && await (await fetch(input.value)).blob();
  const value = isImage ? new File([picture], input.name, { type: picture.type }) : input.value;
  screen.resume({ ...input, value, since, checks, used, isDone: Boolean(result) });
}
if (clicked) await takeClick(clicked);
