const { defineConfig, devices } = require('@playwright/test');
const path = require('path');

module.exports = defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  fullyParallel: false,
  reporter: 'list',
  webServer: {
    command: 'node scripts/serve.cjs',
    url: 'http://127.0.0.1:8765',
    reuseExistingServer: true,
  },
  use: {
    baseURL: `file://${path.resolve(__dirname, 'index.html')}`,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
