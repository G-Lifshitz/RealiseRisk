// Takes the pictures for the Chrome Web Store: the real extension and backend, with a stand-in for the AI.
// Nothing opens on your screen, no API key is used, and the check costs nothing.
//
//   npm install --no-save playwright && npx playwright install --no-shell chromium
//   PYTHON=.venv/bin/python node scripts/store_screenshots/shoot.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const here = import.meta.dirname;
const root = join(here, '../..');
const out = join(root, 'docs/store/screenshots');
const ARTICLE = 'https://seaglass-chronicle.example/tea';
const SCREEN = { width: 1000, height: 625 }; // times 1.28 is 1280 x 800, so the text stays readable when the store shrinks it
const EXPECTED = '3 claims looked up: 1 disputed, 1 backed, 1 without a source';
const PANEL = { width: 380, height: 600 };

const temp = mkdtempSync(join(tmpdir(), 'store-screenshots-'));
const port = await new Promise(done => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = server.address();
    server.close(() => done(free));
  });
});
// A bare environment, so no key or setting of yours can end up in the pictures.
const backend = spawn(process.env.PYTHON || 'python3', [join(here, 'stand_in.py'), port], {
  env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1' }, stdio: 'inherit',
});
let browser;
try {
  await backendReady();
  // Only the copy's manifest differs. A click on the icon lets the real extension read the page, and a script can't do that.
  const extension = join(temp, 'extension');
  cpSync(join(root, 'extension'), extension, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(extension, 'manifest.json')));
  manifest.host_permissions = [...(manifest.host_permissions || []), 'https://*.example/*'];
  writeFileSync(join(extension, 'manifest.json'), JSON.stringify(manifest));

  browser = await chromium.launchPersistentContext(join(temp, 'profile'), {
    channel: 'chromium', headless: true, viewport: SCREEN, deviceScaleFactor: 1.28,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  await browser.route('https://*.example/**', route => route.fulfill({ path: join(here, 'article.html') }));
  await browser.route('http://127.0.0.1:8000/**', async route => {
    const url = route.request().url().replace(':8000', `:${port}`);
    await route.fulfill({ response: await route.fetch({ url }) });
  });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const site = await browser.newPage();
  await site.goto(ARTICLE);
  const tab = await worker.evaluate(async address => {
    const { id, url, title } = (await chrome.tabs.query({})).find(t => t.url === address);
    return { id, url, title };
  }, ARTICLE);

  const sidePanel = manifest.side_panel?.default_path;
  const app = new URL(sidePanel || manifest.action.default_popup, worker.url()).href;
  const article = await picture(site);
  await Promise.all([tabloid(), receipts()]);

  async function tabloid() {
    const { page, save, size } = await openApp('tabloid');
    await save('1-tabloid-start');
    await check(page);
    await save('2-tabloid-result');
    await page.click('.m.high');
    await page.mouse.move(PANEL.width - 1, 1);
    await page.waitForTimeout(1500); // the paper parts
    await scrollTo(page, '.finding', size.height - 425); // the line under the quotes names real services, so it stays out of view
    await save('3-tabloid-sources');
  }

  async function receipts() {
    const { page, save } = await openApp('receipts');
    await check(page);
    await save('4-receipts-result');
    await scrollTo(page, '.strip', 0);
    await save('5-receipts-marks');
  }

  async function openApp(look) {
    const page = await browser.newPage();
    const size = sidePanel ? { ...PANEL, height: SCREEN.height } : PANEL;
    await page.setViewportSize(size);
    page.on('pageerror', error => console.error(`${look}: ${error.message}`));
    // In a tab of its own, the app would take itself for the page to check. Both looks share one storage, so it is not used.
    await page.addInitScript(({ current, chosen }) => {
      chrome.tabs.query = async () => [current];
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function getItem(name) {
        return name === 'realiserisk-look' ? chosen : read.call(this, name);
      };
    }, { current: tab, chosen: look });
    await page.goto(app);
    await page.waitForSelector('.go');
    await page.evaluate(async () => {
      await RealiseRiskSettings.save('openai', { key: 'example' });
      await RealiseRiskSettings.select('openai');
      await document.fonts.ready;
    });
    await page.mouse.move(size.width - 1, 1);
    await page.waitForTimeout(500);
    return { page, size, save: name => save(name, page, size) };
  }

  /** Lay the app over the article, the way Chrome shows it. */
  async function save(name, page, size) {
    const content = await page.evaluate(() => Math.ceil(document.querySelector('.table').getBoundingClientRect().height));
    const height = Math.min(size.height, content);
    const panel = await picture(page, { x: 0, y: 0, width: size.width, height });
    const place = sidePanel ? 'right:0;top:0' : 'right:14px;top:8px;border-radius:8px';
    const frame = await browser.newPage();
    await frame.setContent(`<body style="margin:0;overflow:hidden"><img src="${article}" width="${SCREEN.width}">
      <img src="${panel}" width="${size.width}" style="position:absolute;${place};box-shadow:0 0 0 1px #0002,0 10px 34px #0006">`);
    await frame.waitForFunction(() => [...document.images].every(image => image.complete));
    await frame.screenshot({ path: join(out, `${name}.png`) });
    await frame.close();
    console.log(`${name}.png`);
  }
} finally {
  await browser?.close();
  backend.kill();
  rmSync(temp, { recursive: true, force: true });
}

async function check(page) {
  await page.click('.go');
  await page.mouse.move(PANEL.width - 1, 1);
  await page.waitForSelector('.table[data-state=results]', { timeout: 30_000 });
  const summary = await page.waitForFunction(() => document.querySelector('.looked').textContent); // every look-up has ended
  const found = await summary.jsonValue();
  if (found !== EXPECTED) throw new Error(`The look-ups should say "${EXPECTED}", but they say "${found}".`);
  await page.waitForTimeout(1200);
  await page.evaluate(() => scrollTo(0, 0));
}

async function scrollTo(page, selector, space) {
  await page.evaluate(([target, above]) => {
    const { top } = document.querySelector(target).getBoundingClientRect();
    scrollBy(0, top - above);
  }, [selector, space]);
  await page.waitForTimeout(400);
}

async function picture(page, clip) {
  return `data:image/png;base64,${(await page.screenshot({ clip })).toString('base64')}`;
}

async function backendReady() {
  for (let tries = 0; tries < 75; tries++) {
    if (backend.exitCode !== null) throw new Error('The backend did not start. Set PYTHON to one with backend/requirements.txt.');
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return;
    } catch {
      await new Promise(done => setTimeout(done, 200));
    }
  }
  throw new Error('The backend took too long to start.');
}
