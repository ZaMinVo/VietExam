// Chạy ở gốc repo: npx playwright test -c tests/e2e/paper-exam/playwright.config.ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  outputDir: "../../../test-results/paper-exam",
  timeout: 30_000,
  workers: 1,
  reporter: "list",
});
