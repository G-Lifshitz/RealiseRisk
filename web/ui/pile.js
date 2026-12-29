// The wait: cuttings from what is being checked land on a pile, until the answer comes.
import { pauseAfter, spotFor } from './cuttings.js';
import { cutEdges, el, prefersStill } from './dom.js';
import { hash, rng } from './pen.js';

const LAND = { duration: 720, easing: 'cubic-bezier(.16,.8,.3,1)' };
const LEAVE = { duration: 420, easing: 'cubic-bezier(.6,0,.9,.5)', fill: 'forwards' };

export class Pile {
  constructor(box) {
    Object.assign(this, { box, laid: [], count: 0, pieces: [], next: 0 });
    box.replaceChildren();
    box.hidden = false;
  }

  /** Cut from these pieces from now on. What is already on the pile stays there. */
  use(pieces) {
    this.pieces = pieces;
    this.next = 0;
    clearTimeout(this.timer);
    if (!prefersStill()) return void this.#add();
    this.box.replaceChildren();
    this.laid = [];
    pieces.slice(0, this.#room).forEach(piece => this.#lay(piece));
  }

  get #room() {
    return this.box.clientWidth > 480 ? 7 : 5;
  }

  #add() {
    const piece = this.pieces[this.next++ % this.pieces.length];
    // A cutting that is still on the pile is taken away before it comes again.
    const old = this.laid.find(item => item.piece === piece);
    if (old) this.#fade(old);
    this.#lay(piece);
    if (this.laid.length > this.#room) this.#fade(this.laid[0]);
    this.timer = setTimeout(() => this.#add(), pauseAfter(this.count) * 1000);
  }

  #lay(piece) {
    const random = rng(hash(piece.text || piece.title || 'cutting') + this.count);
    const item = { piece, spot: spotFor(this.count++, random), node: cutting(piece, random) };
    this.box.append(item.node);
    this.laid.push(item);
    this.#place(item);
    this.laid.forEach(({ node }, i) => node.style.setProperty('--age', this.laid.length - 1 - i));
    if (!prefersStill()) item.node.animate([{ transform: item.away }, { transform: item.at }], LAND);
  }

  #place(item) {
    const { spot, node } = item;
    const x = spot.x * Math.max(0, this.box.clientWidth - node.offsetWidth);
    const y = spot.y * Math.max(0, this.box.clientHeight - node.offsetHeight);
    const off = spot.side < 0 ? -node.offsetWidth - 90 : innerWidth - this.box.getBoundingClientRect().left + 40;
    item.at = `translate(${x}px, ${y}px) rotate(${spot.turn}deg)`;
    item.away = `translate(${off}px, ${y + 40}px) rotate(${spot.swing}deg) scale(1.08)`;
    node.style.transform = item.at;
  }

  #fade(item) {
    this.laid = this.laid.filter(other => other !== item);
    item.node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: 'forwards' }).finished.then(() => item.node.remove());
  }

  /** After the size of the page changed. */
  placeAgain() {
    this.laid.forEach(item => this.#place(item));
  }

  /** Sweep the cuttings off the page, the last one first. */
  async clear() {
    clearTimeout(this.timer);
    if (!prefersStill()) {
      await Promise.all(this.laid.reverse().map(({ node, at, away }, i) =>
        node.animate([{ transform: at }, { transform: away }], { ...LEAVE, delay: i * 45 }).finished));
    }
    this.remove();
  }

  remove() {
    clearTimeout(this.timer);
    this.box.hidden = true;
    this.box.replaceChildren();
    this.laid = [];
  }
}

function cutting({ from, title, text, lines = 0, picture, part }, random) {
  const photo = picture && el('div', { class: 'photo' });
  if (photo) {
    photo.style.backgroundImage = `url("${picture}")`;
    photo.style.backgroundPosition = part.map(share => `${share * 100}%`).join(' ');
  }
  const paper = el('div', { class: 'paper' },
    photo,
    from && el('small', { textContent: from }),
    title && el('b', { dir: 'auto', textContent: title }),
    text && el('p', { dir: 'auto', textContent: text }),
    Array.from({ length: lines }, (_, i) => el('i', { class: i === lines - 1 ? 'end' : '' })));
  paper.style.clipPath = cutEdges(random);
  return el('div', { class: 'cutting' }, paper);
}
