// Small DOM helpers. Text always goes in as text, never as HTML, because it comes from strangers and AI models.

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

/** An SVG drawing of the given paths. Each path has length 1, so CSS can draw it with stroke-dashoffset. */
export function pen(paths, className = 'pen') {
  const create = name => document.createElementNS('http://www.w3.org/2000/svg', name);
  const svg = create('svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', 1);
  svg.setAttribute('height', 1);
  for (const d of paths) {
    const path = create('path');
    path.setAttribute('d', d);
    path.setAttribute('pathLength', 1);
    svg.append(path);
  }
  return svg;
}

export const wait = ms => new Promise(done => setTimeout(done, ms));
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const prefersStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
