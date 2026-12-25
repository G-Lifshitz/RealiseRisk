/**
 * Let the browser wrap `text` inside `box`, then read back where each line starts and ends.
 * Returns one { start, end } per line, or null for a blank one. `lead` is the line height in pixels.
 */
export function breakLines(text, box, lead) {
  const probe = document.createElement('div');
  probe.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere';
  box.append(probe);
  const pieces = [];
  let last = 0;
  for (const match of text.matchAll(/[^\s-]*-+(?=\S)|\S+?(?=[\s-]|$)|\S/g)) {
    const span = document.createElement('span');
    span.textContent = match[0];
    probe.append(text.slice(last, match.index), span);
    last = match.index + match[0].length;
    pieces.push({ start: match.index, end: last, span });
  }
  const top = probe.getBoundingClientRect().top;
  const rowOf = rect => Math.round((rect.top - top) / lead);
  const lines = [];
  const add = (row, start, end) => {
    while (lines.length < row) lines.push(null); // blank lines
    if (lines.length === row) lines.push({ start, end });
    else lines[row].end = end;
  };
  for (const { start, end, span } of pieces) {
    if (span.getClientRects().length === 1) {
      add(rowOf(span.getBoundingClientRect()), start, end);
      continue;
    }
    // A long address, or a language without spaces: find the line of each character.
    const range = document.createRange();
    let at = start;
    for (const char of span.textContent) {
      const offset = at - start;
      range.setStart(span.firstChild, offset);
      range.setEnd(span.firstChild, offset + char.length);
      add(rowOf(range.getBoundingClientRect()), at, at + char.length);
      at += char.length;
    }
  }
  probe.remove();
  return lines;
}
