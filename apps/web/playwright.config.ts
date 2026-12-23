import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run preview",
    // Chờ chính tiến trình này báo đã nghe cổng, không dò URL: dò URL thì server của worktree khác
    // cũng trả lời được, test chạy nhầm bản build (sw-update.spec.ts còn ghi đè dist) và đỏ ngẫu nhiên.
    // Cổng đang bận thì preview thoát (strictPort) và cả lượt dừng ngay.
    wait: { stdout: /Local/ },
    timeout: 30_000,
  },
});
