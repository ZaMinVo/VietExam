import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { encryptBody, importKey, keyFromJoinUrl } from "../../../packages/core/src/crypto";
import type { AttemptSnapshot } from "../../../packages/core/src/schema";

const WEB_ORIGIN = `http://127.0.0.1:${process.env.E2E_PORT || "4173"}`;
const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name }).click();

/** Câu lỗi nằm trọn trong khung nhìn và không bị thanh cố định che, không cuộn thêm. */
async function expectSeen(alert: Locator, text: string) {
  await expect(alert).toContainText(text);
  await expect(alert).not.toContainText(/Failed to fetch|NetworkError|HTTP \d/i);
  const seen = await alert.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.top >= 0 && r.bottom <= window.innerHeight && !!top && el.contains(top);
  });
  expect(seen, `"${text}" phải thấy được mà không cần cuộn`).toBe(true);
}

for (const [width, height] of [[1280, 800], [390, 844]] as const) {
  test(`Thi online ngắt mạng khi nhận bài, xác nhận, hiện đáp án, đóng phiên (${width}x${height})`, async ({ page }) => {
    const relay = await startRelay({
      database: ":memory:", port: 0, host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN, allowedOrigins: [WEB_ORIGIN],
    });
    try {
      const base = `http://127.0.0.1:${relay.port}`;
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
      await nav(page, /^Thi online/);
      await page.getByLabel("Địa chỉ máy chủ thi").fill(base);
      await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();
      const joinLink = (await page.getByTestId("live-join-link").textContent()) ?? "";
      const key = await importKey(keyFromJoinUrl(joinLink) ?? "");
      const sessionId = /\/s\/([A-Za-z0-9_-]{22})#k=/.exec(joinLink)?.[1] ?? "";

      for (const code of ["HS-01", "HS-02", "HS-03"]) {
        const attemptId = randomUUID();
        const snapshot: AttemptSnapshot = {
          attempt_id: attemptId, seq: 1, submitted: true,
          events: [{
            attempt_id: attemptId, session_id: sessionId, student_code: code, variant_code: "101",
            question_id: "q-1", position: 1, selected: "A", time_spent_ms: 1, answered_at: new Date().toISOString(),
          }],
        };
        const ciphertext = await encryptBody(key, snapshot, { field: "attempt", sessionId, attemptId, seq: 1 });
        const res = await fetch(`${base}/v1/sessions/${sessionId}/attempts/${attemptId}`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ seq: 1, submitted: true, ciphertext }),
        });
        expect(res.status).toBe(200);
      }
      await expect(page.getByTestId("live-submitted-count")).toHaveText("3");

      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const alert = page.getByRole("alert");
      const offline = async (url: string, name: string, text: string) => {
        await page.route(url, (route) => route.abort("failed"));
        await button(name).click();
        await expectSeen(alert, text);
        await page.unroute(url);
      };

      await offline("**/attempts?after=*", "Nhận bài", "Chưa nhận được bài vì mất kết nối.");
      await offline("**/ack", "Nhận bài", "Đã lưu bài trên máy nhưng chưa xác nhận được");
      await button("Nhận bài").click();
      await expect(page.getByTestId("live-pulled-count")).toHaveText("3");
      await expect(alert).toHaveCount(0);
      for (const code of ["HS-01", "HS-02", "HS-03"]) {
        await expect(page.getByRole("cell", { name: code, exact: true })).toHaveCount(1);
      }

      await offline("**/reveal", "Hiện đáp án", "Chưa hiện được đáp án.");
      await button("Hiện đáp án").click();
      await expect(page.getByText("Đã công bố đáp án")).toBeVisible();
      await expect(alert).toHaveCount(0);

      await offline("**/close", "Đóng phiên", "Chưa đóng được phiên.");
      await button("Đóng phiên").click();
      await expect(page.getByText("Đã đóng phiên thi")).toBeVisible();
      await expect(alert).toHaveCount(0);

      await page.reload();
      await nav(page, /^Thi online/);
      await expect(page.getByTestId("live-pulled-count")).toHaveText("3");
    } finally {
      await relay.close();
    }
  });
}
