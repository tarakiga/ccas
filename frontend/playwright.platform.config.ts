import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests of the platform web app against the real API
 * (`npm run e2e:platform`). `e2e/platform/stack.mjs` seeds the demo
 * organisation and starts the API (port 8100) and the web app (port 3100).
 *
 * The tests share one seeded organisation and change its data, so they run one
 * at a time. Chrome is the installed Google Chrome (`channel: 'chrome'`), so no
 * Playwright browser download is needed.
 */
export default defineConfig({
  testDir: './e2e/platform',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './e2e/platform/stack.mjs',
  outputDir: './e2e/platform/.stack/test-results',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://demo.localhost:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    navigationTimeout: 60_000,
    actionTimeout: 15_000,
  },
  projects: [
    {
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
  ],
})
