// The marked-up text: breaks it into real lines, so the paper can part between them, and draws the marks.
import { canCheck, checkedLine, checkStatus, kindLabel, quoteLink, shortDate, sortedEvidence, stanceLabel } from './checks.js';
import { clamp, el, link, pen, prefersStill } from './dom.js';
import { breakLines } from './lines.js';
import { checkLine, typeLabel } from './marks.js';
import { hash, rng, smooth, strokesFor } from './pen.js';

const WIDE = '(min-width: 1100px)'; // there is room for notes in the margin
const RTL = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;
const STANCE_TONE = { contradicts: 'high', supports: 'low', context: 'soft' };
const TICK = 'M2 9C4 11 6 13 7.500 16 10 9 13 4 18 -1';

/** The outline of a piece of paper cut out by hand with scissors. */
function cutEdges(random) {
  const nick = () => `${(1.5 + random() * 1.5).toFixed(1)}px`; // random() is between -1 and 1
  const far = () => `calc(100% - ${nick()})`;
  return `polygon(${[
    `${nick()} ${nick()}`, `38% ${nick()}`, `72% ${nick()}`, `${far()} ${nick()}`, `${far()} 55%`,
    `${far()} ${far()}`, `64% ${far()}`, `27% ${far()}`, `${nick()} ${far()}`, `${nick()} 48%`,
  ].join(',')})`;
}

export class Page {
  /**
   * `ticked` remembers which checks the reader has done, so a redraw keeps them.
   * `onLookUp(claim)` compares a claim with other sources. Leave it out where that is not possible.
   */
  constructor(box, doc, { onToggle, onLookUp, ticked = new Set() }) {
    Object.assign(this, { box, doc, onToggle, onLookUp, ticked, segments: [], notes: new Map(), parts: new Map() });
    box.className = 'lines';
    box.replaceChildren();
    this.rtl = RTL.test(doc.text);
    box.dir = this.rtl ? 'rtl' : 'ltr';
    this.width = box.clientWidth;
    this.lead = parseFloat(getComputedStyle(box).lineHeight);
    this.lines = breakLines(doc.text, box, this.lead).map(range => this.#buildLine(range));
    this.#drawMarks();
    this.#findWords();
    doc.marks.forEach(mark => this.#addPart(mark));
    this.#addLoose();
    if (doc.marks.length && matchMedia(WIDE).matches) this.#addMarginNotes();
    this.caret = el('span', { class: 'caret', 'aria-hidden': 'true' });
    box.append(this.caret);
  }

  // ── Layout ──

  #words(start, end) {
    const parts = this.doc.text.slice(start, end).split(/(\s+)/);
    return parts.filter(Boolean).map(part => (/\s/.test(part) ? part : el('span', { class: 'w', textContent: part })));
  }

  #buildLine(range) {
    const node = el('div', { class: 'line' });
    this.box.append(node);
    if (!range) return { node, words: [], length: 0 };
    let at = range.start;
    for (const mark of this.doc.marks) {
      const start = Math.max(mark.start, range.start);
      const end = Math.min(mark.end, range.end);
      if (start >= end) continue;
      node.append(...this.#words(at, start));
      const first = start === mark.start;
      const passage = el('span', { class: `m ${mark.type}` }, this.#words(start, end));
      passage.dataset.key = mark.key;
      if (first) {
        passage.setAttribute('role', 'button');
        passage.setAttribute('aria-expanded', 'false');
        passage.setAttribute('aria-label', mark.kind === 'claim'
          ? `Claim ${mark.number}, ${mark.type} potential harm: ${mark.claim_text}`
          : `${mark.name}: ${this.doc.text.slice(mark.start, mark.end)}`);
        if (mark.kind === 'claim') passage.append(el('span', { class: 'no', 'aria-hidden': 'true', textContent: mark.number }));
      }
      node.append(passage);
      this.segments.push({ mark, node: passage, line: this.box.querySelectorAll('.line').length - 1, last: end === mark.end });
      at = end;
    }
    node.append(...this.#words(at, range.end));
    return { node, words: [], length: 0 };
  }

  /** Distance from where reading starts on a line: the left edge, or the right one for right-to-left text. */
  #along(rect, line) {
    return this.rtl ? [line.right - rect.right, line.right - rect.left] : [rect.left - line.left, rect.right - line.left];
  }

  #drawMarks() {
    for (const segment of this.segments) {
      const { node, mark, line } = segment;
      segment.left = node.offsetLeft;
      segment.width = node.offsetWidth;
      [segment.from, segment.to] = this.#along(node.getBoundingClientRect(), node.parentNode.getBoundingClientRect());
      segment.pen = pen(strokesFor(mark.type, segment.width, this.lead, rng(hash(mark.key + line))));
    }
    this.segments.forEach(segment => segment.node.append(segment.pen)); // after measuring, so layout runs once
  }

  #findWords() {
    for (const line of this.lines) {
      const edge = line.node.getBoundingClientRect();
      line.words = [...line.node.querySelectorAll('.w')].map(node => {
        const [from, to] = this.#along(node.getBoundingClientRect(), edge);
        return { node, from, to };
      });
      line.length = Math.max(0, ...line.words.map(word => word.to));
    }
  }

