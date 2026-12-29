// Finds the text of a page, its title, and whether it names its author and date. Needs a page of our own with a DOM, and
// vendor/readability/Readability.js loaded in it. The backend does this in backend/extract.py, with other libraries.
import { bylineInPage } from './bylines.js';
import { firstChars, lengthOf, oneLine } from './text.js';

const MIN_TEXT = 100; // characters; with less, the article was not found
const BLOCKS = 'address, article, aside, blockquote, br, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, '
  + 'header, hr, li, main, nav, ol, p, pre, section, table, tr, ul';

/** The text in a node as people see it: every paragraph on a line of its own. */
function linesIn(root) {
  const lines = [''];
  const read = node => {
    if (node.nodeType === Node.TEXT_NODE) lines[lines.length - 1] += node.data;
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches('nav')) return; // Readability leaves some menus in
    const isBlock = node.matches(BLOCKS);
    if (isBlock) lines.push('');
    node.childNodes.forEach(read);
    if (isBlock) lines.push('');
    else if (node.matches('td, th')) lines[lines.length - 1] += ' ';
  };
  read(root);
  return lines.map(oneLine).filter(Boolean).join('\n');
}

function article(page) {
  try {
    const found = new Readability(page.cloneNode(true), { serializer: content => content }).parse();
    return found ? linesIn(found.content) : '';
  } catch {
    return ''; // one odd page should not stop the check, there is still everything else on it
  }
}

function wholePage(page) {
  page.querySelectorAll('script, style, noscript, template, nav, header, footer, aside').forEach(node => node.remove());
  return page.body ? linesIn(page.body) : '';
}

/**
 * html: a page's code. Its scripts don't run and nothing in it is loaded.
 * Returns { text, title, bylinePresent, datePresent } as analyzePage() takes them. The text is empty if there is too little.
 */
export function readPage(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const about = { title: firstChars(page.title, 200) || null, ...bylineInPage(page) };
  const isEnough = text => lengthOf(text) >= MIN_TEXT;
  let text = article(page);
  if (!isEnough(text)) text = wholePage(page);
  return { ...about, text: isEnough(text) ? text : '' };
}
