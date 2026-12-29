// Small DOM helpers. Text always goes in as text, never as HTML, because it comes from strangers and AI models.
import { LOGO } from './logo.js';

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name in node && !name.startsWith('aria')) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat().filter(child => child !== undefined && child !== null && child !== false));
  return node;
}

export const link = (text, onclick, props = {}) =>
  el('button', { type: 'button', class: 'link', textContent: text, onclick, ...props });

function svgNode(name, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function logo() {
  const svg = svgNode('svg', { class: 'logo', viewBox: `0 0 ${LOGO.width} ${LOGO.height}`, role: 'img', 'aria-label': 'RealiseRisk' });
  svg.append(
    svgNode('path', { class: 'letters', d: LOGO.letters }),
    svgNode('rect', { class: 'box', ...LOGO.box }),
    svgNode('path', { class: 'boxed', d: LOGO.boxed }),
  );
  return svg;
}

/** An SVG drawing of the given paths. Each path has length 1, so CSS can draw it with stroke-dashoffset. */
export function pen(paths, className = 'pen') {
  const svg = svgNode('svg', { class: className, 'aria-hidden': 'true', width: 1, height: 1 });
  svg.append(...paths.map(d => svgNode('path', { d, pathLength: 1 })));
  return svg;
}

export const wait = ms => new Promise(done => setTimeout(done, ms));
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const prefersStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The outline of a piece of paper cut out by hand with scissors. */
export function cutEdges(random) {
  const nick = () => `${(1.5 + random() * 1.5).toFixed(1)}px`;
  const far = () => `calc(100% - ${nick()})`;
  return `polygon(${[
    `${nick()} ${nick()}`, `38% ${nick()}`, `72% ${nick()}`, `${far()} ${nick()}`, `${far()} 55%`,
    `${far()} ${far()}`, `64% ${far()}`, `27% ${far()}`, `${nick()} ${far()}`, `${nick()} 48%`,
  ].join(',')})`;
}
