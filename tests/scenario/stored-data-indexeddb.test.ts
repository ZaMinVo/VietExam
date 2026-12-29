import { gzipSync, gunzipSync } from "node:zlib";
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Api } from "./browser/entry.ts";
import { HAS_CHROMIUM, startBrowser } from "./browser/harness.ts";
import { emptyBackup } from "./stored-data-fixtures.ts";

declare const ve: Api;

const question = (id: string, text = `Câu ${id}?`) => ({
  id,
  type: "single" as const,
  stem: [{ kind: "text" as const, text }],
  options: ["A", "B"].map((o) => ({ id: o, content: [{ kind: "text" as const, text: o }] })),
  correct: ["A"],
  keep_option_order: false,
  topic: "Toán",
  tags: [],
  source: { file: "t.csv", locator: "row 2" },
  simhash: "0000000000000000",
  low_confidence_hash: false,
  has_media: false,
  has_ole_equation: false,
});

const session = {
  session_id: "phien-1",
  teacher_token: "TOKEN-GIA",
  key_string: "KHOA-GIA",
  relay_base: "http://relay.test",
  join_link: "http://web.test/s/phien-1#k=KHOA-GIA",
  title: "Đề thử",
  variant_code: "101",
  ends_at: "2026-01-01T01:00:00.000Z",
  expires_at: "2026-01-02T00:00:00.000Z",
  created_at: "2026-01-01T00:00:00.000Z",
  status: "open" as const,
  revealed: false,
  question_count: 1,
  // Spec chưa nêu dạng reveal_payload; readBackup chỉ nhận đối tượng có `answers` (dò hộp đen).
  reveal_payload: { answers: {} },
  cursor: "0",
};

/** Tạo cơ sở dữ liệu phiên bản 3 theo mô tả trong spec. */
async function seedV3(page: Page, data: { questions: unknown[]; sessions: unknown[] }) {
  await page.evaluate(
    ({ questions, sessions }) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db", 3);
        req.onupgradeneeded = () => {
          const db = req.result;
          db.createObjectStore("questions", { keyPath: "id" }).createIndex("by-topic", "topic");
          db.createObjectStore("warnings", { keyPath: "id" });
          db.createObjectStore("meta", { keyPath: "key" });
          db.createObjectStore("media");
          db.createObjectStore("sessions", { keyPath: "session_id" });
          db.createObjectStore("attempts", { keyPath: ["session_id", "attempt_id"] }).createIndex(
            "by-session",
            "session_id",
          );
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(["questions", "sessions"], "readwrite");
          for (const q of questions) tx.objectStore("questions").put(q);
          for (const s of sessions) tx.objectStore("sessions").put(s);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    data,
  );
}

const dbShape = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ version: number; stores: string[] }>((resolve) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onsuccess = () => {
          const db = req.result;
          resolve({ version: db.version, stores: [...db.objectStoreNames].sort() });
          db.close();
        };
      }),
  );

const messageOf = (page: Page, run: string) =>
  page.evaluate(`(async () => { try { await ${run}; return "không lỗi"; } catch (e) { return e.message; } })()`);

const makeBackup = async (page: Page, includeResults?: boolean) => {
  const bytes = await page.evaluate(
    async (include) => {
      const blob = await ve.backup.createBackup(include === null ? undefined : { includeResults: include });
      return [...new Uint8Array(await blob.arrayBuffer())];
    },
    includeResults ?? null,
  );
  const text = gunzipSync(Buffer.from(bytes)).toString("utf8");
  return { text, json: JSON.parse(text) as Record<string, unknown[]> & { format: string; version: number } };
};

const restore = (page: Page, data: unknown, mode: "merge" | "replace") =>
  page.evaluate(
    async ({ bytes, mode }) => {
      const { backup } = await ve.backup.readBackup(new Blob([new Uint8Array(bytes)]));
      await ve.backup.restoreBackup(backup, mode);
    },
    { bytes: [...gzipSync(JSON.stringify(data))], mode },
  );

