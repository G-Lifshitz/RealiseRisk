// The RealiseRisk screen, shared by the web app and the extension: input, reading, results and settings.
import { checksSummary, checkStatus, ratingAfter, worthChecking } from './checks.js';
import { el, link, logo, pen, prefersStill, wait } from './dom.js';
import { buildDoc, confidence, factsFor, headline, levelLabel, missingFrom, typeLabel } from './marks.js';
import { Page } from './page.js';
import { rng, rule, strokesFor, wave } from './pen.js';
import { renderSettings } from './settings-panel.js';

const KINDS = {
  text: { label: 'Text', go: 'Check this text' },
  url: { label: 'Link', go: 'Check this link' },
  image: { label: 'Image', go: 'Check this image' },
};
const FIRST = { text: 'Reading', url: 'Opening the link', image: 'Looking at the image' };
const NEEDS_SETTINGS = ['not_configured', 'invalid_key', 'no_credit', 'model_not_found'];
const AT_ONCE = 2; // look-ups running at the same time
const PART = 'cubic-bezier(.4,0,.12,1)';

/**
 * Build the screen inside `root`.
 * analyze({ kind, value, sourceUrl, signal, onText }): runs a check and returns the API's result. `value` is a string or an
 *   image File. It calls onText with the text of a link once that is known.
 * lookUp({ claim, sourceUrl, signal }): compares one claim with other sources and returns the API's result.
 * settings: the RealiseRiskSettings object.
 * samples: [{ label, about, text, result, checks }] that work without a backend.
 * shortcuts: { text | url: { label, get, from } } to fill a field from somewhere else, such as the current page.
 * Returns { fill(kind, value, from), warn(message) }. `from` is the address of the page a text was selected on.
 */
