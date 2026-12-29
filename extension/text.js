// Small things that Python and JavaScript do differently with text. The analysis has to do them as the backend does.

/** What Python calls a space. JavaScript's \s has U+FEFF as well, and lacks the control characters. For use inside [ ]. */
export const SPACE = '\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGES = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'g');
const SPACES = new RegExp(`[${SPACE}]+`);

export const strip = text => text.replace(EDGES, '');
export const wordsOf = text => text.split(SPACES).filter(Boolean);
export const oneLine = text => wordsOf(text).join(' ');

/** `text` without any of `chars` at its end, or at both ends. */
export function stripEnd(text, chars) {
  let end = text.length;
  while (end && chars.includes(text[end - 1])) end -= 1;
  return text.slice(0, end);
}
export function stripChars(text, chars) {
  let start = 0;
  while (start < text.length && chars.includes(text[start])) start += 1;
  return stripEnd(text.slice(start), chars);
}

/** Characters as people count them: an emoji is one, although JavaScript counts two. */
export const lengthOf = text => [...text].length;
export const firstChars = (text, count) => (text.length <= count ? text : [...text.slice(0, count * 2)].slice(0, count).join(''));
export const lastChars = (text, count) => (text.length <= count ? text : [...text.slice(-count * 2)].slice(-count).join(''));

export const withCommas = number => number.toLocaleString('en-US');

/** JSON with the spacing that Python's json.dumps has, or with none. Whole numbers get ".0", since all of ours are decimals. */
export function toJson(value, isSpaced = false) {
  const [comma, colon] = isSpaced ? [', ', ': '] : [',', ':'];
  const write = node => {
    if (Array.isArray(node)) return `[${node.map(write).join(comma)}]`;
    if (node && typeof node === 'object') {
      return `{${Object.entries(node).map(([key, child]) => JSON.stringify(key) + colon + write(child)).join(comma)}}`;
    }
    return Number.isInteger(node) ? `${node}.0` : JSON.stringify(node);
  };
  return write(value);
}

const HIDDEN = /[\p{C}\p{Z}]/u;

/** Text in quotes, as Python's repr() writes it. */
export function quoted(text) {
  const mark = text.includes("'") && !text.includes('"') ? '"' : "'";
  const NAMED = { '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', [mark]: `\\${mark}` };
  const hex = (code, size) => code.toString(16).padStart(size, '0');
  const escape = char => {
    if (Object.hasOwn(NAMED, char)) return NAMED[char];
    if (char === ' ' || !HIDDEN.test(char)) return char;
    const code = char.codePointAt(0);
    return code < 0x100 ? `\\x${hex(code, 2)}` : code < 0x10000 ? `\\u${hex(code, 4)}` : `\\U${hex(code, 8)}`;
  };
  return mark + Array.from(text, escape).join('') + mark;
}
