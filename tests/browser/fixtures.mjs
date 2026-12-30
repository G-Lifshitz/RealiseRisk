// Starts the real backend with stand_in.py and opens the extension or the web app in a fresh browser profile.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, expect } from '@playwright/test';

const at = path => fileURLToPath(new URL(path, import.meta.url));
export const EXTENSION = at('../../extension');
const VENV = at('../../.venv/bin/python');
const PYTHON = process.env.PYTHON || (existsSync(VENV) ? VENV : 'python3');

export const ANSWERS = JSON.parse(readFileSync(at('answers.json'), 'utf8'));
export { expect };

/** One backend per worker, on ports of its own. */
async function startBackend() {
  const child = spawn(PYTHON, [at('stand_in.py')], { env: { ...process.env, PYTHONUNBUFFERED: '1' } });
  let log = '';
  child.stderr.on('data', data => { log += data; });
  const lines = createInterface(child.stdout);
  const ports = await new Promise((resolve, reject) => {
    lines.once('line', line => resolve(JSON.parse(line)));
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`The backend stopped (${code}).\n${log}`)));
  });
  lines.on('line', line => { log += `${line}\n`; });
  const control = async (name, method = 'POST') => {
    const res = await fetch(`http://127.0.0.1:${ports.site}/stand-in/${name}`, { method });
    if (!res.ok) throw new Error(`/stand-in/${name} answered ${res.status}`);
    return res;
  };
  return {
    site: `http://127.0.0.1:${ports.site}`,
    ports,
    // Without the tests' own requests: the line about a reset can come after the log was cleared.
    log: () => log.split('\n').filter(line => !line.includes('/stand-in/')).join('\n'),
    release: () => control('release'),
    seen: () => control('seen', 'GET').then(res => res.json()),
    reset: () => control('reset').then(() => { log = ''; }),
    stop: () => child.stdin.end(),
  };
}

/** What the browser finds at 127.0.0.1:8000. It can lead to the backend, to something else, or to nothing at all. */
async function openDoor() {
  const sockets = new Set();
  let target;
  const server = net.createServer(socket => {
    const onward = net.connect(target, '127.0.0.1');
    for (const [one, other] of [[socket, onward], [onward, socket]]) {
      sockets.add(one);
      one.pipe(other);
      one.on('error', () => other.destroy());
      one.on('close', () => { sockets.delete(one); other.destroy(); });
    }
  });
  const listen = port => new Promise(done => { server.listen(port, '127.0.0.1', done); });
  await listen(0);
  const { port } = server.address();
  return {
    port,
    async to(next) {
      sockets.forEach(socket => socket.destroy());
      if (server.listening) await new Promise(done => { server.close(done); });
      target = next;
      if (target) await listen(port);
    },
  };
}

/** The extension's background worker, once it listens for clicks. */
export async function workerOf(context) {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await expect.poll(() => worker.evaluate(() => Boolean(globalThis.chrome?.contextMenus?.onClicked.hasListeners()))).toBe(true);
  return worker;
}

