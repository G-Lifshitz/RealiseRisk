// The extension on its own: no backend anywhere, only stand-ins for the AI providers, Wikipedia and Europe PMC, and a news site.
import http from 'node:http';
import { chromium } from '@playwright/test';
import { ANSWERS, EXTENSION, expect, test as base } from './fixtures.mjs';
import { startProviders } from './providers_stand_in.mjs';
import { startSources } from './sources_stand_in.mjs';

export { expect };
const PROVIDERS = ['openrouter.ai', 'api.openai.com', 'api.anthropic.com'];
const SOURCES = ['en.wikipedia.org', 'www.ebi.ac.uk'];

const { title, paragraphs } = ANSWERS.story;
const page = (body, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;
const text = paragraphs.map(paragraph => `<p>${paragraph}</p>`).join('');
const ABOUT = `<title>${title}</title><script type="application/ld+json">${
  JSON.stringify({ '@type': 'NewsArticle', author: { name: 'A. Writer' }, datePublished: '2026-12-01' })}</script>`;
const PAGES = {
  '/story': page(`<nav><p>All our other stories</p></nav><article><h1>${title}</h1>${text}</article><footer>The end of the page</footer>`, ABOUT),
  // Only shows up in the reader's own browser, next to fields with private things in them.
  '/members': page(`<article><p>Log in to read this story.</p></article><input value="private address"><textarea>private draft</textarea>
    <script>document.querySelector('article').innerHTML = ${JSON.stringify(text)};</script>`, `<title>${title}</title>`),
  '/short': page('<p>Too short.</p>', '<title>Almost nothing</title>'),
};

const listen = server => new Promise(done => { server.listen(0, '127.0.0.1', () => done(server.address().port)); });

export const test = base.extend({
  providers: async ({}, use) => {
    const providers = await startProviders();
    await use(providers);
    await providers.stop();
  },

  sources: async ({}, use) => {
    const sources = await startSources();
    await use(sources);
    await sources.stop();
  },

  /** A news site, and what waits where the backend would be: it counts who comes by. */
  others: async ({}, use) => {
    const visits = [];
    const site = http.createServer((req, res) => {
      res.writeHead(PAGES[req.url] ? 200 : 404, { 'Content-Type': 'text/html' }).end(PAGES[req.url]);
    });
    const nobody = http.createServer((req, res) => {
      visits.push(req.url);
      res.writeHead(500).end();
    });
    await use({ site: await listen(site), nobody: await listen(nobody), visits });
    for (const server of [site, nobody]) {
      server.closeAllConnections();
      server.close();
    }
    expect(visits, 'Requests to a backend that nobody turned on').toEqual([]);
  },

  /** A new browser profile with the extension as it ships. It reaches the stand-ins, under their real names, and nothing else. */
  context: async ({ providers, sources, others }, use) => {
    const rules = [
      ...PROVIDERS.map(host => `MAP ${host}:443 127.0.0.1:${providers.port}`),
      ...SOURCES.map(host => `MAP ${host}:443 127.0.0.1:${sources.port}`),
      `MAP news.example:80 127.0.0.1:${others.site}`, `MAP 127.0.0.1:8000 127.0.0.1:${others.nobody}`, 'MAP * ~NOTFOUND',
    ];
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      viewport: null,
      args: [
        `--host-resolver-rules=${rules.join(', ')}`, '--ignore-certificate-errors',
        `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--enable-unsafe-extension-debugging',
      ],
    });
    const errors = [];
    context.on('weberror', error => errors.push(error.error().stack));
    await use(context);
    await context.close();
    expect(errors, 'Errors in the page').toEqual([]);
  },
});
