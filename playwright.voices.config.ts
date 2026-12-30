import { defineConfig, devices } from "@playwright/test";

/**
 * Avatar voice tests (`pnpm test:voices`). They render speech with the real
 * meSpeak library in Chromium and measure the audio, so they need no
 * backend, no Vite server and no sound card: the files under `public/` are
 * served to the page by the test itself. Kept apart from
 * `playwright.config.ts`, whose global setup requires the e2e backend.
 */
export default defineConfig({
  testDir: "./tests/voices",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  timeout: 120_000,
  use: { ...devices["Desktop Chrome"], headless: true },
});
