import { defineConfig } from "@playwright/test";

/**
 * Electron end-to-end configuration.
 *
 * These tests launch the real built main process and renderer bundle; they do
 * not use a browser. A build (`npm run build`) must exist before running.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results/e2e",
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
