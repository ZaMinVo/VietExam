// Chạy: npm --workspace=apps/web run build && npx playwright test -c tests/e2e/quiz/playwright.config.ts
import { defineConfig } from "@playwright/test";

declare const process: { env: Record<string, string | undefined> };
const port = Number(process.env.E2E_QUIZ_PORT || 4183);

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  outputDir: "../../../test-results/quiz",
  timeout: 90_000,
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  webServer: {
    command: `npm --workspace=apps/web run preview -- --port ${port}`,
    cwd: "../../..",
    // Chờ chính tiến trình này nghe cổng, không dùng lại server của người khác.
    wait: { stdout: /Local/ },
    timeout: 30_000,
  },
});
