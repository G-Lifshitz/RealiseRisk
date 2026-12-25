// Hand-drawn strokes as SVG path data. No DOM in here, so the mobile app can use it too.

/** Small repeatable random numbers, so a stroke looks the same every time it is redrawn. */
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5) | 0;
    return (((s ^ (s >>> 13)) >>> 0) % 10000) / 10000;
  };
}

export const hash = text => [...text].reduce((sum, ch) => (Math.imul(sum, 31) + ch.codePointAt(0)) | 0, 7);

/** A smooth curve through points. */
export function smooth(points) {
  const f = n => n.toFixed(1);
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i - 1] || points[i];
    const b = points[i];
    const c = points[i + 1];
    const e = points[i + 2] || c;
    d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} `
      + `${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
  }
  return d;
}

/** A nearly straight line. */
export function rule(x0, x1, y, random, wobble = 1.1) {
  const n = Math.max(3, Math.round((x1 - x0) / 46));
  return smooth(Array.from({ length: n + 1 }, (_, i) =>
    [x0 + ((x1 - x0) * i) / n, y + (random() - 0.5) * 2 * wobble]));
}

/** A wavy line. */
export function wave(x0, x1, y, random) {
  const n = Math.max(4, Math.round((x1 - x0) / 5.6));
  return smooth(Array.from({ length: n + 1 }, (_, i) =>
    [x0 + ((x1 - x0) * i) / n + (random() - 0.5), y + (i % 2 ? -1 : 1) * (2.1 + random() * 0.9)]));
}

/** A loop around a word, not quite closed. */
export function ring(width, height, random) {
  const points = [];
  for (let i = 0; i <= 15; i++) {
    const angle = -2.2 + (i / 14) * Math.PI * 2;
    const grow = 1 + (i / 15) * 0.05;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    points.push([
      width / 2 + Math.sign(c) * Math.abs(c) ** 0.72 * (width / 2 + 5) * grow + (random() - 0.5) * 1.4,
      height / 2 + Math.sign(s) * Math.abs(s) ** 0.86 * height * 0.41 * grow + (random() - 0.5) * 1.4,
    ]);
  }
  return smooth(points);
}

/** The strokes for one kind of mark. The shape differs per kind, so color is never the only clue. */
export function strokesFor(type, width, height, random) {
  const y = height * 0.81;
  switch (type) {
    case 'high': return [wave(0, width, y, random)];
    case 'medium': return [rule(0, width, y - 2, random, 0.7), rule(3, width - 2, y + 3, random, 0.7)];
    case 'low': return [rule(0, width, y, random, 0.9)];
    case 'pressure': return [ring(width, height, random)];
    case 'ai': {
      const n = Math.max(2, Math.round(width / 13));
      return [Array.from({ length: n }, (_, i) =>
        rule((width * i) / n + 1, (width * (i + 0.55)) / n + 1, y, random, 0.4)).join('')];
    }
    default: return [];
  }
}
