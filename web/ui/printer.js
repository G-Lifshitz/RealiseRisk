// The wait, as a receipt: what is being checked comes out of the printer line by line, until the answer comes.
import { pauseAfter } from './cuttings.js';
import { el, prefersStill } from './dom.js';

const ROOM = 6; // pieces on the paper at the same time
const STEP = 9; // pixels the paper moves at a time

/** Has the same methods as Pile. */
export class Printer {
  constructor(box) {
    this.paper = el('div', { class: 'printed' });
    Object.assign(this, { box, count: 0, pieces: [], next: 0 });
    box.replaceChildren(this.paper);
    box.hidden = false;
  }

  /** Print these pieces from now on. What is already on the paper stays there. */
  use(pieces) {
    this.pieces = pieces;
    this.next = 0;
    clearTimeout(this.timer);
    if (!prefersStill()) return void this.#print();
    this.paper.replaceChildren(...pieces.slice(0, ROOM - 2).map(printed));
  }

  /** The newest piece is at the top, next to the printer, and pushes the rest down. */
  #print() {
    const piece = this.pieces[this.next++ % this.pieces.length];
    const node = printed(piece);
    this.paper.prepend(node);
    if (this.paper.childElementCount > ROOM) this.paper.lastElementChild.remove();
    const length = node.offsetHeight;
    this.paper.animate([{ transform: `translateY(${-length}px)` }, { transform: 'none' }],
      { duration: Math.min(620, 160 + length * 5), easing: `steps(${Math.max(2, Math.round(length / STEP))})` });
    this.timer = setTimeout(() => this.#print(), pauseAfter(this.count++) * 1000);
  }

  placeAgain() {} // the paper lays itself out

  /** The paper falls out of the printer. */
  async clear() {
    clearTimeout(this.timer);
    if (!prefersStill()) {
      await this.paper.animate([{ transform: 'none' }, { transform: `translateY(${this.box.clientHeight + 40}px) rotate(3deg)` }],
        { duration: 380, easing: 'cubic-bezier(.5,0,.9,.6)', fill: 'forwards' }).finished;
    }
    this.remove();
  }

  remove() {
    clearTimeout(this.timer);
    this.box.hidden = true;
    this.box.replaceChildren();
  }
}

function printed({ from, title, text, lines = 0, picture, part }) {
  const photo = picture && el('div', { class: 'photo' });
  if (photo) {
    photo.style.backgroundImage = `url("${picture}")`;
    photo.style.backgroundPosition = part.map(share => `${share * 100}%`).join(' ');
  }
  return el('div', { class: 'piece' },
    photo,
    title && from && el('small', { textContent: from }),
    title && el('b', { dir: 'auto', textContent: title }),
    text && el('p', { dir: 'auto', textContent: text }),
    Array.from({ length: lines }, () => el('i')));
}
