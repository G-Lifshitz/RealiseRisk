// The RealiseRisk screen, shared by the web app and the extension: input, reading, results and settings.
import { checksSummary, checkStatus, findingAmount, ratingAfter, worthChecking } from './checks.js';
import { costLine } from './cost.js';
import { articlePieces, linkPieces, picturePieces, withoutSite } from './cuttings.js';
import { el, link, logo, pen, prefersStill, wait } from './dom.js';
import { buildDoc, cutNote, factsFor, headline, levelLabel, missingFrom, ratingNote, typeLabel } from './marks.js';
import { noticeFor, receiverKey, receiverOf } from './notice.js';
import { Page } from './page.js';
import { rng, strokesFor } from './pen.js';
import { readyPicture } from './picture.js';
import { Pile } from './pile.js';
import { Printer } from './printer.js';
import { renderSettings } from './settings-panel.js';

const KINDS = {
  page: { label: 'This page', go: 'Check this story' }, // the one the extension is opened on
  text: { label: 'Paste text', go: 'Check this text' },
  url: { label: 'Paste link', go: 'Check this link' },
  image: { label: 'Add image', go: 'Check this image' },
};
const FIRST = { text: 'Reading', url: 'Opening the link', image: 'Looking at the image' };
const MAX_READ = 24_000; // the part of it that is analyzed, as in backend/analysis.py
const NEEDS_SETTINGS = ['no_access', 'not_configured', 'invalid_key', 'no_credit', 'model_not_found'];
const MAX_TEXT = 200_000; // characters, as in backend/models.py
const AT_ONCE = 2; // look-ups running at the same time
const PART = 'cubic-bezier(.4,0,.12,1)';
const TITLE_ROOM = 236; // pixels
const REPOSITORY = 'https://github.com/G-Lifshitz/RealiseRisk';
/** The same words as a sentence, and as a row with an amount. Each look shows one of the two. */
const saidAndListed = (text, name, amount) => [
  el('span', { class: 'said', textContent: text }),
  el('span', { class: 'listed' }, el('span', { textContent: name }), el('i'), el('b', { textContent: amount })),
];
const siteOf = url => new URL(url).hostname.replace(/^www\./, '');

/**
 * Build the screen inside `root`.
 * analyze({ kind, value, sourceUrl, signal, onText }): runs a check and returns the API's result. `value` is a string or an
 *   image File. It calls onText with the text and title of a link once they are known.
 * lookUp({ claim, sourceUrl, signal }): compares one claim with other sources and returns the API's result.
 * settings: the RealiseRiskSettings object. In the extension it also says isDirect, when checks run without the backend.
 * samples: [{ label, about, text, result, checks }] that work without a backend.
 * current: { url, title, isClosed } of the page the reader is on, to check it with one click. Without a url we don't have
 *   access to it, and with isClosed we can't get it. Leave it out where there is no such page.
 * shortcuts: { text: { label, get, empty } } to fill a field from the current page.
 * forget(): called when a check is stopped or its result is left.
 * Returns { fill(kind, value, from), warn(message), setCurrent(current), resume(check) }. `from` is the address of the page
 *   a text was selected on. resume shows a check that was started before, and calls analyze with isResumed.
 */