const argsFor = extension => [
  `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--enable-unsafe-extension-debugging',
];

/**
 * A profile in which Chrome lets the extension reach the backend, and the extension as it ships. Without a window nobody can
 * answer Chrome's question, so this goes the way of early users: version 0.3.0 had that access without asking, and an update
 * keeps it. Returns { extension, profile }, two folders in `temp`.
 */
async function updatedProfile(temp) {
  const [extension, profile] = [join(temp, 'extension'), join(temp, 'profile')];
  cpSync(EXTENSION, extension, { recursive: true });
  const file = join(extension, 'manifest.json');
  const shipped = readFileSync(file, 'utf8');
  writeFileSync(file, shipped.replace('"optional_host_permissions"', '"host_permissions"'));
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: argsFor(extension) });
  await workerOf(context);
  await context.close();
  writeFileSync(file, shipped);
  return { extension, profile };
}

/** What the extension's settings hold for people who turned the backend on. */
async function turnBackendOn(context) {
  const worker = await workerOf(context);
  await worker.evaluate(() => chrome.storage.local.set({ 'realiserisk-ai': { backend: true } }));
}

/** Click the extension's button in the toolbar while `page` is the current tab. */
export async function clickButton(context, page) {
  const worker = await workerOf(context);
  await page.bringToFront();
  const browser = await context.browser().newBrowserCDPSession();
  const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const { targetId } = targetInfos.find(({ url }) => url === page.url());
  await browser.send('Extensions.triggerAction', { id: new URL(worker.url()).hostname, targetId });
  await browser.detach();
}

export async function closePanel(panel) {
  const closed = panel.waitForEvent('close');
  await panel.evaluate(() => { setTimeout(() => window.close()); });
  await closed;
}

async function ready(page) {
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  return page;
}

export const test = base.extend({
  app: ['web', { option: true, scope: 'worker' }],
  size: [null, { option: true, scope: 'worker' }],
  still: [false, { option: true, scope: 'worker' }],

  running: [async ({}, use) => {
    const backend = await startBackend();
    const door = await openDoor();
    await use({ backend, door });
    await door.to(null);
    backend.stop();
  }, { scope: 'worker' }],

  updated: [async ({ app }, use) => {
    const temp = mkdtempSync(join(tmpdir(), 'realiserisk-'));
    await use(app === 'extension' ? await updatedProfile(temp) : null);
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }, { scope: 'worker' }],

  /** The backend, clean for each test. door.to(null) makes it unreachable. */
  door: async ({ running }, use) => {
    await running.door.to(running.backend.ports.api);
    await use(running.door);
  },
  backend: async ({ running, door }, use, testInfo) => {
    const { backend } = running;
    await backend.reset();
    await use(backend);
    const { problems } = await backend.seen();
    if (testInfo.status !== testInfo.expectedStatus) await testInfo.attach('backend log', { body: backend.log() });
    expect(problems, 'Something the stand-in does not allow').toEqual([]);
  },

  /** A new browser profile that sees nothing but this computer. The extension is loaded exactly as it ships. */
  context: async ({ backend, door, app, size, still, updated }, use) => {
    const profile = mkdtempSync(join(tmpdir(), 'realiserisk-'));
    if (updated) cpSync(updated.profile, profile, { recursive: true });
    const { site } = backend.ports;
    const rules = [
      `MAP 127.0.0.1:8000 127.0.0.1:${door.port}`, `MAP localhost:5500 127.0.0.1:${site}`,
      `MAP news.example:80 127.0.0.1:${site}`, 'MAP * ~NOTFOUND',
    ];
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      viewport: size,
      reducedMotion: still ? 'reduce' : 'no-preference',
      args: [
        `--host-resolver-rules=${rules.join(', ')}`,
        ...(updated ? argsFor(updated.extension) : []),
      ],
    });
    const errors = [];
    context.on('weberror', error => errors.push(error.error().stack));
    if (app === 'extension') await turnBackendOn(context);
    await use(context);
    await context.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    expect(errors, 'Errors in the page').toEqual([]);
  },
  page: async ({ context }, use) => use(context.pages()[0]),

  /**
   * Opens the app and returns its page. The extension opens in its real side panel, by its button in the toolbar, next to
   * the page at `path`. `prepare(page)` can do something on that page first. A panel that is open is closed before that.
   */
  open: async ({ context, page, app }, use) => {
    let panel;
    await use(async ({ path = '/story', prepare } = {}) => {
      if (app === 'web') {
        await page.goto('http://localhost:5500/');
        return ready(page);
      }
      if (panel) await closePanel(panel);
      await page.goto(`http://news.example${path}`);
      await prepare?.(page);
      const opened = context.waitForEvent('page');
      await clickButton(context, page);
      panel = await opened;
      return ready(panel);
    });
  },
});