  /** The gap that opens under a passage, with the explanation in it. */
  #addPart(mark) {
    const line = this.segments.findLast(s => s.mark === mark).line;
    let after = this.lines[line].node;
    while (after.nextElementSibling?.classList.contains('part')) after = after.nextElementSibling;
    after.after(this.#part(mark));
  }

  #part(mark) {
    const close = link('Close', () => {
      this.onToggle(null);
      this.focus(mark.key);
    });
    const content = mark.kind === 'claim' ? this.#claimDetails(mark, close) : [
      el('header', {}, el('p', {}, el('b', { textContent: `${mark.name}. ` }), mark.kind === 'ai'
        ? 'Common in AI-written text, but people write this way too. Weak evidence on its own.'
        : 'Wording like this pushes you to react before you check.'), close),
    ];
    const part = el('div', { class: 'part', dir: 'ltr' }, el('div', {}, el('div', { class: 'part-in' }, content)));
    if (mark.kind !== 'claim') part.querySelector('header').style.margin = 0;
    this.parts.set(mark.key, part);
    return part;
  }

  #claimDetails(claim, close) {
    const list = items => el('ul', {}, items.map(item => el('li', { textContent: item })));
    const section = (title, items) => items.length > 0 && el('section', {}, el('h4', { textContent: title }), list(items));
    const signals = [...claim.risk_signals, ...claim.also];
    const steps = claim.recommended_verification_steps.map((step, i) => {
      const id = `${claim.key}-${i}`;
      const box = el('input', { type: 'checkbox', checked: this.ticked.has(id) });
      box.onchange = () => {
        this.ticked[box.checked ? 'add' : 'delete'](id);
        this.onTick?.(claim);
      };
      return el('li', {}, el('label', {}, box, el('span', { textContent: step }), pen([TICK])));
    });
    const sources = el('section', { class: 'sources', tabIndex: -1 });
    this.#fillSources(claim, sources);
    return [
      el('header', {}, el('h3', {}, `${typeLabel(claim)}, `,
        el('span', { class: claim.type, textContent: `${claim.type} potential harm` })), close),
      claim.claim_text !== claim.quote && el('p', { class: 'restated', textContent: claim.claim_text }),
      sources,
      el('div', { class: 'cols' },
        el('div', {},
          section('Why it is marked', signals) || section('No risk signals', ['Nothing about this claim stands out.']),
          section('What is missing', claim.missing_context)),
        el('div', {},
          steps.length > 0 && el('h4', { textContent: 'How to check it' }),
          el('ul', { class: 'steps' }, steps),
          el('p', { class: 'quiet effort', textContent: checkLine(claim) }))),
    ];
  }

  /** What other sources say: an offer to look, the wait, or the quotes that were found. */
  #fillSources(claim, box) {
    const check = this.doc.checks.get(claim.key);
    const lookUp = text => this.onLookUp && canCheck(claim) && link(text, () => this.onLookUp(claim));
    box.classList.remove('laid');
    if (!check) {
      const offer = lookUp('Look this up in other sources');
      box.hidden = !offer;
      box.replaceChildren(...(offer ? [offer] : []));
      return;
    }
    box.hidden = false;
    if (check.state !== 'done') {
      const isBusy = check.state === 'busy';
      box.replaceChildren(...[
        el('p', { class: isBusy ? 'finding busy' : 'finding', textContent: checkStatus(check).text }),
        !isBusy && el('p', { class: 'quiet' }, `${check.message} `, lookUp('Try again')),
      ].filter(Boolean));
      return;
    }
    const { result } = check;
    const { text, tone } = checkStatus(check);
    box.replaceChildren(...[
      el('p', { class: `finding ${tone}`, textContent: text }),
      result.summary && el('p', { class: 'found-summary', textContent: result.summary }),
      result.evidence.length > 0 && el('ul', { class: 'clips' }, sortedEvidence(result).map((e, i) => this.#clip(e, i))),
      el('p', { class: 'quiet searched', textContent: [checkedLine(result), ...result.limits.map(l => l.replace(/([^.])$/, '$1.'))].join(' ') }),
    ].filter(Boolean));
  }

  /** A quote, cut out of its page. */
  #clip(evidence, i) {
    const about = [kindLabel(evidence), evidence.date && shortDate(evidence.date)].filter(Boolean).join(', ');
    const href = quoteLink(evidence);
    const clip = el('li', { class: `clip ${evidence.stance}` },
      el('figure', {},
        el('blockquote', { dir: 'auto' }, el('span', { textContent: evidence.quote })),
        el('figcaption', {}, href
          ? el('a', { href, target: '_blank', rel: 'noreferrer', title: evidence.title, textContent: evidence.site })
          : evidence.site, about && `, ${about}`)),
      el('p', {}, el('b', { class: STANCE_TONE[evidence.stance], textContent: `${stanceLabel(evidence)}. ` }), evidence.note));
    clip.style.setProperty('--i', i);
    clip.firstChild.style.clipPath = cutEdges(rng(hash(evidence.url) + i));
    return clip;
  }

  /** Show the current state of a look-up everywhere the claim appears on the page. */
  showCheck(claim) {
    const box = this.parts.get(claim.key).querySelector('.sources');
    const hadFocus = box.contains(document.activeElement);
    this.#fillSources(claim, box);
    if (hadFocus) box.focus({ preventScroll: true });
    box.offsetWidth; // so that clippings start from outside the page
    box.classList.add('laid');
    this.#noteCheck(claim.key);
    this.#placeNotes();
  }

  #noteCheck(key) {
    const found = this.notes.get(key)?.note.querySelector('.found');
    const status = checkStatus(this.doc.checks.get(key));
    if (!found || !status) return;
    found.textContent = status.text;
    found.className = `found ${status.tone}`;
  }

  /** Whether every check of a claim is ticked. */
  isChecked(claim) {
    const steps = claim.recommended_verification_steps;
    return steps.length > 0 && steps.every((_, i) => this.ticked.has(`${claim.key}-${i}`));
  }

  #addLoose() {
    const { loose, marks } = this.doc;
    if (!loose.length) return;
    const title = marks.length ? 'Also claimed, without exact words to mark' : 'Claims';
    this.box.append(el('p', { class: 'loose-title', dir: 'ltr', textContent: title }));
    for (const claim of loose) {
      const button = el('button', { type: 'button', class: `loose ${claim.type}`, dir: 'ltr', 'aria-expanded': 'false' },
        el('i', { textContent: claim.number }), el('span', { textContent: claim.claim_text }));
      button.dataset.key = claim.key;
      this.box.append(button, this.#part(claim));
    }
  }

  /** Notes hang off their own line, so they travel with it. If two would overlap, the later one moves down. */
  #addMarginNotes() {
    const strip = this.box.closest('.strip');
    const pad = parseFloat(getComputedStyle(strip).paddingRight);
    const room = strip.parentNode.clientWidth - strip.getBoundingClientRect().right;
    const left = this.width + pad + 34;
    const width = Math.min(290, room - 62);
    const aiMarks = this.doc.marks.filter(m => m.kind === 'ai');
    this.noteLeft = left;
    for (const mark of this.doc.marks) {
      if (mark.kind === 'ai' && mark !== aiMarks[0]) continue; // one note for all of them
      const segment = this.segments.findLast(s => s.mark === mark);
      const line = this.lines[segment.line].node;
      const isClaim = mark.kind === 'claim';
      const text = isClaim ? mark.risk_signals[0] || typeLabel(mark)
        : aiMarks.length > 1 && mark.kind === 'ai' ? `${mark.name}, ${aiMarks.length} places` : mark.name;
      const note = el(isClaim ? 'button' : 'span', { class: `mnote ${isClaim ? 'claim-note' : ''}`, tabIndex: -1, dir: 'ltr' },
        isClaim && el('b', { class: mark.type, textContent: `${mark.number}\u2002` }), text, isClaim && el('span', { class: 'found' }));
      if (isClaim) note.onclick = () => this.onToggle(mark.key);
      note.style.setProperty('--nw', `${width}px`);
      note.style.left = `${left}px`;
      const leader = pen([''], 'leader');
      line.append(note, leader);
      this.notes.set(mark.key, { note, leader, mark, segment });
      this.#noteCheck(mark.key);
    }
    this.#placeNotes();
  }

  #placeNotes() {
    let floor = -99;
    for (const { note, leader, mark, segment } of this.notes.values()) {
      const top = segment.line * this.lead;
      const y = Math.max(top + this.lead * 0.81 - 14, floor + 11) - top;
      floor = top + y + note.offsetHeight;
      note.style.top = `${y}px`;
      const gap = mark.kind === 'pressure' ? 6 : 4;
      const x0 = segment.left + segment.width + gap;
      const y0 = this.lead * 0.81 + (mark.kind === 'pressure' ? 1 : 3);
      const bend = Math.max(this.width + 14, x0 + 4);
      const path = smooth([[x0, y0], [(x0 + bend) / 2, y0 + 1.5 + rng(hash(mark.key))()], [bend, y0]]);
      leader.firstChild.setAttribute('d', `${path}L${this.noteLeft - 9} ${y + 12}`);
    }
  }

  // ── Reading and marking ──

  /** Show how far a passage's strokes are drawn, from 0 to 1. */
  #draw(segment, progress) {
    const paths = segment.pen.querySelectorAll('path');
    paths.forEach((path, i) => path.style.setProperty('--d', 1.06 - 1.06 * clamp(progress * paths.length - i, 0, 1)));
  }

  finishMark(mark) {
    for (const segment of this.segments) {
      if (segment.mark !== mark) continue;
      this.#draw(segment, 1);
      segment.node.classList.add('done');
    }
    const margin = this.notes.get(mark.key);
    margin?.leader.classList.add('on');
    if (margin) setTimeout(() => margin.note.classList.add('on'), prefersStill() ? 0 : 220);
  }

  /** Everything read and marked, without the animation. */
  finishAll() {
    this.box.querySelectorAll('.w').forEach(word => word.classList.add('read'));
    this.doc.marks.forEach(mark => this.finishMark(mark));
  }

  #moveCaret(line, along) {
    const x = this.rtl ? this.width - along - 2 : along + 1;
    this.caret.style.transform = `translate(${x}px, ${line.node.offsetTop + this.lead * 0.14}px)`;
  }

  /**
   * Read once while waiting for the answer. It keeps slowing down and never reaches the end,
   * because nobody knows how long the AI needs. Call the returned function to stop.
   */
  startReading() {
    this.box.classList.add('reading');
    if (prefersStill()) return () => {};
    const total = this.lines.reduce((sum, line) => sum + line.length, 0);
    const pace = clamp(total / 420, 6, 24); // seconds until about 63% is read
    const start = performance.now();
    let frame;
    let current = 0;
    this.caret.style.opacity = 1;
    const tick = now => {
      let at = total * (1 - Math.exp(-(now - start) / 1000 / pace));
      let i = 0;
      while (i < this.lines.length - 1 && at >= this.lines[i].length) at -= this.lines[i++].length;
      for (; current < i; current++) this.lines[current].words.forEach(word => word.node.classList.add('read'));
      const line = this.lines[i];
      if (line) {
        line.words.forEach(word => word.from < at && word.node.classList.add('read'));
        this.#moveCaret(line, at);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }

  /** Go through the text with the pen: slowly over claims, quickly over the rest. `isCurrent` stops it early. */
  mark(onMark, isCurrent) {
    const steps = [];
    let time = 0;
    this.lines.forEach((line, i) => {
      if (!line.length) return;
      const add = (from, to, segment) => {
        if (to - from < 1) return;
        const pace = !segment ? 0.62 : segment.mark.kind === 'claim' ? 1.55 : 1.2;
        steps.push({ line, from, to, segment, start: time, end: (time += (to - from) * pace) });
      };
      let at = 0;
      for (const segment of this.segments.filter(s => s.line === i).sort((a, b) => a.from - b.from)) {
        add(at, segment.from);
        add(segment.from, segment.to, segment);
        at = segment.to;
      }
      add(at, line.length);
      time += 46;
    });
    if (!steps.length) return Promise.resolve();

    const duration = clamp(time * 0.95, 1500, 3400);
    const readTo = (line, x) => line.words.forEach(word => word.from < x && word.node.classList.add('read'));
    this.caret.style.opacity = 1;
    return new Promise(done => {
      let start;
      let next = 0;
      const tick = now => {
        if (!isCurrent()) return done();
        start ??= now;
        const t = clamp((now - start) / duration, 0, 1);
        const eased = t < 0.5 ? 1.2 * t * t + 0.4 * t : 1 - (1.2 * (1 - t) ** 2 + 0.4 * (1 - t));
        const at = eased * time;
        while (next < steps.length && steps[next].end <= at) {
          const { line, to, segment } = steps[next++];
          readTo(line, to);
          if (!segment) continue;
          this.#draw(segment, 1);
          segment.node.classList.add('done');
          if (segment.last) {
            this.finishMark(segment.mark);
            onMark(segment.mark);
          }
        }
        const step = steps[Math.min(next, steps.length - 1)];
        const progress = clamp((at - step.start) / (step.end - step.start), 0, 1);
        const x = step.from + (step.to - step.from) * progress;
        readTo(step.line, x);
        if (step.segment && next < steps.length) this.#draw(step.segment, progress);
        this.#moveCaret(step.line, x);
        if (t < 1) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
  }

  /** The cursor leaves the text and writes the verdict. */
  sendCaretTo(target) {
    const { caret } = this;
    if (caret.style.opacity !== '1' || prefersStill()) return void (caret.style.opacity = 0);
    const a = caret.getBoundingClientRect();
    const b = target.getBoundingClientRect();
    const here = caret.style.transform;
    const there = x => `translate(${b.left - a.left + x}px, ${b.top - a.top + 10}px) ${here}`;
    caret.animate([
      { transform: here, opacity: 1 },
      { transform: there(0), opacity: 1, offset: 0.55, easing: 'cubic-bezier(.4,0,.3,1)' },
      { transform: there(b.width), opacity: 1, offset: 0.97 },
      { transform: there(b.width), opacity: 0 },
    ], { duration: 950, easing: 'cubic-bezier(.5,0,.2,1)' });
    caret.style.opacity = 0;
  }

  /** Pull the marks back off the page. */
  erase(duration) {
    this.box.classList.remove('live', 'has-open', 'reading');
    this.caret.style.opacity = 0;
    this.parts.forEach(part => part.classList.remove('on'));
    this.notes.forEach(({ note, leader }) => [note, leader].forEach(node => node.classList.remove('on')));
    for (const { node, pen: strokes } of this.segments) {
      node.classList.remove('done', 'open');
      for (const path of strokes.querySelectorAll('path')) {
        path.animate([{ strokeDashoffset: getComputedStyle(path).strokeDashoffset }, { strokeDashoffset: 1.06 }],
          { duration, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
      }
    }
  }

  // ── Opening passages ──

  /** Let readers open the marks. */
  enable() {
    this.box.classList.remove('reading');
    this.box.classList.add('live');
    this.box.querySelectorAll('.m[role=button]').forEach(node => { node.tabIndex = 0; });
  }

  passage(key) {
    return this.box.querySelector(`.m[role=button][data-key="${key}"], .loose[data-key="${key}"]`);
  }

  focus(key) {
    this.passage(key)?.focus({ preventScroll: true });
  }

  /** Part the paper under one passage and close any other. `null` closes all. */
  open(key) {
    this.box.classList.toggle('has-open', key !== null);
    this.parts.forEach((part, k) => part.classList.toggle('on', k === key));
    this.notes.forEach(({ leader }, k) => leader.classList.toggle('lit', k === key));
    this.box.querySelectorAll('[data-key]').forEach(node => {
      const isOpen = node.dataset.key === key;
      node.classList.toggle('open', isOpen);
      if (node.hasAttribute('aria-expanded')) node.setAttribute('aria-expanded', isOpen);
    });
    if (key === null) return;
    const still = prefersStill();
    setTimeout(() => {
      const part = this.parts.get(key);
      if (!part.classList.contains('on')) return;
      const top = this.passage(key).getBoundingClientRect().top - this.lead;
      const below = part.getBoundingClientRect().bottom - innerHeight + 24;
      const move = top < 0 ? top : Math.min(Math.max(0, below), top);
      if (move) scrollBy({ top: move, behavior: still ? 'auto' : 'smooth' });
    }, still ? 20 : 300);
  }
}
