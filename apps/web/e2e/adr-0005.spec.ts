import { expect, test } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { encryptBody, importKey, keyFromJoinUrl } from "../../../packages/core/src/crypto";

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

test.describe("ADR 0005 — lưu giữ và xóa dữ liệu học sinh", () => {
  test("giáo viên: nhắc 180 ngày, xóa dữ liệu lớp sạch trên máy & relay (404), giữ nguyên 4 store kho đề", async ({ page }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;
      await page.goto("/");

      // 1. Nhập đề mẫu để có đủ 4 store kho đề (questions, warnings, meta, media).
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

      // 2. Tạo phiên trực tiếp trên relay thật.
      await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
      await page.locator("#live-relay").fill(relayBase);
      await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();
      const joinLink = (await page.getByTestId("live-join-link").innerText()).trim();
      const parsed = new URL(joinLink);
      const sessionId = decodeURIComponent(parsed.pathname.replace(/^\/s\//, ""));
      const keyStr = keyFromJoinUrl(joinLink);
      expect(keyStr).toBeTruthy();
      const sessionKey = await importKey(keyStr!);

      // 3. Gửi 1 bài mẫu và kéo + ack vào IndexedDB.
      const attemptId = "11111111-1111-4111-8111-111111111111";
      const ct = await encryptBody(
        sessionKey,
        {
          attempt_id: attemptId,
          seq: 1,
          submitted: true,
          events: [
            {
              attempt_id: attemptId,
              session_id: sessionId,
              student_code: "HS-01",
              variant_code: "101",
              question_id: "q1",
              position: 1,
              selected: "A",
              time_spent_ms: 1000,
              answered_at: new Date().toISOString(),
            },
          ],
        },
        { field: "attempt", sessionId, attemptId, seq: 1 },
      );
      const putRes = await fetch(`${relayBase}/v1/sessions/${sessionId}/attempts/${attemptId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: true, ciphertext: ct }),
      });
      expect(putRes.status).toBe(200);
      await page.getByRole("button", { name: "Kéo bài & ack" }).click();
      await expect(page.getByTestId("live-pulled-count")).toHaveText("1");

      // 4. Giả lập phiên cũ hơn 180 ngày để kiểm tra nhắc nhẹ.
      await page.evaluate(async (sid) => {
        const req = indexedDB.open("vietexam-teacher-db", 3);
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction("sessions", "readwrite");
        const store = tx.objectStore("sessions");
        const rec = await new Promise<Record<string, unknown>>((resolve, reject) => {
          const r = store.get(sid);
          r.onsuccess = () => resolve(r.result as Record<string, unknown>);
          r.onerror = () => reject(r.error);
        });
        rec.created_at = new Date(Date.now() - 185 * 24 * 60 * 60 * 1000).toISOString();
        store.put(rec);
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
      }, sessionId);

      await page.reload();
      await expect(page.getByTestId("retention-180-banner")).toContainText("180 ngày");

      // 5. Mở tab Trực tiếp → bấm "Xóa dữ liệu lớp" và kiểm tra hộp thoại xác nhận.
      await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
      await expect(page.getByTestId("live-retention-180-warning")).toContainText("180 ngày");
      await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
      const dialog = page.getByTestId("clear-class-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("1 phiên");
      await expect(dialog).toContainText("1 bài làm");
      await expect(dialog).toContainText("xuất báo cáo");
      await expect(dialog).toContainText("ngoài tầm ứng dụng");

      // 6. Xác nhận xóa → sessions/attempts rỗng, kho đề nguyên vẹn, relay trả 404.
      await page.getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
      await expect(page.getByText(/Đã xóa toàn bộ dữ liệu lớp/)).toBeVisible();

      const counts = await page.evaluate(async () => {
        const req = indexedDB.open("vietexam-teacher-db", 3);
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const countStore = (name: string) =>
          new Promise<number>((resolve, reject) => {
            const tx = db.transaction(name, "readonly");
            const r = tx.objectStore(name).count();
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          });
        const out = {
          sessions: await countStore("sessions"),
          attempts: await countStore("attempts"),
          questions: await countStore("questions"),
          warnings: await countStore("warnings"),
          meta: await countStore("meta"),
        };
        db.close();
        return out;
      });

      expect(counts.sessions).toBe(0);
      expect(counts.attempts).toBe(0);
      expect(counts.questions).toBe(10);
      expect(counts.warnings).toBeGreaterThan(0);
      expect(counts.meta).toBeGreaterThan(0);

      const getRes = await fetch(`${relayBase}/v1/sessions/${sessionId}`);
      expect(getRes.status).toBe(404);
    } finally {
      await relay.close();
    }
  });

  test("giáo viên: khi relay lỗi xóa phiên vẫn xóa attempts và giữ sessions để thử lại kèm expires_at", async ({ page }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;
      await page.goto("/");
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

      await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
      await page.locator("#live-relay").fill(relayBase);
      await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();
      await expect(page.getByTestId("live-join-link")).toBeVisible();

      // Chặn DELETE tới relay để giả lập lỗi mạng/500.
      await page.route("**/v1/sessions/*", async (route) => {
        if (route.request().method() === "DELETE") {
          await route.fulfill({ status: 500, body: "server error" });
          return;
        }
        await route.continue();
      });

      await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
      await page.getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

      await expect(page.getByRole("alert")).toContainText("Bản mã trên máy chủ tự xóa trước");

      const counts = await page.evaluate(async () => {
        const req = indexedDB.open("vietexam-teacher-db", 3);
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const countStore = (name: string) =>
          new Promise<number>((resolve, reject) => {
            const tx = db.transaction(name, "readonly");
            const r = tx.objectStore(name).count();
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          });
        const out = {
          sessions: await countStore("sessions"),
          attempts: await countStore("attempts"),
          questions: await countStore("questions"),
        };
        db.close();
        return out;
      });

      expect(counts.attempts).toBe(0);
      expect(counts.sessions).toBe(1);
      expect(counts.questions).toBe(10);
    } finally {
      await relay.close();
    }
  });

  test("giáo viên: khi xóa nhiều phiên mà relay lỗi một phần, gỡ phiên đang mở nếu đã xóa xong và báo rõ giữ phiên lỗi", async ({ page }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;
      await page.goto("/");
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

      await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
      await page.locator("#live-relay").fill(relayBase);
      await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();
      const joinLink = (await page.getByTestId("live-join-link").innerText()).trim();
      const activeSessionId = decodeURIComponent(new URL(joinLink).pathname.replace(/^\/s\//, ""));

      const failingSessionId = "session-keep-on-error";
      const failingExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await page.evaluate(
        async ({ sid, expiresAt, base }) => {
          const req = indexedDB.open("vietexam-teacher-db", 3);
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const tx = db.transaction("sessions", "readwrite");
          tx.objectStore("sessions").put({
            session_id: sid,
            teacher_token: "tok-fail",
            key_string: "key-fail",
            relay_base: base,
            join_link: `${base}/s/${sid}#k=key-fail`,
            title: "Phiên lỗi",
            variant_code: "101",
            ends_at: expiresAt,
            expires_at: expiresAt,
            created_at: new Date().toISOString(),
            status: "open",
            revealed: false,
            question_count: 10,
            reveal_payload: { answers: {} },
            cursor: "0",
          });
          await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          db.close();
        },
        { sid: failingSessionId, expiresAt: failingExpiresAt, base: relayBase },
      );

      // Chặn DELETE chỉ cho phiên thứ hai; phiên đang mở xóa thành công.
      await page.route(`**/v1/sessions/${failingSessionId}`, async (route) => {
        if (route.request().method() === "DELETE") {
          await route.fulfill({ status: 500, body: "server error" });
          return;
        }
        await route.continue();
      });

      await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
      await page.getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

      const alert = page.getByRole("alert");
      await expect(alert).toContainText("đang giữ lại để thử lại");
      await expect(alert).toContainText(failingSessionId);
      await expect(page.getByTestId("live-join-link")).toBeHidden();

      const remainingIds = await page.evaluate(async () => {
        const req = indexedDB.open("vietexam-teacher-db", 3);
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const keys = await new Promise<string[]>((resolve, reject) => {
          const tx = db.transaction("sessions", "readonly");
          const r = tx.objectStore("sessions").getAllKeys();
          r.onsuccess = () => resolve(r.result.map(String));
          r.onerror = () => reject(r.error);
        });
        db.close();
        return keys;
      });
      expect(remainingIds).toEqual([failingSessionId]);
      expect((await fetch(`${relayBase}/v1/sessions/${activeSessionId}`)).status).toBe(404);
    } finally {
      await relay.close();
    }
  });

  test("học sinh: tự xóa phiên quá 7 ngày nhưng giữ bài chờ gửi trong vòng 24 giờ", async ({ page }) => {
    await page.goto("/s/no-key");
    await expect(page.getByText("Không mở được bài thi")).toBeVisible();

    // Ghi 2 bản ghi: 1 quá 7 ngày đã ack, 1 còn chờ gửi mới 2 giờ trước.
    await page.evaluate(async () => {
      const req = indexedDB.open("vietexam-student-db", 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("attempts")) db.createObjectStore("attempts", { keyPath: "session_id" });
        if (!db.objectStoreNames.contains("exams")) db.createObjectStore("exams", { keyPath: "session_id" });
        if (!db.objectStoreNames.contains("reveals")) db.createObjectStore("reveals", { keyPath: "session_id" });
      };
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const now = Date.now();
      const tx = db.transaction(["attempts", "exams", "reveals"], "readwrite");
      tx.objectStore("attempts").put({
        session_id: "old-session",
        attempt_id: "a-old",
        student_code: "HS-OLD",
        variant_code: "101",
        current_seq: 1,
        last_acked_seq: 1,
        submitted: true,
        events: [],
        pending_seq: null,
        pending_ciphertext: null,
        session_closed: false,
        last_error: null,
        updated_at: new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString(),
      });
      tx.objectStore("exams").put({ session_id: "old-session", title: "Old", variant_code: "101", questions: [] });
      tx.objectStore("reveals").put({ session_id: "old-session", answers: {} });

      tx.objectStore("attempts").put({
        session_id: "pending-session",
        attempt_id: "a-pending",
        student_code: "HS-NEW",
        variant_code: "101",
        current_seq: 1,
        last_acked_seq: 0,
        submitted: false,
        events: [],
        pending_seq: 1,
        pending_ciphertext: "cipher-1",
        session_closed: false,
        last_error: "offline",
        updated_at: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      });
      tx.objectStore("exams").put({ session_id: "pending-session", title: "Pending", variant_code: "101", questions: [] });
      tx.objectStore("exams").put({ session_id: "orphan-exam", title: "Orphan", variant_code: "101", questions: [] });
      tx.objectStore("reveals").put({ session_id: "orphan-reveal", answers: {} });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });

    // Tải lại trang học sinh để kích hoạt clearExpiredStudentSessions().
    await page.reload();
    await expect(page.getByText("Không mở được bài thi")).toBeVisible();

    const remaining = await page.evaluate(async () => {
      const req = indexedDB.open("vietexam-student-db", 1);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const keysOf = (name: string) =>
        new Promise<string[]>((resolve, reject) => {
          const tx = db.transaction(name, "readonly");
          const r = tx.objectStore(name).getAllKeys();
          r.onsuccess = () => resolve(r.result.map(String));
          r.onerror = () => reject(r.error);
        });
      const out = {
        attempts: await keysOf("attempts"),
        exams: await keysOf("exams"),
        reveals: await keysOf("reveals"),
      };
      db.close();
      return out;
    });

    expect(remaining.attempts).toEqual(["pending-session"]);
    expect(remaining.exams).toEqual(["pending-session"]);
    expect(remaining.reveals).toEqual([]);
  });
});
