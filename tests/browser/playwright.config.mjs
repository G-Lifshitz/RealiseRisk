import { defineConfig } from '@playwright/test';

// Chrome reports an extension's side panel as "other" until it has loaded, and Playwright leaves those alone without this.
process.env.PW_CHROMIUM_ATTACH_TO_OTHER = '1';

const phone = { width: 390, height: 844 };
const extensionOnly = ['connect', 'direct', 'extension', 'panel', 'providers', 'reader'].map(name => `${name}.spec.mjs`);
const desktop = { width: 1440, height: 900 };

export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: process.env.CI ? 4 : 2,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { screenshot: 'only-on-failure' },
  projects: [
    { name: 'extension', use: { app: 'extension' }, testIgnore: ['web.spec.mjs', 'still.spec.mjs'] },
    { name: 'web-390', use: { app: 'web', size: phone }, testIgnore: ['still.spec.mjs', ...extensionOnly] },
    { name: 'web-1440', use: { app: 'web', size: desktop }, testMatch: ['checks.spec.mjs', 'truth.spec.mjs', 'web.spec.mjs'] },
    { name: 'web-reduced-motion', use: { app: 'web', size: phone, still: true }, testMatch: ['checks.spec.mjs', 'still.spec.mjs'] },
  ],
});
