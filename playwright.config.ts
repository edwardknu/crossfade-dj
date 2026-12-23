import { defineConfig, devices } from '@playwright/test'

const touchTests = /(tablet|layouts)\.spec/
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  workers: 4,
  timeout: 45_000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4178', acceptDownloads: true, actionTimeout: 6000 },
  webServer: { command: 'node node_modules/vite/bin/vite.js preview --port 4178 --strictPort', port: 4178, reuseExistingServer: true },
  projects: [
    { name: 'chromium', testIgnore: /(tablet|webkit)\.spec/, use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } } },
    // iPad size, touch input and user agent on Chromium, which allows real multi-finger events in tests.
    { name: 'tablet-touch', testMatch: touchTests, use: { viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
    // Safari's engine. Not iPadOS itself, but the closest automated check available off-device.
    { name: 'webkit-ipad', testMatch: /webkit\.spec|layouts\.spec/, use: { ...devices['iPad Pro 11 landscape'] } },
  ],
})
