// The landing page: marks the story on it with the app's own pen, and lays the quotes in place. Without this script the
// page shows the same text and quotes, but no marks.
import { logo, pen, prefersStill, cutEdges, wait } from '../ui/dom.js';
import { buildDoc } from '../ui/marks.js';
import { Page } from '../ui/page.js';
import { hash, rng, strokesFor } from '../ui/pen.js';

const $ = id => document.getElementById(id);
const story = $('story');

document.querySelector('.home').append(logo());
for (const key of document.querySelectorAll('[data-mark]')) {
  key.append(pen(strokesFor(key.dataset.mark, key.offsetWidth, key.offsetHeight, rng(hash(key.dataset.mark)))));
}
for (const [i, clip] of document.querySelectorAll('.clip').entries()) {
  clip.style.setProperty('--i', i % 2);
  clip.firstElementChild.style.clipPath = cutEdges(rng(hash(clip.textContent)));
}

/** Resolves once this much of an element is on screen. */
const seen = (node, much) => new Promise(done => {
  new IntersectionObserver((entries, observer) => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    done();
  }, { rootMargin: `0px 0px -${much}` }).observe(node);
});
const lay = sources => sources.classList.add('laid');

document.querySelectorAll('.sides .sources').forEach(sources => seen(sources, '18%').then(() => lay(sources)));
markStory().catch(() => {}).then(() => lay($('found').querySelector('.sources')));

async function markStory() {
  const samples = await fetch('samples.json').then(res => res.json());
  const { text, result, checks } = samples[0];
  await Promise.race([document.fonts.load(getComputedStyle(story).font), wait(1200)]);

  const doc = buildDoc(text, result);
  const looked = doc.claims.filter(claim => checks[claim.claim_id]);
  let page;
  let openKey = null;
  let isMarked = false;

  const layStory = () => {
    page = new Page(story, doc, { onToggle: toggle });
  };
  /** Everything that comes after the marks. */
  const finish = () => {
    isMarked = true;
    page.finishAll();
    page.enable();
    for (const claim of looked) {
      doc.checks.set(claim.key, { state: 'done', result: checks[claim.claim_id] });
      page.showCheck(claim);
    }
    $('try').hidden = false;
  };

  function toggle(key) {
    openKey = openKey === key ? null : key;
    $('found').hidden = openKey !== null; // an open claim shows the same quotes
    page.open(openKey);
  }

  story.addEventListener('click', e => {
    const mark = e.target.closest('.m');
    if (mark && isMarked && getSelection().isCollapsed) toggle(mark.dataset.key);
  });
  story.addEventListener('keydown', e => {
    const mark = e.target.closest('.m');
    if (!mark || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    toggle(mark.dataset.key);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !openKey) return;
    const key = openKey;
    toggle(key);
    page.focus(key);
  });

  // Lines break somewhere else at another width.
  let width = innerWidth;
  let settled;
  let run = 0; // goes up when the story is laid out again, which stops the pen
  addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    clearTimeout(settled);
    settled = setTimeout(() => {
      run++;
      layStory();
      if (isMarked) finish();
      if (openKey) page.open(openKey);
    }, 80);
  });

  layStory();
  await seen(story, '60px'); // two lines
  if (!prefersStill()) {
    await wait(500);
    const id = run;
    await page.mark(() => {}, () => id === run);
  }
  finish();
}
