const { defineConfig } = require('@playwright/test');

const port = process.env.PORT || '4174';

module.exports = defineConfig({
  testDir: './tests',
  timeout: 10_000,
  expect: { timeout: 1_000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    // Set PW_CHANNEL=chrome or msedge to use an installed browser.
    channel: process.env.PW_CHANNEL || undefined,
  },
  webServer: { command: 'node server.js', url: `http://127.0.0.1:${port}/cart`, cwd: __dirname, reuseExistingServer: false },
});
