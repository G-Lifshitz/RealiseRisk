// Gets an image ready for the AI: a format that every provider reads, and not larger than they look at.

const READABLE = ['jpeg', 'png', 'gif', 'webp'];
const MAX_SIDE = 2576; // pixels. Models shrink anything larger themselves
const MAX_BYTES = 3_000_000;
const DRAWN_SIDE = 1600; // for drawings, which have no size of their own

/** What an image really is, whatever its name or label says. `bytes` is the start of the file. */
export function formatOf(bytes) {
  const text = String.fromCharCode(...bytes.slice(0, 512));
  if (text.startsWith('\xff\xd8')) return 'jpeg';
  if (text.startsWith('\x89PNG')) return 'png';
  if (/^GIF8[79]a/.test(text)) return 'gif';
  if (/^RIFF....WEBP/s.test(text)) return 'webp';
  if (/^BM/.test(text)) return 'bmp';
  if (/^....ftyp(avif|avis)/s.test(text)) return 'avif';
  if (/^....ftyp(hei[cfmsx]|hev[cmsx]|mif1|msf1)/s.test(text)) return /avif/.test(text.slice(0, 40)) ? 'avif' : 'heic';
  if (/^(\xef\xbb\xbf)?\s*<(\?xml|!--|!DOCTYPE svg|svg)/i.test(text)) return 'svg';
  return '';
}

/** Width and height that fit in a square, without making anything larger. */
export function fitInside(width, height, side = MAX_SIDE) {
  const scale = Math.min(1, side / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

export function cannotOpen(format) {
  return format === 'heic' ? 'This browser can\u2019t open HEIC photos. Save it as a JPEG or PNG, then try again.'
    : 'This image can\u2019t be opened. Save it as a JPEG or PNG, then try again.';
}

/** The image as a File that can be sent. Throws an error with a readable message if this browser can't open it. */
export async function readyPicture(file) {
  const format = formatOf(new Uint8Array(await file.slice(0, 512).arrayBuffer()));
  const isVector = format === 'svg';
  const image = new Image();
  image.src = URL.createObjectURL(isVector ? new Blob([file], { type: 'image/svg+xml' }) : file);
  try {
    await image.decode();
    let [width, height] = [image.naturalWidth || DRAWN_SIDE, image.naturalHeight || DRAWN_SIDE];
    const isFine = READABLE.includes(format) && file.size <= MAX_BYTES && Math.max(width, height) <= MAX_SIDE;
    if (isFine) return new File([file], file.name || 'image', { type: `image/${format}` });
    if (isVector) [width, height] = [width, height].map(length => length * DRAWN_SIDE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = fitInside(width, height);
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff'; // a JPEG has no see-through parts
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.9));
    return new File([blob], `${(file.name || 'image').replace(/\.\w+$/, '')}.jpg`, { type: 'image/jpeg' });
  } catch {
    throw new Error(cannotOpen(format));
  } finally {
    URL.revokeObjectURL(image.src);
  }
}