export function mountProof(root, { analyze, lookUp, settings, samples = [], shortcuts = {}, kind: firstKind = 'text' }) {
  const $ = {};
  const named = (name, node) => ($[name] = node);
  let kind = firstKind;
  let state = 'input'; // 'input' | 'waiting' | 'marking' | 'results'
  let picture = null; // { file, url }
  let excerpt = null; // { text, from }, when the text was selected on a page
  let run = 0; // goes up with every check, so an old one can tell it is no longer wanted
  let request = null;
  let page = null;
  let doc = null;
  let openKey = null;
  let ticked = new Set();
  let layWaitingPage;

  // ── Screen ──

  const grow = (name, className, ...children) => named(name, el('div', { class: className }, el('div', {}, children)));
  const shortcut = name => shortcuts[name] && link(shortcuts[name].label, async () => {
    const value = await shortcuts[name].get();
    if (value) fill(name, value, shortcuts[name].from);
    else warn(shortcuts[name].empty);
  });

  const kindSwitch = named('kinds', el('div', { class: 'kinds', role: 'radiogroup', 'aria-label': 'What to check' },
    Object.entries(KINDS).map(([id, { label }]) => {
      const button = el('button', { type: 'button', role: 'radio', textContent: label });
      button.dataset.kind = id;
      return button;
    })));

  const verdict = named('verdict', el('section', { class: 'verdict', hidden: true, 'aria-label': 'Result' },
    named('status', el('p', { class: 'status', role: 'status' })),
    grow('rating', 'grow',
      named('headline', el('h1', { tabIndex: -1 })),
      named('confidence', el('p', { class: 'conf' })),
      named('summary', el('p', { class: 'sum' }))),
    named('tally', el('ol', { class: 'tally' })),
    named('looked', el('p', { class: 'looked', role: 'status' })),
    grow('footnote', 'grow', el('p', { class: 'sample-note', textContent: 'This is a sample result, written in advance.' }))));

  const settingsPart = named('settings', el('section', { class: 'part settings', id: 'settings', 'aria-label': 'Settings' },
    el('div', {}, el('div', { class: 'part-in' },
      el('header', {}, el('h3', { textContent: 'AI provider' }), link('Close', () => showSettings(false))),
      named('settingsBody', el('div'))))));

  const textPane = named('textPane', el('div', {},
    named('text', el('textarea', {
      'aria-label': 'Text to check', placeholder: 'Paste the text you want to check', spellcheck: false, dir: 'auto',
    })),
    shortcut('text')));

  const urlPane = named('urlPane', el('div', {},
    named('url', el('input', {
      class: 'linkfield', type: 'url', 'aria-label': 'Link to check', placeholder: 'Paste a link', spellcheck: false,
    })),
    el('p', { class: 'pane-note' }, 'Articles, posts and videos. ', shortcut('url'))));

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
    named('file', el('input', { type: 'file', accept: 'image/*', hidden: true }))));

  const strip = named('strip', el('main', { class: 'strip' },
    settingsPart,
    el('div', { class: 'field' },
      grow('source', 'source', named('sourceLine', el('div', { class: 'source-in' }))),
      grow('missing', 'missing', named('missingList', el('ul'))),
      el('div', { class: 'cell' }, textPane, urlPane, imagePane, named('lines', el('div', { class: 'lines' })))),
    named('actions', el('div', { class: 'actions' },
      named('go', el('button', { type: 'button', class: 'go' })),
      named('hint', el('span', { class: 'hint', role: 'status' })))),
    named('foot', el('section', { class: 'foot', hidden: true, 'aria-label': 'About the whole text' }))));

  const tools = el('div', { class: 'tools' },
    named('again', link('New check', () => back(), { hidden: true })),
    named('settingsButton', link('Settings', () => showSettings(!isSettingsOpen()), {
      'aria-expanded': 'false', 'aria-controls': 'settings',
    })));

  function trySample(sample) {
    fill('text', sample.text);
    if (!prefersStill()) {
      $.text.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }],
        { duration: 420, easing: 'cubic-bezier(.3,.6,.2,1)' });
    }
    $.go.focus({ preventScroll: true });
  }
  const sampleList = named('samples', el('section', { class: 'samples', hidden: !samples.length },
    el('h2', { textContent: 'Or try a sample' }),
    samples.map(sample => el('button', { type: 'button', onclick: () => trySample(sample) },
      el('b', { textContent: sample.label }), el('span', { textContent: sample.about })))));

  root.replaceChildren(el('div', { class: 'table' },
    el('div', { class: 'left' }, el('div', { class: 'brand' }, logo()), kindSwitch, verdict),
    strip,
    el('div', { class: 'right' }, tools, sampleList)));

  // ── Input ──

  function setKind(next, { focus = false } = {}) {
    kind = next;
    $.kinds.querySelectorAll('button').forEach(button => {
      const chosen = button.dataset.kind === kind;
      button.setAttribute('aria-checked', chosen);
      button.tabIndex = chosen ? 0 : -1;
    });
    $.textPane.hidden = kind !== 'text';
    $.urlPane.hidden = kind !== 'url';
    $.imagePane.hidden = kind !== 'image';
    $.go.textContent = KINDS[kind].go;
    hint('');
    if (focus && kind !== 'image') $[kind].focus({ preventScroll: true });
    fitText();
  }

  function fill(name, value, from) {
    if (state !== 'input') back();
    setKind(name);
    if (name === 'image') setPicture(value);
    else $[name].value = value;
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

  function takeFile(file) {
    if (file?.type.startsWith('image/')) setPicture(file);
    else if (file) warn('This file is not an image.');
  }

  function fitText() {
    $.text.style.height = 'auto';
    $.text.style.height = `${$.text.scrollHeight}px`;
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
    if (kind === 'text') {
      const value = $.text.value.trim();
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

  async function check() {
    if (state !== 'input') return back();
    const value = readInput();
    if (!value) return;
    const same = text => text.replace(/\s+/g, ' ').trim();
    const sample = kind === 'text' ? samples.find(s => same(s.text) === same(value)) : undefined;
    if (!sample && settings.HOSTED) {
      warn('This online demo only shows the samples. To check your own content, run RealiseRisk on your computer.');
      return;
    }

    const id = ++run;
    const isCurrent = () => id === run;
    const pictureAt = kind === 'image' && $.picImage.getBoundingClientRect();
    state = 'waiting';
    ticked = new Set();
    openKey = null;
    page = null;
    showSettings(false);
    hint('');
    $.kinds.hidden = $.samples.hidden = true;
    $.verdict.hidden = $.status.hidden = false;
    $.tally.replaceChildren();
    $.looked.textContent = '';
    $.rating.classList.remove('on');
    $.footnote.classList.remove('on');
    $.go.textContent = 'Stop';
    $.textPane.hidden = $.urlPane.hidden = $.imagePane.hidden = true;
    scrollTo({ top: 0 });
    showSource(value, pictureAt);

    const selectedOn = kind === 'text' && excerpt?.text === value ? excerpt.from : undefined;
    const sourceUrl = kind === 'url' ? value : selectedOn;
    let isTextShown = kind === 'text';
    let result = sample?.result;
    if (!result) {
      let text = kind === 'text' ? value : '';
      let stopReading;
      layWaitingPage = () => {
        stopReading?.();
        layPage({ text, marks: [], loose: [] });
        $.lines.classList.toggle('waiting', !text);
        if (text) stopReading = page.startReading();
        else page.caret.style.opacity = 1;
      };
      const slow = tellProgress(isCurrent, () => (kind === 'url' && isTextShown ? 'Reading' : FIRST[kind]));
      request = new AbortController();
      try {
        const onText = async found => {
          await textFont(found);
          if (!isCurrent() || state !== 'waiting') return;
          text = found;
          isTextShown = true;
          layWaitingPage();
          $.status.textContent = 'Reading';
        };
        const answer = analyze({ kind, value, sourceUrl, signal: request.signal, onText });
        answer.catch(() => {}); // reported below, even if it comes while the font loads
        await textFont(text);
        if (isCurrent()) layWaitingPage();
        result = await answer;
        await textFont(result.source_text);
      } catch (e) {
        if (isCurrent()) {
          back();
          fail(e);
        }
        return;
      } finally {
        clearInterval(slow);
        stopReading?.();
      }
    } else await textFont(value);
    if (!isCurrent()) return;

    state = 'marking';
    $.status.textContent = 'Marking';
    const text = kind === 'text' ? value : result.source_text || '';
    doc = { ...buildDoc(text, result), sample, kind, sourceUrl, isExcerpt: Boolean(selectedOn), risk: result.overall_risk };
    layPage(doc);
    $.lines.classList.add('reading');
    if (!isTextShown && !prefersStill()) {
      $.lines.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(-20px -400px -20px -40px)' }],
        { duration: 700, easing: 'cubic-bezier(.4,0,.2,1)' });
      await wait(420);
    } else if (prefersStill()) await wait(300);
    if (!isCurrent()) return;
    if (prefersStill()) {
      page.finishAll();
      doc.claims.forEach(claim => addToTally(claim));
    } else {
      await page.mark(mark => mark.kind === 'claim' && addToTally(mark, true), isCurrent);
      if (!isCurrent()) return;
      doc.loose.forEach(claim => addToTally(claim, true));
    }
    finish();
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
      onToggle: toggle, ticked, onLookUp: settings.HOSTED ? null : claim => lookUpClaim(claim),
    });
    page.onTick = showTicks;
    $.lines.style.visibility = 'visible';
  }

  function showSource(value, pictureAt) {
    $.source.classList.toggle('on', kind !== 'text');
    if (kind === 'url') $.sourceLine.replaceChildren(value);
    if (kind !== 'image') return;
    const image = el('img', { src: picture.url, alt: 'The image you checked' });
    $.sourceLine.replaceChildren(image, 'Text found in this image');
    if (prefersStill()) return;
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
  function tellProgress(isCurrent, first) {
    const started = Date.now();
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
    const label = el('span', { class: 't' }, el('b', { textContent: levelLabel(claim.type) }),
      ` harm, ${typeLabel(claim).toLowerCase()}`, el('em'), el('span', { class: 'found' }));
    const button = el('button', { type: 'button', 'aria-expanded': 'false', onclick: () => toggle(claim.key) }, key, label);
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
    label.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
      { duration: 300, delay: 580, fill: 'backwards', easing: 'ease-out' });
  }

  function showTicks(claim) {
    $.tally.querySelector(`[data-key="${claim.key}"] em`).textContent = page.isChecked(claim) ? ', checked by you' : '';
  }

  // ── Other sources ──

  /** Look up the claims that matter most, a few at a time. Samples have theirs written in advance. */
  async function lookUpClaims() {
    const saved = doc.sample?.checks;
    const waiting = saved ? doc.claims.filter(claim => saved[claim.claim_id])
      : settings.lookUp.on ? worthChecking(doc.claims) : [];
    if (!waiting.length) return;
    request = new AbortController();
    waiting.forEach(claim => setCheck(claim, { state: 'busy' }));
    const next = async () => {
      while (waiting.length) await lookUpClaim(waiting.shift());
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
  }

  async function lookUpClaim(claim) {
    const id = run;
    const saved = doc.sample?.checks?.[claim.claim_id];
    let check;
    setCheck(claim, { state: 'busy' });
    try {
      if (saved) await wait(prefersStill() ? 0 : 1100 + 250 * claim.number);
      request ??= new AbortController();
      const result = saved || await lookUp({ claim, sourceUrl: doc.sourceUrl, signal: request.signal });
      check = { state: 'done', result };
    } catch (e) {
      check = { state: 'failed', message: e.message || 'Something went wrong.' };
    }
    if (id === run) setCheck(claim, check);
  }

  function setCheck(claim, check) {
    doc.checks.set(claim.key, check);
    page.showCheck(claim);
    const { text, tone } = checkStatus(check);
    const found = $.tally.querySelector(`[data-key="${claim.key}"] .found`);
    found.textContent = text;
    found.className = `found ${tone}`;
    const checks = [...doc.checks.values()];
    $.looked.textContent = checksSummary(checks);
    const risk = ratingAfter(doc.result.overall_risk, checks);
    if (risk.level === doc.risk.level) return;
    doc.risk = risk;
    showRating();
  }

  function showRating(still) {
    $.headline.textContent = headline(doc.risk);
    $.headline.style.setProperty('--c', `var(--${doc.risk.level})`);
    $.confidence.textContent = confidence(doc.risk);
    underline(doc.risk.level, still);
  }

  // ── Results ──

  function finish() {
    const { result } = doc;
    state = 'results';
    page.enable();
    $.summary.textContent = result.summary;
    $.status.hidden = true;
    $.rating.classList.add('on');
    $.footnote.classList.toggle('on', Boolean(doc.sample));
    showRating();
    page.sendCaretTo($.headline);

    const missing = missingFrom(doc, kind);
    $.missingList.replaceChildren(...missing.map(text => {
      const caret = pen(['M1 10.500C3.500 7 5 4 6.300 1 7.800 4.200 9.500 7.300 12 10']);
      caret.setAttribute('class', '');
      return el('li', {}, caret, text);
    }));
    $.missing.classList.toggle('on', missing.length > 0);
    $.actions.hidden = true;
    $.again.hidden = $.foot.hidden = false;
    $.foot.replaceChildren(
      ...factsFor(doc).map(({ title, answer, items }) => el('div', {}, el('h2', { textContent: title }),
        answer && el('p', { class: 'a', textContent: answer }), el('ul', {}, items.map(item => el('li', { textContent: item }))))),
      el('p', { class: 'end' }, link('Check something else', () => back())));
    $.headline.focus({ preventScroll: true });
    lookUpClaims();
  }

  function underline(level, still = prefersStill()) {
    $.headline.querySelector('.pen')?.remove();
    const width = $.headline.offsetWidth;
    const paths = {
      high: [wave(0, width, 0, rng(9))],
      medium: [rule(0, width, -2, rng(4), 0.8), rule(4, width - 3, 4, rng(8), 0.8)],
    }[level] || [rule(0, width, 0, rng(3), 1)];
    const line = pen(paths);
    $.headline.append(line);
    line.querySelectorAll('path').forEach((path, i) => path.animate([{ strokeDashoffset: 1.06 }, { strokeDashoffset: 0 }], {
      duration: still ? 1 : 520, delay: still ? 0 : 380 + i * 160, fill: 'both', easing: 'cubic-bezier(.4,0,.2,1)',
    }));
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
    request?.abort();
    request = null;
    state = 'input';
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
    if (wasMarked && kind === 'text' && !still) {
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
      await renderSettings($.settingsBody, settings);
      scrollTo({ top: 0, behavior: prefersStill() ? 'auto' : 'smooth' });
    } else if ($.settings.contains(document.activeElement)) $.settingsButton.focus({ preventScroll: true });
    $.settings.classList.toggle('on', open);
    if (open) setTimeout(() => $.settings.querySelector('input:checked, .link')?.focus({ preventScroll: true }), 30);
  }

  // ── Events ──

  $.go.onclick = check;
  $.kinds.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (button) setKind(button.dataset.kind, { focus: true });
  });
  $.kinds.addEventListener('keydown', e => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const ids = Object.keys(KINDS);
    setKind(ids[(ids.indexOf(kind) + step + ids.length) % ids.length]);
    $.kinds.querySelector('[aria-checked=true]').focus();
  });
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
  $.picImage.addEventListener('error', () => {
    if (!picture) return;
    setPicture(null);
    warn("This image can't be opened. Try another file.");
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
    if (file && state === 'input') fill('image', file);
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
    else if (state === 'waiting' || state === 'marking') back();
    else if (openKey) {
      const key = openKey;
      toggle(key);
      page.focus(key);
    } else return;
    e.preventDefault(); // Escape would also close the extension popup
  });

  /** Break the lines again, for a new width or font. */
  function layAgain() {
    fitText();
    drawKinds();
    if (!page) return;
    if (state === 'waiting') layWaitingPage();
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
        underline(doc.risk.level, true);
      }
      if (key) page.open(key);
    }
  }

  let width = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    layAgain();
  });

  function drawKinds() {
    $.kinds.querySelectorAll('button').forEach((button, i) => {
      button.querySelector('.pen')?.remove();
      button.append(pen([rule(0, button.offsetWidth, button.offsetHeight - 3, rng(5 + i), 1)]));
    });
  }

  setKind(kind);
  drawKinds();
  document.fonts.ready.then(() => {
    fitText();
    drawKinds();
  });
  return { fill, warn };
}
