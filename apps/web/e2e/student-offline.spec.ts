import { expect, test } from "@playwright/test";
import type { AttemptSnapshot } from "@vietexam/core/schema";
import { createExamCrypto, generateKey } from "../src/student/crypto";
import type { StudentExamPayload, StudentRevealPayload } from "../src/student/types";

const SCREENSHOT_DIR = process.env.VIETEXAM_SCREENSHOT_DIR ?? "";

interface MockStoredAttempt {
  attempt_id: string;
  seq: number;
  submitted: boolean;
  ciphertext: string;
}

test.describe("Web học sinh — offline queue & E2EE", () => {
  test("mở link QR (#k= không gửi lên server) → cắt mạng giữa bài → tải lại vẫn còn → bật mạng tự gửi đủ không trùng → xem đáp án", async ({
    page,
    context,
  }) => {
    const sessionId = "sess-e2e-24";
    const key = generateKey();
    const cryptoImpl = await createExamCrypto(key);

    // Đề mã hóa trước khi relay cấp session_id nên KHÔNG chứa session_id bên trong.
    const examPayload: StudentExamPayload = {
      title: "Kiểm tra nhanh Vật lý 12",
      variant_code: "101",
      questions: [
        {
          id: "q1",
          position: 1,
          stem: [{ kind: "text", text: "Chu kỳ dao động của con lắc lò xo là?" }],
          options: [
            { id: "A", content: [{ kind: "text", text: "T = 2π/ω" }] },
            { id: "B", content: [{ kind: "text", text: "T = ω/(2π)" }] },
            { id: "C", content: [{ kind: "text", text: "T = 1/ω" }] },
            { id: "D", content: [{ kind: "text", text: "T = 2πω" }] },
          ],
        },
        {
          id: "q2",
          position: 2,
          stem: [{ kind: "text", text: "Đơn vị của cảm kháng ZL là?" }],
          options: [
            { id: "A", content: [{ kind: "text", text: "Vôn (V)" }] },
            { id: "B", content: [{ kind: "text", text: "Ôm (Ω)" }] },
            { id: "C", content: [{ kind: "text", text: "Fara (F)" }] },
            { id: "D", content: [{ kind: "text", text: "Hăng-ri (H)" }] },
          ],
        },
        {
          id: "q3",
          position: 3,
          stem: [{ kind: "text", text: "Chiết suất của nước lớn nhất với ánh sáng màu nào?" }],
          options: [
            { id: "A", content: [{ kind: "text", text: "Đỏ" }] },
            { id: "B", content: [{ kind: "text", text: "Vàng" }] },
            { id: "C", content: [{ kind: "text", text: "Lục" }] },
            { id: "D", content: [{ kind: "text", text: "Tím" }] },
          ],
        },
      ],
    };

    const revealPayload: StudentRevealPayload = {
      answers: {
        q1: { correct: ["A"], explanation: [{ kind: "text", text: "Công thức chuẩn T = 2π/ω." }] },
        q2: { correct: ["B"] },
        q3: { correct: ["D"] },
      },
    };

    const examCiphertext = await cryptoImpl.encrypt(examPayload, { field: "exam" });
    let revealCiphertext: string | null = null;
    let relayOffline = false;
    const storedAttempts = new Map<string, MockStoredAttempt>();
    const rawPutBodies: string[] = [];
    const seenRequestUrls: string[] = [];
    const evilRelayHits: string[] = [];

    page.on("request", (req) => {
      if (new URL(req.url()).hostname === "khac.invalid") evilRelayHits.push(req.url());
    });

    // Mock relay đúng hợp đồng ADR 0002 §3.
    await page.route("**/v1/sessions/**", async (route) => {
      if (relayOffline) {
        await route.abort("internetdisconnected");
        return;
      }
      const req = route.request();
      const url = req.url();
      seenRequestUrls.push(url);

      if (req.method() === "GET" && url.endsWith(`/v1/sessions/${sessionId}`)) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            status: "open",
            exam_ciphertext: examCiphertext,
            reveal_ciphertext: revealCiphertext,
          }),
        });
        return;
      }

      const putMatch = url.match(/\/v1\/sessions\/[^/]+\/attempts\/([^/?#]+)$/);
      if (req.method() === "PUT" && putMatch?.[1]) {
        const attemptId = decodeURIComponent(putMatch[1]);
        const bodyText = req.postData() ?? "";
        rawPutBodies.push(bodyText);
        const body = JSON.parse(bodyText) as { seq: number; submitted: boolean; ciphertext: string };
        const existing = storedAttempts.get(attemptId);
        // Upsert giữ seq lớn nhất.
        if (!existing || body.seq > existing.seq) {
          storedAttempts.set(attemptId, {
            attempt_id: attemptId,
            seq: body.seq,
            submitted: body.submitted,
            ciphertext: body.ciphertext,
          });
        }
        const saved = storedAttempts.get(attemptId);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ stored_seq: saved?.seq ?? body.seq }),
        });
        return;
      }

      await route.fulfill({ status: 404, body: "Not found" });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/s/${sessionId}?relay=http%3A%2F%2Fkhac.invalid#k=${key}`);

    // Fragment #k= phải bị xóa khỏi thanh địa chỉ sau khi đọc.
    await expect.poll(async () => page.evaluate(() => window.location.hash)).toBe("");

    // Chờ Service Worker kiểm soát trang để reload offline hoạt động.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
        });
      }
    });

    await expect(page.getByRole("heading", { name: "Vào làm bài" })).toBeVisible();
    await page.getByLabel("Mã học sinh").fill("HS-12A1-09");
    await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();

    await expect(page.getByRole("heading", { name: "Câu 1" })).toBeVisible();
    await page.waitForTimeout(150);
    await page.getByRole("radio", { name: /T = 2π\/ω/ }).click();
    await expect(page.getByTestId("sync-status")).toContainText("Đã gửi cho thầy cô");

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/06-student-quiz-desktop.png`, fullPage: true });
    }

    // Cắt mạng giữa bài (chặn cả mock relay vì page.route chặn trước lớp mạng của Chromium)
    relayOffline = true;
    await context.setOffline(true);

    await page.getByRole("button", { name: "Câu tiếp" }).click();
    await expect(page.getByRole("heading", { name: "Câu 2" })).toBeVisible();
    await page.waitForTimeout(150);
    await page.getByRole("radio", { name: /Ôm \(Ω\)/ }).click();
    await expect(page.getByTestId("sync-status")).toContainText("Bài chưa gửi, sẽ tự gửi khi có mạng");

    // Tải lại trang KHI ĐANG OFFLINE → bài và các câu đã chọn vẫn còn
    await page.reload();
    await expect(page.getByText(/Đã chọn 2\/3 câu/)).toBeVisible();

    await page.getByRole("button", { name: "3", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Câu 3" })).toBeVisible();
    await page.waitForTimeout(150);
    await page.getByRole("radio", { name: /Tím/ }).click();

    // Nộp bài khi vẫn offline
    await page.getByRole("button", { name: "Nộp bài" }).last().click();
    await expect(page.getByTestId("submitted-view")).toBeVisible();
    await expect(page.getByText(/Bài đã lưu trên máy/)).toBeVisible();

    if (SCREENSHOT_DIR) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/07-student-offline-mobile.png`, fullPage: true });
    }

    // Bật mạng lại → hàng đợi offline tự gửi lại bản mới nhất
    relayOffline = false;
    await context.setOffline(false);
    await expect(page.getByText(/Thầy cô đã nhận bài của em/)).toBeVisible({ timeout: 10_000 });

    // Kiểm tra dữ liệu trên mock relay: đúng 1 bản ghi (không trùng), đã nộp, mã hóa hoàn toàn
    expect(storedAttempts.size).toBe(1);
    const saved = Array.from(storedAttempts.values())[0];
    expect(saved?.submitted).toBe(true);
    expect(saved?.seq).toBeGreaterThanOrEqual(4);

    // Không có dữ liệu nhạy cảm dạng rõ trong request body hay URL
    for (const url of seenRequestUrls) {
      expect(url).not.toContain("#k=");
      expect(url).not.toContain(key);
    }
    for (const body of rawPutBodies) {
      expect(body).not.toContain("HS-12A1-09");
      expect(body).not.toContain("student_code");
    }

    // Giải mã snapshot trên relay bằng đúng AAD (gồm seq) để xác nhận đủ 3 đáp án và thời gian từng câu > 0
    const decrypted = (await cryptoImpl.decrypt(saved?.ciphertext ?? "", {
      field: "attempt",
      sessionId,
      attemptId: saved?.attempt_id ?? "",
      seq: saved?.seq ?? 0,
    })) as AttemptSnapshot;
    expect(decrypted.submitted).toBe(true);
    expect(decrypted.events).toHaveLength(3);
    expect(decrypted.events.find((e) => e.question_id === "q1")?.selected).toBe("A");
    expect(decrypted.events.find((e) => e.question_id === "q2")?.selected).toBe("B");
    expect(decrypted.events.find((e) => e.question_id === "q3")?.selected).toBe("D");
    for (const ev of decrypted.events) {
      expect(ev.session_id).toBe(sessionId);
      expect(ev.time_spent_ms ?? 0).toBeGreaterThan(0);
    }

    // Giáo viên công bố đáp án → học sinh bấm Kiểm tra đáp án
    revealCiphertext = await cryptoImpl.encrypt(revealPayload, { field: "reveal", sessionId });
    await page.getByRole("button", { name: "Kiểm tra đáp án" }).click();
    await expect(page.getByTestId("reveal-section")).toBeVisible();
    await expect(page.getByText("Công thức chuẩn T = 2π/ω.")).toBeVisible();

    // Không có request nào bị chuyển hướng sang ?relay=http://khac.invalid
    expect(evilRelayHits).toEqual([]);

    // Máy dùng chung mở lại link sau khi bài đã nộp và ack → không thấy mã/bài người trước
    await page.goto(`/s/${sessionId}#k=${key}`);
    await expect(page.getByRole("heading", { name: "Vào làm bài" })).toBeVisible();
    await expect(page.getByLabel("Mã học sinh")).toHaveValue("");

    // Service Worker tuyệt đối không được cache bất kỳ phản hồi /v1/ nào
    const cachedUrls = await page.evaluate(async () => {
      const keys = await caches.keys();
      const out: string[] = [];
      for (const k of keys) {
        const cache = await caches.open(k);
        const reqs = await cache.keys();
        out.push(...reqs.map((r) => r.url));
      }
      return out;
    });
    expect(cachedUrls.filter((u) => u.includes("/v1/"))).toEqual([]);
  });
});
