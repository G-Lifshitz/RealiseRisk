// For people who asked their computer for less motion.
import { expect, test } from './fixtures.mjs';
import { button, checkText, expectResult, KEYS, saveKey, STORY } from './steps.mjs';

test('nothing moves', async ({ open, backend }) => {
  const page = await open();
  await page.addInitScript(() => {
    window.moved = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      window.moved.push(this.className);
      return animate.apply(this, args);
    };
  });
  await page.reload();
  await saveKey(page, KEYS.slow);
  await checkText(page);
  await expect(page.locator('.cutting').first()).toBeVisible(); // the pile is there, already laid out
  await backend.release();
  await expectResult(page, STORY, 'high');
  await page.getByRole('button', { name: /^Claim 1, high/ }).click();
  await button(page, 'New check').click();
  expect(await page.evaluate(() => window.moved)).toEqual([]);
  const longest = await page.evaluate(() => Math.max(0, ...document.getAnimations().map(a => a.effect.getTiming().duration)));
  expect(longest).toBeLessThanOrEqual(10); // milliseconds
});
