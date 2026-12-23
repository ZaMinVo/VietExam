import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { decryptBody, encryptBody, importKey, keyFromJoinUrl } from "../../../packages/core/src/crypto";
import type { AttemptSnapshot } from "../../../packages/core/src/schema";

const SCREENSHOT_DIR = process.env.VIETEXAM_SCREENSHOT_DIR ?? "";

test.describe("Màn giáo viên trực tiếp (bước 2.3)", () => {
  test("tạo phiên trên relay thật → QR chứa #k= → 30 học sinh giả nộp bài → SSE khớp → màn chiếu chỉ hiện student_code → kéo & ack xóa bản mã → hiện đáp án → đóng phiên", async ({
    page,
  }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: "http://127.0.0.1:4173",
      allowedOrigins: ["http://127.0.0.1:4173", "http://127.0.0.1:4183"],
    });

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/");

      // 1. Nhập dữ liệu mẫu
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

      // 2. Chuyển sang tab Trực tiếp và tạo phiên trên relay thật
      await page.getByRole("navigation").getByRole("button", { name: "Trực tiếp" }).click();
      await expect(page.getByRole("heading", { name: "Quiz trực tiếp qua QR" })).toBeVisible();

      await page.getByLabel("Tên bài kiểm tra").fill("Kiểm tra 15 phút Vật lý");
      await page.getByLabel("Địa chỉ relay").fill(relayBase);
      await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();

      const joinLinkEl = page.getByTestId("live-join-link");
      await expect(joinLinkEl).toBeVisible();
      const joinLink = (await joinLinkEl.textContent()) ?? "";
      expect(joinLink).toMatch(/\/s\/[A-Za-z0-9_-]{22}#k=[A-Za-z0-9_-]{43}$/);

      const keyStr = keyFromJoinUrl(joinLink);
      expect(keyStr).not.toBeNull();
      const sessionKey = await importKey(keyStr ?? "");
      const sessionId = /\/s\/([A-Za-z0-9_-]{22})#k=/.exec(joinLink)?.[1] ?? "";
      expect(sessionId).toHaveLength(22);

      // Kiểm tra QR image đã render SVG
      await expect(page.getByRole("img", { name: "Mã QR tham gia bài kiểm tra" })).toBeVisible();
      await expect(page.getByText("SSE trực tiếp")).toBeVisible();

      // 3. Mô phỏng 30 học sinh giả gửi bài (mã hóa bằng đúng khóa + AAD)
      const studentCodes = Array.from({ length: 30 }, (_, i) => `HS-${String(i + 1).padStart(2, "0")}`);
      const attemptIds: string[] = [];

      await Promise.all(
        studentCodes.map(async (code) => {
          const attemptId = randomUUID();
          attemptIds.push(attemptId);
          const snapshot: AttemptSnapshot = {
            attempt_id: attemptId,
            seq: 1,
            submitted: true,
            events: [
              {
                attempt_id: attemptId,
                session_id: sessionId,
                student_code: code,
                variant_code: "101",
                question_id: "q-1",
                position: 1,
                selected: "A",
                time_spent_ms: 1200,
                answered_at: new Date().toISOString(),
              },
            ],
          };
          const ct = await encryptBody(sessionKey, snapshot, {
            field: "attempt",
            sessionId,
            attemptId,
            seq: 1,
          });
          const res = await fetch(`${relayBase}/v1/sessions/${sessionId}/attempts/${attemptId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ seq: 1, submitted: true, ciphertext: ct }),
          });
          expect(res.status).toBe(200);
        }),
      );

      // 4. Bộ đếm SSE phải khớp đúng 30 đã vào / 30 đã nộp
      await expect(page.getByTestId("live-joined-count")).toHaveText("30", { timeout: 10_000 });
      await expect(page.getByTestId("live-submitted-count")).toHaveText("30", { timeout: 10_000 });

      // 5. Kéo bài & ack → relay xóa 30 bản mã
      await page.getByRole("button", { name: "Kéo bài & ack" }).click();
      await expect(page.getByTestId("live-pulled-count")).toHaveText("30", { timeout: 10_000 });
      await expect(page.getByText(/relay đã xóa 30 bản mã/)).toBeVisible();

      if (SCREENSHOT_DIR) {
        await page.screenshot({ path: `${SCREENSHOT_DIR}/08-teacher-live-desktop.png`, fullPage: true });
      }

      // 6. Màn chiếu chỉ hiện student_code (không có attempt_id, email, tên…)
      await page.getByRole("button", { name: "Mở màn chiếu" }).click();
      const projector = page.getByTestId("projector-view");
      await expect(projector).toBeVisible();
      const codesList = page.getByTestId("projector-student-codes");
      await expect(codesList.locator("li")).toHaveCount(30);
      const projectorText = (await projector.textContent()) ?? "";
      for (const code of studentCodes) {
        expect(projectorText).toContain(code);
      }
      for (const id of attemptIds) {
        expect(projectorText).not.toContain(id);
      }

      if (SCREENSHOT_DIR) {
        await page.screenshot({ path: `${SCREENSHOT_DIR}/09-teacher-projector-desktop.png`, fullPage: true });
      }

      await page.getByRole("button", { name: "Thoát màn chiếu" }).click();

      // 7. Hiện đáp án → kiểm tra relay trả reveal_ciphertext giải mã được bằng đúng AAD
      await page.getByRole("button", { name: "Hiện đáp án" }).click();
      await expect(page.getByText("Đã hiện đáp án")).toBeVisible();
      const sessionRes = await fetch(`${relayBase}/v1/sessions/${sessionId}`);
      const sessionJson = (await sessionRes.json()) as { status: string; reveal_ciphertext: string | null };
      expect(sessionJson.reveal_ciphertext).not.toBeNull();
      const decryptedReveal = (await decryptBody(sessionKey, sessionJson.reveal_ciphertext ?? "", {
        field: "reveal",
        sessionId,
      })) as { answers: Record<string, { correct: string[] }> };
      expect(Object.keys(decryptedReveal.answers).length).toBeGreaterThan(0);

      // 8. Đóng phiên
      await page.getByRole("button", { name: "Đóng phiên" }).click();
      await expect(page.getByText("Đã đóng phiên thi")).toBeVisible();
      const closedRes = await fetch(`${relayBase}/v1/sessions/${sessionId}`);
      const closedJson = (await closedRes.json()) as { status: string };
      expect(closedJson.status).toBe("closed");
    } finally {
      await relay.close();
    }
  });
});
