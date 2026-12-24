import { defineConfig } from "@playwright/test";

// Đặt E2E_PORT để chạy song song nhiều worktree trên một máy.
const port = Number(process.env.E2E_PORT || 4173);

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    // Dựng lại với CSP cho phép relay tại máy (bản build thường chặn http://127.0.0.1).
    command: `npm run build && npm run preview -- --port ${port}`,
    env: { VIETEXAM_LOCAL_RELAY: "1" },
    // Chờ chính tiến trình này báo đã nghe cổng, không dò URL: dò URL thì server của worktree khác
    // cũng trả lời được, test chạy nhầm bản build (sw-update.spec.ts còn ghi đè dist) và đỏ ngẫu nhiên.
    // Cổng đang bận thì preview thoát (strictPort) và cả lượt dừng ngay.
    wait: { stdout: /Local:/ },
    timeout: 120_000,
  },
});
