import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PORT || 3000);
// Set BASE_URL to run against an already deployed store; otherwise the demo app is started automatically.
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 2 : undefined,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: isCI
    ? [['list'], ['html', { open: 'never' }], ['junit', { outputFile: 'test-results/junit.xml' }]]
    : [['list'], ['html', { open: 'never' }]],

  use: {
    baseURL: BASE_URL,
    testIdAttribute: 'data-testid',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10_000,
  },

  projects: [
    // Pure API tests - no browser needed.
    { name: 'api', testDir: './tests/api', use: {} },

    // UI tests on desktop browsers.
    { name: 'chromium', testIgnore: /api\//, use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testIgnore: /api\//, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testIgnore: /api\//, use: { ...devices['Desktop Safari'] } },

    // Responsive check of the critical paths on a phone viewport.
    { name: 'mobile-chrome', testIgnore: /api\//, grep: /@smoke/, use: { ...devices['Pixel 7'] } },
  ],

  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'node demo-app/server.js',
        url: `${BASE_URL}/api/health`,
        reuseExistingServer: !isCI,
        timeout: 30_000,
        env: { PORT: String(PORT) },
      },
});