export function mountProof(root, { analyze, lookUp, settings, samples = [], shortcuts = {}, current = null, forget }) {
  const $ = {};
  const named = (name, node) => ($[name] = node);
  let kind = current ? 'page' : 'text';
  let state = 'input'; // 'input' | 'waiting' | 'marking' | 'results'
  let picture = null; // { file, url }
  let excerpt = null; // { text, from }, when the text was selected on a page
  let run = 0; // goes up with every check, so an old one can tell it is no longer wanted
  let request = null;
  let page = null;
  let doc = null;
  let openKey = null;
  let ticked = new Set();
  let answerNotice = null; // closes the notice, when it is open
  let show; // what moves while waiting: a Pile of cuttings or a Printer
  let pieces; // what it shows

  // ── Screen ──

  const grow = (name, className, ...children) => named(name, el('div', { class: className }, el('div', {}, children)));
  const shortcut = name => shortcuts[name] && link(shortcuts[name].label, async () => {
    const value = await shortcuts[name].get();
    if (value) fill(name, value, current?.url);
    else warn(shortcuts[name].empty);
  });

  const kindSwitch = named('kinds', el('nav', { class: 'kinds', 'aria-label': 'Check something else' },
    Object.entries(KINDS).filter(([id]) => current || id !== 'page').map(([id, { label }]) => {
      const button = el('button', { type: 'button', textContent: label, onclick: () => setKind(id, { focus: true }) });
      button.dataset.kind = id;
      return button;
    })));

  const verdict = named('verdict', el('section', { class: 'verdict', hidden: true, 'aria-label': 'Result' },
    named('status', el('p', { class: 'status', role: 'status' })),
    named('elsewhere', el('p', { class: 'elsewhere', hidden: true })),
    grow('rating', 'grow rating',
      named('headline', el('h1', { tabIndex: -1 })),
      named('ratingNote', el('p', { class: 'rating-note' })),
      named('summary', el('p', { class: 'sum' })),
      named('cut', el('p', { class: 'cut' }))),
    named('tally', el('ol', { class: 'tally' })),
    named('looked', el('p', { class: 'looked', role: 'status' })),
    named('cost', el('p', { class: 'cost', hidden: true })),
    grow('footnote', 'grow', el('p', { class: 'sample-note', textContent: 'This is a sample result, written in advance.' }))));

  const settingsPart = named('settings', el('section', { class: 'part settings', id: 'settings', 'aria-label': 'Settings' },
    el('div', {}, el('div', { class: 'part-in' },
      el('header', {}, el('h3', { textContent: 'Settings' }), link('Close', () => showSettings(false))),
      named('settingsBody', el('div'))))));

  const pagePane = current && named('pagePane', el('div', { class: 'this-page' },
    named('from', el('p', { class: 'from' })),
    named('title', el('h2', { dir: 'auto' })),
    named('pageNote', el('p', { class: 'pane-note' }))));

  const textPane = named('textPane', el('div', {},
    named('text', el('textarea', {
      'aria-label': 'Text to check', placeholder: 'Paste the text you want to check', spellcheck: false, dir: 'auto',
    })),
    shortcut('text')));

  const urlPane = named('urlPane', el('div', {},
    named('url', el('input', {
      class: 'linkfield', type: 'url', 'aria-label': 'Link to check', placeholder: 'Paste a link', spellcheck: false,
    })),
    named('linkNote', el('p', { class: 'pane-note' }))));

  const removeImage = link('Remove image', () => {
    setPicture(null);
    $.pick.focus();
  });
  const imagePane = named('imagePane', el('div', {},
    named('drop', el('div', { class: 'drop' },
      el('b', { textContent: 'Drop an image here' }),
      named('pick', link('Choose a file', () => $.file.click())))),
    named('pic', el('div', { class: 'pic', hidden: true },
      named('picImage', el('img', { alt: 'Image to check' })),
      el('p', { class: 'pane-note' }, removeImage))),
    named('file', el('input', { type: 'file', accept: 'image/*,.heic,.heif', hidden: true }))));

  // A hosted copy has no backend, so it only shows the samples: what RealiseRisk does, and then a choice.
  const isDemo = settings.HOSTED;
  const about = isDemo && el('div', { class: 'about' },
    el('h2', { textContent: 'RealiseRisk marks the claims in what you read, says how risky each one is, and shows what other sources say.' }));

  const strip = named('strip', el('main', { class: 'strip' },
    about,
    el('div', { class: 'field' },
      grow('source', 'grow source', named('sourceLine', el('div', { class: 'source-in' }))),
      grow('missing', 'grow missing', named('missingList', el('ul'))),
      el('div', { class: 'cell' }, pagePane, textPane, urlPane, imagePane, named('lines', el('div', { class: 'lines' })),
        named('show', el('div', { class: 'show', hidden: true, 'aria-hidden': 'true' })))),
    named('notice', el('section', { class: 'notice', hidden: true, 'aria-label': 'Before the first check' })),
    named('actions', el('div', { class: 'actions' },
      named('go', el('button', { type: 'button', class: 'go' })),
      named('hint', el('span', { class: 'hint', role: 'status' })))),
    named('foot', el('section', { class: 'foot', hidden: true, 'aria-label': 'About the whole text' }))));

  const tools = el('div', { class: 'tools' },
    named('again', link(isDemo ? 'All samples' : 'New check', () => back(), { hidden: true })),
    named('settingsButton', link('Settings', () => showSettings(!isSettingsOpen()), {
      'aria-expanded': 'false', 'aria-controls': 'settings',
    })));

  function trySample(sample) {
    fill('text', sample.text);
    if (isDemo) return carryOut(sample.text, { sample });
    if (!prefersStill()) {
      $.text.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }],
        { duration: 420, easing: 'cubic-bezier(.3,.6,.2,1)' });
    }
    $.go.focus({ preventScroll: true });
  }
  const sampleList = named('samples', el('section', { class: 'samples', hidden: !samples.length },
    el('h2', { textContent: isDemo ? 'Pick a sample to see it at work' : 'Or try a sample' }),
    samples.map(sample => el('button', { type: 'button', onclick: () => trySample(sample) },
      el('b', { textContent: sample.label }), el('span', { textContent: sample.about }))),
    isDemo && el('p', { class: 'own' }, 'Their results were written in advance. To check your own articles, posts and images, ',
      el('a', { href: REPOSITORY, textContent: 'run RealiseRisk on your computer' }), '.')));

  const table = el('div', { class: isDemo ? 'table demo' : 'table' },
    el('header', { class: 'mast' }, logo(), tools), settingsPart, verdict, strip, kindSwitch, sampleList);
  root.replaceChildren(table);

  /** CSS lays the page out by this. */
  function setState(next) {
    state = next;
    table.dataset.state = next;
    showElsewhere();
  }

  // ── The page the reader is on ──

  function setCurrent(next) {
    current = next;
    showPage();
    showElsewhere();
  }

  function showPage() {
    const { url, title, isClosed } = current;
    $.from.textContent = url ? `You\u2019re reading ${siteOf(url)}` : '';
    $.from.hidden = !url;
    $.title.textContent = url ? withoutSite(title || '') || siteOf(url)
      : isClosed ? 'Chrome doesn\u2019t let extensions read this page' : 'Check the page you\u2019re on';
    $.pageNote.textContent = url ? '' : isClosed ? 'Open an article, or paste its text or link here.'
      : 'Click the RealiseRisk button in Chrome\u2019s toolbar. That lets it read this tab, and no other.';
    $.pageNote.hidden = Boolean(url);
    if (state === 'input') $.go.hidden = kind === 'page' && !url;
    fitTitle();
  }

  /** The result stays when the reader goes to another page, so say which one it is about. */
  function showElsewhere() {
    const about = (state === 'marking' || state === 'results') && doc.sourceUrl;
    const bare = url => url.split('#')[0];
    $.elsewhere.hidden = !current || !about || bare(about) === bare(current.url);
    if ($.elsewhere.hidden) return;
    $.elsewhere.replaceChildren(`About a page on ${siteOf(about)}, not the one in this tab.`, ...(current.url ? [link('Check this page', () => {
      back();
      setKind('page', { focus: true });
    })] : []));
  }

  // ── Input ──

  function setKind(next, { focus = false } = {}) {
    answerNotice?.(false);
    kind = next;
    $.kinds.querySelectorAll('button').forEach(button => { button.hidden = button.dataset.kind === kind; });
    if (current) $.pagePane.hidden = kind !== 'page';
    $.go.hidden = kind === 'page' && !current.url;
    $.textPane.hidden = kind !== 'text';
    $.urlPane.hidden = kind !== 'url';
    $.imagePane.hidden = kind !== 'image';
    showLinkNote();
    $.go.textContent = kind === 'page' && settings.look.now === 'receipts' ? 'Get the receipts' : KINDS[kind].go;
    hint('');
    if (focus) ({ page: $.go, image: $.pick }[kind] || $[kind]).focus({ preventScroll: true });
    fitText();
    fitTitle();
  }

  function showLinkNote() {
    $.linkNote.textContent = settings.isDirect ? 'Only the page in this tab. To check another one, open it first.'
      : settings.VIDEOS ? 'Articles, posts and videos.' : 'Articles and posts. For a video, use the RealiseRisk web app.';
  }

  function fill(name, value, from) {
    if (state !== 'input') back();
    setKind(name);
    if (name === 'image') takePicture(value);
    else if (name !== 'page') $[name].value = value;
    if (name === 'text') excerpt = from ? { text: value.trim(), from } : null;
    fitText();
  }

  function setPicture(file) {
    if (picture) URL.revokeObjectURL(picture.url);
    picture = file && { file, url: URL.createObjectURL(file) };
    $.drop.hidden = Boolean(file);
    $.pic.hidden = !file;
    if (file) $.picImage.src = picture.url;
    $.file.value = '';
    hint('');
  }

  /** Show an image, in a format the AI can read. */
  async function takePicture(file) {
    try {
      setPicture(file && await readyPicture(file));
    } catch (e) {
      setPicture(null);
      warn(e.message);
    }
  }

  function takeFile(file) {
    // Some browsers don't know the type of an iPhone photo.
    if (file?.type.startsWith('image/') || /\.hei[cf]$/i.test(file?.name)) takePicture(file);
    else if (file) warn('This file is not an image.');
  }

  function fitText() {
    $.text.style.height = 'auto';
    $.text.style.height = `${$.text.scrollHeight}px`;
  }

  /** A long title gets smaller type, so the button stays in view. */
  function fitTitle() {
    if (kind !== 'page') return;
    for (const size of [1, 0.86, 0.74, 0.64, 0.55]) {
      $.title.style.setProperty('--fit', size);
      if ($.title.offsetHeight <= TITLE_ROOM) break;
    }
  }

  function hint(message, isWarning = false, ...extra) {
    $.hint.className = isWarning ? 'hint warn' : 'hint';
    $.hint.replaceChildren(message, ...extra);
  }

  function warn(message, field, ...extra) {
    hint(message, true, ...extra);
    field?.focus({ preventScroll: true });
  }

  /** What to check, or null after telling the reader what is wrong with it. */
  function readInput() {
    if (kind === 'page') return current.url;
    if (kind === 'text') {
      const value = $.text.value.trim();
      if (value.length > MAX_TEXT) return warn(`This text is too long. The most is ${MAX_TEXT.toLocaleString('en')} characters, and it has ${value.length.toLocaleString('en')}.`, $.text);
      return value || warn('Paste some text first.', $.text);
    }
    if (kind === 'url') {
      const value = $.url.value.trim();
      const full = /^https?:\/\//i.test(value) ? value : `https://${value}`;
      return /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(full) ? full : warn('Enter a full link, such as https://example.com/article', $.url);
    }
    return picture?.file || warn('Choose an image first.', $.pick);
  }

  // ── Checking ──

  /** Who gets what is checked, as notice.js calls them, or null. */
  async function receiverNow(options) {
    const receiver = receiverOf(await settings.providers(options), await settings.load());
    return receiver && { ...receiver, isFree: await settings.usesFreeModel?.() };
  }

  /**
   * Before the first check, and again when the provider changes: say where things go, and wait for a yes.
   * Returns false if the reader doesn't agree. Nothing is sent before.
   */
  async function mayGo() {
    const receiver = await receiverNow({ fresh: true });
    if (!receiver || settings.agreed.to === receiverKey(receiver)) return true; // without a provider, the check says what to do
    const { title, lines, yes } = noticeFor(receiver, {
      lookUp: settings.lookUp.on, readsPages: Boolean(current), isDirect: settings.isDirect, videos: settings.VIDEOS,
    });
    const isYes = await new Promise(answer => {
      answerNotice = answer;
      $.notice.replaceChildren(
        el('h2', { tabIndex: -1, textContent: title }),
        ...lines.map(textContent => el('p', { textContent })),
        el('p', { class: 'quiet', textContent: `We ask once, and again if you change the AI provider${settings.usesFreeModel ? ' or start using free models' : ''}.` }),
        el('button', { type: 'button', class: 'go', textContent: yes, onclick: () => answer(true) }),
        el('div', { class: 'notice-other' }, link('Cancel', () => answer(false)), link('Change the provider', () => showSettings(true))));
      showNotice(true);
      $.notice.firstChild.focus({ preventScroll: true }); // not the button, so a second Enter can't agree unread
    });
    answerNotice = null;
    showNotice(false);
    if (!isYes) return false;
    settings.agreed.to = receiverKey(receiver);
    return mayGo(); // the provider may have been changed in the meantime
  }

  function showNotice(open) {
    $.notice.hidden = !open;
    table.classList.toggle('asking', open);
  }

  let isAsking = false;

  async function check() {
    if (state !== 'input') return back();
    if (isAsking) return;
    const value = readInput();
    if (!value) return;
    hint('');
    const same = text => text.replace(/\s+/g, ' ').trim();
    const sample = kind === 'text' ? samples.find(s => same(s.text) === same(value)) : undefined;
    if (!sample) {
      isAsking = true;
      try {
        if (!await mayGo() || state !== 'input') return;
      } catch (e) {
        fail(e);
        return;
      } finally {
        isAsking = false;
      }
    }
    await carryOut(value, { sample });
  }

  /** Go on with a check that was started before this screen was opened, or show its result. */
  function resume({ kind: was, value, sourceUrl, ...resumed }) {
    if (was === 'image') setPicture(value);
    else if (was !== 'page') $[was].value = value;
    if (was === 'text') excerpt = sourceUrl ? { text: value, from: sourceUrl } : null;
    setKind(was);
    return carryOut(value, { resumed });
  }

  /** resumed: { since, checks, used, isDone }, for a check that was started before. */
  async function carryOut(value, { sample, resumed }) {
    const isLink = kind === 'url' || kind === 'page';
    const id = ++run;
    const isCurrent = () => id === run;
    const pictureAt = !resumed && kind === 'image' && $.picImage.getBoundingClientRect();
    setState('waiting');
    ticked = new Set();
    openKey = null;
    page = null;
    showSettings(false);
    hint('');
    $.kinds.hidden = $.samples.hidden = true;
    $.verdict.hidden = $.status.hidden = false;
    $.tally.replaceChildren();
    $.looked.textContent = '';
    $.cost.hidden = true;
    $.rating.classList.remove('on');
    $.footnote.classList.remove('on');
    $.go.textContent = 'Stop';
    $.go.hidden = false;
    $.textPane.hidden = $.urlPane.hidden = $.imagePane.hidden = true;
    if (current) $.pagePane.hidden = true;
    scrollTo({ top: 0 });
    showSource(value, pictureAt);

    const selectedOn = kind === 'text' && excerpt?.text === value ? excerpt.from : undefined;
    const sourceUrl = isLink ? value : selectedOn;
    let whole = 0; // characters on the page behind a link
    let result = sample?.result;
    if (!result) {
      let isOpen = !isLink;
      const slow = tellProgress(isCurrent, resumed?.since, () => (isOpen && isLink ? 'Reading' : FIRST[isLink ? 'url' : kind]));
      pieces = kind === 'text' ? articlePieces(value, '', sourceUrl) : isLink ? linkPieces(value) : picturePieces(picture.url);
      if (resumed?.isDone) show = null;
      else startShow();
      request = new AbortController();
      try {
        const onText = (text, title) => {
          if (!isCurrent() || state !== 'waiting') return;
          isOpen = true;
          whole = text.length;
          $.status.textContent = 'Reading';
          pieces = articlePieces(text, title, sourceUrl);
          show?.use(pieces);
        };
        result = await analyze({ kind, value, sourceUrl, signal: request.signal, onText, isResumed: Boolean(resumed) });
        if (isCurrent()) await Promise.all([textFont(result.source_text), show?.clear()]);
      } catch (e) {
        if (isCurrent()) {
          back();
          fail(e);
        }
        return;
      } finally {
        clearInterval(slow);
      }
    } else await textFont(value);
    if (!isCurrent()) return;

    const isStill = prefersStill() || resumed?.isDone; // a result seen before doesn't have to be drawn again
    // What was analyzed. That is only the start of a long text, and nothing at all when there was no usable answer.
    const text = result.source_text ?? (kind === 'text' ? value.slice(0, MAX_READ) : '');
    $.cut.textContent = cutNote(text.length, kind === 'text' ? value.length : whole);
    doc = {
      ...buildDoc(text, result), sample, kind, sourceUrl, isExcerpt: Boolean(selectedOn), risk: result.overall_risk,
      known: resumed?.checks || {}, // look-ups from before this screen was opened
      used: resumed?.isDone ? resumed.used : [result.usage], // and of every look-up that has ended
    };
    setState('marking');
    $.status.textContent = 'Marking';
    layPage(doc);
    $.lines.classList.add('reading');
    if (!sample && !isStill) {
      $.lines.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(-20px -400px -20px -40px)' }],
        { duration: 700, easing: 'cubic-bezier(.4,0,.2,1)' });
      await wait(420);
    } else if (prefersStill()) await wait(300);
    if (!isCurrent()) return;
    if (isStill) {
      page.finishAll();
      doc.claims.forEach(claim => addToTally(claim));
    } else {
      await page.mark(mark => mark.kind === 'claim' && addToTally(mark, true), isCurrent);
      if (!isCurrent()) return;
      doc.loose.forEach(claim => addToTally(claim, true));
    }
    finish();
  }

  function startShow() {
    show?.remove();
    show = settings.look.now === 'receipts' ? new Printer($.show) : new Pile($.show);
    show.use(pieces);
  }

  /** Line breaks depend on the font. Wait for it a little, and lay the page out again if it comes later. */
  function textFont(text) {
    let isLate = false;
    const { font } = getComputedStyle($.lines);
    const loaded = document.fonts.load(font, text || undefined).catch(() => {}).then(() => { if (isLate) layAgain(); });
    return Promise.race([loaded, wait(1200).then(() => { isLate = true; })]);
  }

  function layPage(content) {
    page = new Page($.lines, content, {
      onToggle: toggle, ticked, onLookUp: isDemo ? null : claim => lookUpClaim(claim),
    });
    page.onTick = showTicks;
    $.lines.style.visibility = 'visible';
  }

  function showSource(value, pictureAt) {
    $.source.classList.toggle('on', kind !== 'text');
    if (kind === 'url' || kind === 'page') $.sourceLine.replaceChildren(el('span', { textContent: value, title: value }));
    if (kind !== 'image') return;
    const image = el('img', { src: picture.url, alt: 'The image you checked' });
    $.sourceLine.replaceChildren(image, 'Text found in this image');
    if (prefersStill() || !pictureAt) return;
    // The picture shrinks from where it was into the corner of the page.
    const clip = $.source.firstElementChild;
    clip.style.overflow = 'visible';
    const to = image.getBoundingClientRect();
    const scale = pictureAt.width / (to.width || 104);
    image.animate([
      { transform: `translate(${pictureAt.left - to.left}px, ${pictureAt.top - to.top}px) scale(${scale})`, transformOrigin: '0 0' },
      { transform: 'none', transformOrigin: '0 0' },
    ], { duration: 640, easing: PART }).finished.finally(() => { clip.style.overflow = ''; });
  }

  /** Say what is going on, and be honest when it takes long. */
  function tellProgress(isCurrent, started = Date.now(), first) {
    $.status.textContent = first();
    return setInterval(() => {
      if (!isCurrent()) return;
      const seconds = (Date.now() - started) / 1000;
      const message = seconds > 45 ? 'Still working. Some models take a few minutes'
        : seconds > 12 ? 'Checking the claims. This can take a minute' : first();
      if ($.status.textContent !== message) $.status.textContent = message;
    }, 1000);
  }

  function fail(error) {
    const openSettings = NEEDS_SETTINGS.includes(error.code) && link('Open settings', () => showSettings(true));
    warn(error.message || 'The check failed. Try again.', null, ...(openSettings ? [openSettings] : []));
  }

  /** Put a claim in the list under the verdict. Its mark flies there from the text. */
  function addToTally(claim, animate = false) {
    const key = el('span', { class: `key ${claim.type}` }, pen(strokesFor(claim.type, 34, 8, rng(claim.number + 2))));
    const words = el('span', { class: 't', dir: 'auto', textContent: claim.claim_text });
    const label = el('span', { class: 'harm' }, key,
      el('span', {}, `${levelLabel(claim.type)} harm, ${typeLabel(claim).toLowerCase()}`, el('em')));
    const button = el('button', { type: 'button', 'aria-expanded': 'false', onclick: () => toggle(claim.key) },
      el('span', { class: 'found' }), words, label);
    button.dataset.key = claim.key;
    $.tally.append(el('li', {}, button));
    const count = $.tally.childElementCount;
    $.status.textContent = `Marking. ${count} ${count === 1 ? 'claim' : 'claims'} so far`;
    const source = animate && page.passage(claim.key);
    if (!source) return;
    const from = source.getBoundingClientRect();
    const to = key.getBoundingClientRect();
    const y = Math.max(-60, Math.min(innerHeight + 20, from.bottom)) - to.bottom - 4; // long texts: from just off screen
    key.animate([
      { transform: `translate(${from.left - to.left}px, ${y}px) scaleX(${Math.min(6, from.width / 34)})`, transformOrigin: '0 0' },
      { transform: 'none', transformOrigin: '0 0' },
    ], { duration: 620, easing: 'cubic-bezier(.5,0,.15,1)' });
    words.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
      { duration: 380, delay: 260, fill: 'backwards', easing: 'ease-out' });
  }

  function showTicks(claim) {
    $.tally.querySelector(`[data-key="${claim.key}"] em`).textContent = page.isChecked(claim) ? ', checked by you' : '';
  }

  // ── Other sources ──

  /** Look up the claims that matter most, a few at a time. Samples have theirs written in advance. */
  async function lookUpClaims() {
    const saved = doc.sample?.checks;
    const known = claim => doc.known[claim.claim_id];
    doc.claims.filter(claim => known(claim) && known(claim).state !== 'busy').forEach(claim => setCheck(claim, known(claim)));
    const wanted = saved ? doc.claims.filter(claim => saved[claim.claim_id]) : settings.lookUp.on ? worthChecking(doc.claims) : [];
    const waiting = [...doc.claims.filter(claim => known(claim)?.state === 'busy'), ...wanted.filter(claim => !known(claim))];
    if (!waiting.length) return;
    const id = run;
    request = new AbortController();
    waiting.forEach(claim => setCheck(claim, { state: 'busy' }));
    const next = async () => { // until all are done, or the reader has left this result: each one costs money
      while (waiting.length && id === run) await lookUpClaim(waiting.shift());
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
  }

  /** Whether what is sent now goes to the one the reader agreed to. */
  async function isAgreed() {
    const receiver = await receiverNow();
    return !receiver || settings.agreed.to === receiverKey(receiver);
  }

  async function lookUpClaim(claim) {
    const id = run;
    const saved = doc.sample?.checks?.[claim.claim_id];
    let check;
    setCheck(claim, { state: 'busy' });
    try {
      if (saved) await wait(prefersStill() ? 0 : 1100 + 250 * claim.number);
      if (!saved && !await isAgreed()) throw new Error('You changed the AI provider. Start a new check to use it.');
      if (id !== run) return; // stopped in the meantime, and a new look-up would cost
      request ??= new AbortController();
      const result = saved || await lookUp({ claim, sourceUrl: doc.sourceUrl, signal: request.signal });
      check = { state: 'done', result };
      if (id === run) doc.used.push(result.usage);
    } catch (e) {
      check = { state: 'failed', message: e.message || 'Something went wrong.' };
      if (id === run && e.usage) doc.used.push(e.usage); // it can fail after a part was paid for
    }
    if (id === run) setCheck(claim, check);
  }

  function setCheck(claim, check) {
    doc.checks.set(claim.key, check);
    page.showCheck(claim);
    const { text, tone } = checkStatus(check);
    const found = $.tally.querySelector(`[data-key="${claim.key}"] .found`);
    const [name, amount] = check.state === 'done' ? findingAmount(check.result) : [text, ''];
    found.replaceChildren(...saidAndListed(text, name, amount));
    found.className = `found ${tone}`;
    const checks = [...doc.checks.values()];
    $.looked.textContent = checksSummary(checks);
    showCost();
    const risk = ratingAfter(doc.result.overall_risk, checks);
    showFacts();
    if (risk.level === doc.risk.level) return;
    doc.risk = risk;
    showRating();
  }

  /** What the reader pays their AI provider for this result, look-ups included. */
  function showCost() {
    const isBusy = [...doc.checks.values()].some(check => check.state === 'busy');
    const cost = !doc.sample && costLine(doc.used, isBusy, settings.isDirect ? 'free model' : undefined);
    $.cost.hidden = !cost;
    if (cost) $.cost.replaceChildren(...saidAndListed(`${cost.label}: ${cost.amount}`, cost.label, cost.amount));
  }

  function showRating() {
    $.headline.textContent = headline(doc.risk);
    $.headline.className = doc.risk.level;
    $.ratingNote.textContent = ratingNote(doc.risk);
  }

  /** What is about the whole text, in front of the button that ends the page. */
  function showFacts() {
    $.foot.querySelectorAll('.fact').forEach(fact => fact.remove());
    $.foot.prepend(...factsFor(doc).map(({ title, answer, items }) => el('div', { class: 'fact' },
      el('h2', { textContent: title }), answer && el('p', { class: 'a', textContent: answer }),
      el('ul', {}, items.map(item => el('li', { textContent: item }))))));
  }

  // ── Results ──

  function finish() {
    const { result } = doc;
    setState('results');
    page.enable();
    $.summary.textContent = result.summary;
    $.status.hidden = true;
    $.rating.classList.add('on');
    $.footnote.classList.toggle('on', Boolean(doc.sample));
    showRating();
    showCost();

    const missing = missingFrom(doc, kind);
    $.missingList.replaceChildren(...missing.map(text => {
      const caret = pen(['M1 10.500C3.500 7 5 4 6.300 1 7.800 4.200 9.500 7.300 12 10']);
      caret.setAttribute('class', '');
      return el('li', {}, caret, text);
    }));
    $.missing.classList.toggle('on', missing.length > 0);
    $.actions.hidden = true;
    $.again.hidden = $.foot.hidden = false;
    $.foot.replaceChildren(el('p', { class: 'end' }, link(isDemo ? 'Try another sample' : 'Check something else', () => back())));
    showFacts();
    $.headline.focus({ preventScroll: true });
    lookUpClaims();
  }

  function toggle(key) {
    if (state !== 'results') return;
    openKey = openKey === key ? null : key;
    page.open(openKey);
    $.tally.querySelectorAll('button').forEach(button => button.setAttribute('aria-expanded', button.dataset.key === openKey));
  }

  /** Return to the input with everything still filled in. Also stops a running check. */
  function back() {
    const wasMarked = state === 'results' || state === 'marking';
    const id = ++run;
    forget?.();
    request?.abort();
    request = null;
    show?.remove();
    setState('input');
    openKey = null;
    $.missing.classList.remove('on');
    $.source.classList.remove('on');
    $.foot.hidden = $.verdict.hidden = $.again.hidden = true;
    $.kinds.hidden = $.actions.hidden = false;
    $.samples.hidden = !samples.length;
    setKind(kind);
    const clear = () => {
      if (id !== run) return;
      $.textPane.style.visibility = '';
      $.lines.style.visibility = 'hidden';
      $.lines.className = 'lines';
      $.lines.replaceChildren();
      page = null;
    };
    const still = prefersStill();
    if (wasMarked && kind === 'text' && !still && !isDemo) {
      // The marks are pulled back off the page before the text can be edited again.
      $.textPane.style.visibility = 'hidden';
      page.erase(300);
      setTimeout(clear, 480);
    } else clear();
    scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' });
  }

  // ── Settings ──

  const isSettingsOpen = () => $.settings.classList.contains('on');

  async function showSettings(open) {
    const wasOpen = isSettingsOpen();
    if (open === wasOpen) return;
    $.settingsButton.setAttribute('aria-expanded', open);
    if (open) {
      hint('');
      await renderSettings($.settingsBody, settings, () => textFont($.lines.textContent).then(changeLook));
      scrollTo({ top: 0, behavior: prefersStill() ? 'auto' : 'smooth' });
    } else if ($.settings.contains(document.activeElement)) $.settingsButton.focus({ preventScroll: true });
    $.settings.classList.toggle('on', open);
    showLinkNote();
    if (open) setTimeout(() => $.settings.querySelector('input:checked')?.focus({ preventScroll: true }), 30);
  }

  // ── Events ──

  $.go.onclick = check;
  $.text.addEventListener('input', () => {
    fitText();
    hint('');
  });
  $.text.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) check();
  });
  $.url.addEventListener('input', () => hint(''));
  $.url.addEventListener('keydown', e => {
    if (e.key === 'Enter') check();
  });
  $.file.addEventListener('change', () => takeFile($.file.files[0]));
  for (const name of ['dragover', 'dragleave', 'drop']) {
    $.drop.addEventListener(name, e => {
      e.preventDefault();
      $.drop.classList.toggle('over', name === 'dragover');
      if (name === 'drop') takeFile(e.dataTransfer.files[0]);
    });
  }
  document.addEventListener('paste', e => {
    const file = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
    if (file && state === 'input' && !isDemo) fill('image', file);
  });

  $.lines.addEventListener('click', e => {
    const passage = e.target.closest('.m, .loose');
    if (passage && getSelection().isCollapsed) toggle(passage.dataset.key);
  });
  $.lines.addEventListener('keydown', e => {
    const passage = e.target.closest('.m');
    if (!passage) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle(passage.dataset.key);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = [...$.lines.querySelectorAll('.m[role=button]')];
      all[(all.indexOf(passage) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (isSettingsOpen()) showSettings(false);
    else if (answerNotice) answerNotice(false);
    else if (state === 'waiting' || state === 'marking') back();
    else if (openKey) {
      const key = openKey;
      toggle(key);
      page.focus(key);
    } else return;
    e.preventDefault();
  });

  function changeLook() {
    if (state === 'waiting' && !$.show.hidden) startShow();
    if (state === 'input') setKind(kind);
    layAgain();
  }

  /** Break the lines again, for a new width or font. */
  function layAgain() {
    fitText();
    fitTitle();
    if (state === 'waiting') show?.placeAgain();
    if (!page) return;
    if (state === 'marking') run++; // stops the animation, and the results appear at once
    if (state === 'marking' || state === 'results') {
      const key = openKey;
      layPage(doc);
      page.finishAll();
      if (state === 'marking') {
        $.tally.replaceChildren();
        doc.claims.forEach(claim => addToTally(claim));
        finish();
      } else {
        page.enable();
      }
      if (key) page.open(key);
    }
  }

  let width = innerWidth;
  let settled;
  addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    clearTimeout(settled); // the edge of the side panel can be dragged
    settled = setTimeout(layAgain, 80);
  });

  setState('input');
  if (current) showPage();
  setKind(kind);
  document.fonts.ready.then(() => {
    fitText();
    fitTitle();
  });
  return { fill, warn, setCurrent, resume };
}
