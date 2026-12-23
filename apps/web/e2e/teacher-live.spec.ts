import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { decryptBody, encryptBody, importKey, keyFromJoinUrl } from "../../../packages/core/src/crypto";
import type { AttemptSnapshot } from "../../../packages/core/src/schema";

const SCREENSHOT_DIR = process.env.VIETEXAM_SCREENSHOT_DIR ?? "";
const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

test.describe("Màn giáo viên trực tiếp (bước 2.3)", () => {
  test("tạo phiên trên relay thật → QR chứa #k= → 30 học sinh giả nộp bài → SSE khớp → màn chiếu chỉ hiện student_code → kéo & ack xóa bản mã → hiện đáp án → đóng phiên", async ({
    page,
  }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/");

      // 1. Nhập dữ liệu mẫu
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

      // 2. Chuyển sang tab Trực tiếp và tạo phiên trên relay thật
      await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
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

      // 5. Kéo bài & ack → lưu IndexedDB trước, rồi relay xóa 30 bản mã
      await page.getByRole("button", { name: "Kéo bài & ack" }).click();
      await expect(page.getByTestId("live-pulled-count")).toHaveText("30", { timeout: 10_000 });
      await expect(page.getByText(/relay đã xóa 30 bản mã/)).toBeVisible();

      // Tải lại trang giáo viên sau khi kéo & ack → vẫn phải khôi phục đủ 30 bài từ IndexedDB!
      await page.reload();
      await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
      await expect(page.getByTestId("live-pulled-count")).toHaveText("30", { timeout: 10_000 });
      await expect(page.getByText("HS-01")).toBeVisible();
      await expect(page.getByText("HS-30")).toBeVisible();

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

  test("2 tab giáo viên + học sinh thật end-to-end qua relay thật và seq-AAD", async ({ context }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });

    const teacherPage = await context.newPage();
    const studentPage = await context.newPage();

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;

      // Chuyển tiếp /v1 của tab học sinh sang relay thật (để giữ nguyên chính sách same-origin không ?relay=).
      await studentPage.route("**/v1/**", async (route) => {
        const req = route.request();
        const reqUrl = new URL(req.url());
        const target = `${relayBase}${reqUrl.pathname}${reqUrl.search}`;
        const headers: Record<string, string> = {};
        const ct = req.headers()["content-type"];
        if (ct) headers["content-type"] = ct;
        const upstream = await fetch(target, {
          method: req.method(),
          headers,
          body: req.method() === "GET" || req.method() === "HEAD" ? undefined : req.postData() ?? undefined,
        });
        await route.fulfill({
          status: upstream.status,
          contentType: upstream.headers.get("content-type") ?? "application/json",
          body: await upstream.text(),
        });
      });

      // Giáo viên tạo phiên từ đề mẫu
      await teacherPage.goto("/");
      await teacherPage.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(teacherPage.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();
      await teacherPage.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
      await teacherPage.getByLabel("Địa chỉ relay").fill(relayBase);
      await teacherPage.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();

      const joinLink = (await teacherPage.getByTestId("live-join-link").textContent()) ?? "";
      const pathAndHash = joinLink.replace(/^https?:\/\/[^/]+/, "");

      // Học sinh mở link QR, nhập mã, trả lời câu 1 và nộp bài
      await studentPage.goto(pathAndHash);
      await expect(studentPage.getByRole("heading", { name: "Vào làm bài" })).toBeVisible();
      await studentPage.getByLabel("Mã học sinh").fill("HS-REAL-01");
      await studentPage.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(studentPage.getByRole("heading", { name: "Câu 1" })).toBeVisible();
      await studentPage.getByRole("radio").first().click();
      await expect(studentPage.getByTestId("sync-status")).toContainText("Đã đồng bộ (seq #1)");
      await studentPage.getByRole("button", { name: "Nộp bài" }).first().click();
      await expect(studentPage.getByTestId("submitted-view")).toBeVisible();

      // Giáo viên thấy SSE 1/1 và kéo + ack thấy đúng HS-REAL-01
      await expect(teacherPage.getByTestId("live-submitted-count")).toHaveText("1", { timeout: 10_000 });
      await teacherPage.getByRole("button", { name: "Kéo bài & ack" }).click();
      await expect(teacherPage.getByTestId("live-pulled-count")).toHaveText("1", { timeout: 10_000 });
      await expect(teacherPage.getByText("HS-REAL-01")).toBeVisible();
    } finally {
      await teacherPage.close();
      await studentPage.close();
      await relay.close();
    }
  });
});
