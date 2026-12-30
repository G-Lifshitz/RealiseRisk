// What people do in both apps, and what they should see.
import { fileURLToPath } from 'node:url';
import { ANSWERS, expect } from './fixtures.mjs';

export const { story: STORY, poster: POSTER, hebrew: HEBREW, keys: KEYS } = ANSWERS;
export const STORY_TEXT = STORY.paragraphs.join('\n\n');
export const IMAGE = fileURLToPath(new URL('../../extension/icons/icon128.png', import.meta.url));

export const NO_VIDEOS = 'RealiseRisk can\u2019t check videos in Chrome. Check this one in the RealiseRisk web app, or paste what is said in it as text.';

export const button = (page, name) => page.getByRole('button', { name, exact: true });
export const settingsOf = page => page.getByRole('region', { name: 'Settings' });
/** The message under the main button. */
export const hintOf = page => page.locator('.hint');
export const headlineOf = page => page.locator('.verdict h1');

export async function openSettings(page) {
  await button(page, 'Settings').click();
  await expect(settingsOf(page).getByRole('radio', { name: 'OpenAI', exact: true })).toBeVisible();
  await expect(settingsOf(page).locator('[name=provider]:checked')).toHaveCount(1); // its fields are there too
}

/**
 * Close the settings and wait until they have folded up. Until then everything below them moves, and when a button moves away
 * between pressing and letting go of the mouse, the browser doesn't count that as a click.
 */
export async function closeSettings(page, { withEscape = false } = {}) {
  if (withEscape) await page.keyboard.press('Escape');
  else await settingsOf(page).getByRole('button', { name: 'Close' }).click();
  await expect(settingsOf(page)).toHaveJSProperty('offsetHeight', 0);
}

/** Type a key into the settings, as people do, and close them. */
export async function saveKey(page, key) {
  await openSettings(page);
  await enterKey(page, key);
  await closeSettings(page);
}

/** Without a key for OpenRouter, the extension offers to connect first. */
async function showKeyField(page) {
  const paste = settingsOf(page).getByRole('button', { name: 'Paste a key instead' });
  if (await paste.isVisible()) await paste.click();
}

export async function enterKey(page, key) {
  await showKeyField(page);
  const field = settingsOf(page).getByLabel('API key');
  await field.fill(key);
  await field.press('Tab');
  await expect(settingsOf(page).getByText('Saved.')).toBeVisible();
}

/** Press the main button: `what` is story, text, link or image. */
export const press = (page, what) => button(page, `Check this ${what}`).click();
export const noticeOf = page => page.getByRole('region', { name: 'Before the first check' });

/** Check something. Every check in the tests starts here. The first one in a profile says where it goes, and waits for a yes. */
export async function start(page, what) {
  await press(page, what);
  const goesOn = page.locator('.table:not([data-state=input]), .hint.warn');
  await expect(goesOn.or(noticeOf(page)).first()).toBeVisible();
  if (await noticeOf(page).isVisible()) await noticeOf(page).getByRole('button', { name: /^OK, / }).click();
}

/** Show the field for text, a link or an image. The one on screen has no button of its own. */
async function choose(page, name) {
  const tab = button(page, name);
  if (await tab.isVisible()) await tab.click();
}

export async function enterText(page, text = STORY_TEXT) {
  await choose(page, 'Paste text');
  await page.getByLabel('Text to check').fill(text);
}

export async function checkText(page, text) {
  await enterText(page, text);
  await start(page, 'text');
}

export async function checkLink(page, link) {
  await choose(page, 'Paste link');
  await page.getByLabel('Link to check').fill(link);
  await start(page, 'link');
}

export async function checkImage(page, file = IMAGE) {
  await choose(page, 'Add image');
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Choose a file').click();
  await (await chooser).setFiles(file);
  await expect(page.getByAltText('Image to check')).toBeVisible();
  await start(page, 'image');
}

/** The finished result: the rating, and every claim marked on exactly its own words. */
export async function expectResult(page, about, risk = about.risk) {
  await expect(headlineOf(page)).toHaveText(new RegExp(`^${risk} risk$`, 'i'));
  await expect(page.getByText(about.summary)).toBeVisible();
  for (const [i, claim] of about.claims.entries()) await expectMark(page, claim, i + 1);
}

async function expectMark(page, claim, number) {
  const mark = page.getByRole('button', { name: `Claim ${number}, ${claim.harm} potential harm: ${claim.text}` });
  await expect(mark).toBeVisible();
  const key = await mark.getAttribute('data-key');
  // One piece for each line the passage is on.
  const measure = () => page.locator(`.lines .m[data-key="${key}"]`).evaluateAll(pieces => pieces.map(piece => {
    const words = [...piece.querySelectorAll('.w')];
    const boxes = words.map(word => word.getBoundingClientRect());
    const strokes = [...piece.querySelectorAll('svg.pen path')];
    const drawn = strokes.map(stroke => stroke.getBoundingClientRect());
    const edge = (rects, side, pick) => Math.round(pick(...rects.map(rect => rect[side])));
    return {
      words: words.map(word => word.textContent).join(' '),
      left: edge(drawn, 'left', Math.min) - edge(boxes, 'left', Math.min),
      right: edge(drawn, 'right', Math.max) - edge(boxes, 'right', Math.max),
      below: edge(drawn, 'bottom', Math.max) - edge(boxes, 'bottom', Math.max),
      isDrawn: strokes.every(stroke => parseFloat(getComputedStyle(stroke).strokeDashoffset) <= 0),
    };
  }));
  await expect(async () => {
    const pieces = await measure();
    expect(pieces.map(piece => piece.words).join(' ')).toBe(claim.quote);
    for (const piece of pieces) {
      expect(piece.isDrawn, 'The strokes are drawn').toBe(true);
      for (const side of ['left', 'right', 'below']) {
        expect(Math.abs(piece[side]), `Pixels between the strokes and "${piece.words}", ${side}`).toBeLessThanOrEqual(12);
      }
    }
  }).toPass({ timeout: 5000 });
}