describe.skipIf(!HAS_CHROMIUM)("stored-data (IndexedDB, Chromium thật) [bỏ qua nếu thiếu Chromium]", () => {
  let browser: Awaited<ReturnType<typeof startBrowser>>;
  beforeAll(async () => {
    browser = await startBrowser();
  }, 120_000);
  afterAll(async () => {
    await browser?.close();
  });

  describe("Cơ sở dữ liệu giáo viên", () => {
    it("Máy mới: đủ store, phiên bản 4, có ngân hàng default 'Kho chung'", async () => {
      const page = await browser.openPage();
      const banks = await page.evaluate(async () => {
        await ve.teacher.getDb();
        return ve.teacher.listBanks();
      });
      expect(banks).toMatchObject([{ id: "default", name: "Kho chung" }]);
      const shape = await dbShape(page);
      expect(shape.version).toBe(4);
      expect(shape.stores).toEqual(
        expect.arrayContaining([
          "attempts", "bank_questions", "banks", "exams", "media", "meta", "questions", "sessions", "warnings",
        ]),
      );
    });

    it("Xoá ngân hàng mặc định báo lỗi", async () => {
      const page = await browser.openPage();
      expect(await messageOf(page, "ve.teacher.deleteBank(ve.teacher.DEFAULT_BANK_ID)")).toBe(
        "Không thể xóa Kho chung.",
      );
    });

    it("Môn 41 ký tự báo lỗi độ dài; 40 ký tự được", async () => {
      const page = await browser.openPage();
      const create = (n: number) =>
        messageOf(page, `ve.teacher.createBank({subject:"a".repeat(${n}), grade:"10", school_year:"2026"})`);
      expect(await create(41)).toBe("Môn, lớp và năm học phải có từ 1 đến 40 ký tự.");
      expect(await create(40)).toBe("không lỗi");
    });
  });

  describe("Nâng cấp từ v3", () => {
    it("Có dữ liệu cũ: giữ số câu, phiên thuộc 'Đề cũ', chạy lại không đổi", async () => {
      const page = await browser.openPage();
      await seedV3(page, { questions: [question("q1"), question("q2")], sessions: [session] });
      const read = () =>
        page.evaluate(async () => ({
          questions: (await ve.teacher.loadAllQuestions()).length,
          exams: await ve.teacher.loadExams(),
          sessions: await ve.teacher.loadLiveSessions(),
        }));
      const first = await read();
      expect(first.questions).toBe(2);
      expect(first.exams).toMatchObject([{ title: "Đề cũ", bank_id: "default", variants: [] }]);
      expect(first.sessions).toMatchObject([
        { session_id: "phien-1", bank_id: "default", exam_id: first.exams[0]!.id },
      ]);
      await page.reload({ waitUntil: "load" });
      await page.waitForFunction(() => "ve" in globalThis);
      expect(await read()).toEqual(first);
    });

    it("DB v3 rỗng nâng cấp thành công", async () => {
      const page = await browser.openPage();
      await seedV3(page, { questions: [], sessions: [] });
      expect(await page.evaluate(async () => (await ve.teacher.loadAllQuestions()).length)).toBe(0);
      expect((await dbShape(page)).version).toBe(4);
    });

    it("Một bước ghi thất bại thì DB vẫn là v3 và còn nguyên câu", async () => {
      const page = await browser.openPage();
      await seedV3(page, { questions: [question("q1")], sessions: [] });
      await page.evaluate(() => {
        for (const name of ["put", "add"] as const) {
          const original = IDBObjectStore.prototype[name];
          IDBObjectStore.prototype[name] = function (this: IDBObjectStore, ...args: [unknown, IDBValidKey?]) {
            if (this.name === "bank_questions") throw new Error("ghi hỏng (giả lập)");
            return original.apply(this, args);
          };
        }
      });
      expect(await messageOf(page, "ve.teacher.getDb()")).not.toBe("không lỗi");
      const shape = await dbShape(page);
      expect(shape.version).toBe(3);
      expect(shape.stores).not.toContain("bank_questions");
    });
  });

  describe("Tệp sao lưu", () => {
    const seed = (page: Page) =>
      page.evaluate(
        async ({ q, s }) => {
          await ve.teacher.saveQuestions([q]);
          await ve.teacher.saveLiveSession(s);
          await ve.teacher.savePulledAttemptsAndCursor(
            s.session_id,
            [{ session_id: s.session_id, attempt_id: "a1", student_code: "HS1", seq: 1, submitted: true, answered_count: 0, total_count: 1, events: [] }],
            "1",
          );
        },
        { q: question("q1"), s: session },
      );

    it("Không kèm kết quả: không có phiên và bài", async () => {
      const page = await browser.openPage();
      await seed(page);
      const { json } = await makeBackup(page);
      expect(json.format).toBe("vietexam-backup");
      expect(json.version).toBe(1);
      expect(json.questions).toHaveLength(1);
      expect(json.sessions ?? []).toEqual([]);
      expect(json.attempts ?? []).toEqual([]);
    });

    it("Kèm kết quả: có phiên và bài nhưng không trường bí mật nào", async () => {
      const page = await browser.openPage();
      await seed(page);
      const { json, text } = await makeBackup(page, true);
      expect(json.sessions).toHaveLength(1);
      expect(json.attempts).toHaveLength(1);
      for (const secret of ["teacher_token", "key_string", "join_link", "TOKEN-GIA", "KHOA-GIA"]) {
        expect(text).not.toContain(secret);
      }
    });
  });

  describe("Đọc và khôi phục", () => {
    it("Gộp: câu trùng id giữ bản trên máy, chỉ thêm câu thiếu", async () => {
      const page = await browser.openPage();
      await page.evaluate((q) => ve.teacher.saveQuestions([q]), question("q1", "bản trên máy"));
      const data = emptyBackup();
      data.questions = ["q1", "q2"].map((id) => ({ ...question(id, "bản trong tệp"), bank_id: "default" }));
      await restore(page, data, "merge");
      const stems = await page.evaluate(async () =>
        (await ve.teacher.loadAllQuestions()).map((q) => `${q.id}:${q.stem[0]!.text}`).sort(),
      );
      expect(stems).toEqual(["q1:bản trên máy", "q2:bản trong tệp"]);
    });

    it("Thay: ngân hàng và câu cũ mất, phiên trên máy còn, có default", async () => {
      const page = await browser.openPage();
      await page.evaluate(
        async ({ q, s }) => {
          const bank = await ve.teacher.createBank({ subject: "Lý", grade: "11", school_year: "2026" });
          await ve.teacher.saveQuestions([q], bank.id);
          await ve.teacher.saveQuestions([q]);
          await ve.teacher.saveLiveSession(s);
        },
        { q: question("cu"), s: session },
      );
      await restore(page, emptyBackup(), "replace");
      const after = await page.evaluate(async () => ({
        banks: (await ve.teacher.listBanks()).map((b) => b.id),
        questions: (await ve.teacher.loadAllQuestions()).length,
        sessions: (await ve.teacher.loadLiveSessions()).map((s) => [s.session_id, s.teacher_token]),
      }));
      expect(after).toEqual({ banks: ["default"], questions: 0, sessions: [["phien-1", "TOKEN-GIA"]] });
    });

    it("Phiên khôi phục vào máy mới: bí mật rỗng, closed, restored", async () => {
      const source = await browser.openPage();
      await source.evaluate((s) => ve.teacher.saveLiveSession(s), session);
      const { json } = await makeBackup(source, true);
      const target = await browser.openPage();
      await restore(target, json, "merge");
      expect(await target.evaluate(() => ve.teacher.loadLiveSessions())).toMatchObject([
        { session_id: "phien-1", teacher_token: "", key_string: "", join_link: "", status: "closed", restored: true },
      ]);
    });

    it("Tệp hỏng (câu trỏ ngân hàng không có): báo lỗi và không ghi gì", async () => {
      const page = await browser.openPage();
      await page.evaluate((q) => ve.teacher.saveQuestions([q]), question("q1"));
      const data = emptyBackup();
      data.questions = [{ ...question("q2"), bank_id: "khong-co" }];
      await expect(restore(page, data, "replace")).rejects.toThrow(
        "Tệp sao lưu bị hỏng hoặc không phải của VietExam.",
      );
      expect(await page.evaluate(async () => (await ve.teacher.loadAllQuestions()).map((q) => q.id))).toEqual(["q1"]);
    });
  });

  describe("Dữ liệu học sinh và máy quét (mức kho lưu)", () => {
    const record = {
      session_id: "s1",
      attempt_id: "a1",
      student_code: "HS1",
      variant_code: "101",
      current_seq: 2,
      last_acked_seq: 1,
      submitted: true,
      events: [],
      pending_seq: 2,
      pending_ciphertext: "AAAA",
      session_closed: false,
      last_error: "mất mạng",
      updated_at: "2026-01-01T00:00:00.000Z",
    };

    it("Bản chờ gửi còn nguyên sau khi tải lại trang", async () => {
      const page = await browser.openPage();
      await page.evaluate((r) => ve.student.saveAttempt(r), record);
      await page.reload({ waitUntil: "load" });
      await page.waitForFunction(() => "ve" in globalThis);
      expect(await page.evaluate(() => ve.student.loadAttempt("s1"))).toEqual(record);
    });

    it("Bài đã gửi quá 7 ngày bị xoá khỏi kho", async () => {
      const page = await browser.openPage();
      const left = await page.evaluate(async (r) => {
        await ve.student.saveAttempt({ ...r, pending_seq: null, pending_ciphertext: null });
        await ve.student.clearExpiredStudentSessions(Date.parse(r.updated_at) + 8 * 86_400_000);
        return (await ve.student.loadAttempt("s1")) ?? null;
      }, record);
      expect(left).toBeNull();
    });

    it("Hàng đợi máy quét: mới nhất trước, xoá theo attempt_id", async () => {
      const page = await browser.openPage();
      const ids = await page.evaluate(async () => {
        const item = (attempt_id: string, capturedAt: string) => ({
          attempt_id, session_id: "s1", seq: 1, ciphertext: "AAAA", fileName: "a.jpg",
          capturedAt, byteLength: 3, status: "pending" as const, attempts: 0,
        });
        await ve.scanner.saveQueueItem(item("cu", "2026-01-01T00:00:00.000Z"));
        await ve.scanner.saveQueueItem(item("moi", "2026-01-02T00:00:00.000Z"));
        const before = (await ve.scanner.loadQueueForSession("s1")).map((i) => i.attempt_id);
        await ve.scanner.deleteQueueItem("moi");
        return [before, (await ve.scanner.loadQueueForSession("s1")).map((i) => i.attempt_id)];
      });
      expect(ids).toEqual([["moi", "cu"], ["cu"]]);
    });
  });
});

describe("stored-data (cần giao diện thật, chưa tự động hoá ở đây)", () => {
  it.skip("Tải lại trang khi đang làm: câu đã chọn còn trên màn hình [cần GUI: trang làm bài + relay]", () => {});
  it.skip("Gửi thất bại khi mất mạng rồi gửi lại [cần GUI: trang làm bài + relay]", () => {});
  it.skip("Khoá trong sessionStorage, gỡ #k= khỏi URL, máy quét xoá ciphertext sau khi gửi [cần GUI]", () => {});
});
