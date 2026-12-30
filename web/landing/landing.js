// The landing page: starts the app in its frame, and lays the quotes in place. Without this script the page shows the same
// text and quotes, but not the app.
import { logo } from '../ui/dom.js';

document.querySelector('.home').append(logo());

/** Resolves once this much of an element is on screen. */
const seen = (node, much) => new Promise(done => {
  new IntersectionObserver((entries, observer) => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    done();
  }, { rootMargin: `0px 0px -${much}` }).observe(node);
});

// On a phone the app is further down, and marks the text when the reader gets there. A frame that scrolls would hold up the
// page there, so it is only to look at, and a link opens the sample.
const frame = document.querySelector('.app iframe');
const isWide = matchMedia('(min-width: 1000px)');
const setReach = () => { frame.inert = !isWide.matches; };
setReach();
isWide.addEventListener('change', setReach);
seen(frame, '15%').then(() => { frame.src = frame.dataset.src; });

for (const slip of document.querySelectorAll('.slip')) seen(slip, '18%').then(() => slip.classList.add('laid'));
