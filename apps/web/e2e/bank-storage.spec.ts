// Kho theo môn: nâng DB v3 → v4, API theo kho, sao lưu/khôi phục. Chạy mã thật trên IndexedDB thật.
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

/** bank-storage.entry.ts đóng gói thành một script. */
let bundle = "";

test.beforeAll(async () => {
  const entry = fileURLToPath(new URL("./bank-storage.entry.ts", import.meta.url));
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: { write: false, minify: false, lib: { entry, formats: ["iife"], name: "ve" } },
  });
  const outputs = Array.isArray(result) ? result : [result];
  bundle = outputs.flatMap((o) => ("output" in o ? o.output : [])).find((chunk) => chunk.type === "chunk")!.code;
});

/** Trang trống cùng nguồn gốc: có IndexedDB nhưng ứng dụng chưa chạy. */
async function blank(page: Page) {
  await page.route("**/blank.html", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await page.goto("/blank.html");
}
async function load(page: Page) {
  await page.addScriptTag({ content: bundle });
}
async function fresh(page: Page) {
  await blank(page);
  await load(page);
}

/** Đúng lược đồ DB v3 của bản đã phát hành, có đủ câu, ảnh, cảnh báo, cấu hình, ca thi, bài làm. */
async function seedV3(page: Page) {
  await page.evaluate(async () => {
    const question = (id: string, stem: string) => ({
      id, type: "single", stem: [{ kind: "text", text: stem, media: id === "q1" ? ["word/media/1-a.png"] : undefined }],
      options: ["A", "B", "C", "D"].map((o) => ({ id: o, content: [{ kind: "text", text: `${stem} ${o}` }] })),
      correct: ["A"], keep_option_order: false, topic: "Tin học", tags: [], source: { file: "cu.csv", locator: "row 1" },
      simhash: "0123456789abcdef", low_confidence_hash: false, has_media: id === "q1", has_ole_equation: false,
    });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("vietexam-teacher-db", 3);
      open.onupgradeneeded = () => {
        const d = open.result;
        d.createObjectStore("questions", { keyPath: "id" }).createIndex("by-topic", "topic");
        d.createObjectStore("warnings", { keyPath: "id" });
        d.createObjectStore("meta", { keyPath: "key" });
        d.createObjectStore("media");
        d.createObjectStore("sessions", { keyPath: "session_id" });
        d.createObjectStore("attempts", { keyPath: ["session_id", "attempt_id"] }).createIndex("by-session", "session_id");
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction([...db.objectStoreNames], "readwrite");
    tx.objectStore("questions").put(question("q1", "Câu cũ một"));
    tx.objectStore("questions").put(question("q2", "Câu cũ hai"));
    tx.objectStore("warnings").put({ id: "cu.csv:row 3:BAD_ROW:0", code: "BAD_ROW", severity: "warning", locator: "row 3", message: "Dòng hỏng" });
    tx.objectStore("meta").put({ key: "mixConfig", value: { variant_count: 2, seed: "s", question_ids: ["q1", "q2"], locked_tail: [], shuffle_options: true, balance_topics: false } });
    tx.objectStore("meta").put({ key: "lastImport", value: { fileName: "cu.csv", importedAt: "2026-01-01T00:00:00.000Z", questionCount: 2, warningCount: 1, rejected: false } });
    tx.objectStore("meta").put({ key: "duplicateDecisions", value: { "q1|q2": "keep_both" } });
    tx.objectStore("media").put(new Uint8Array([1, 2, 3]), "word/media/1-a.png");
    tx.objectStore("sessions").put({
      session_id: "s1", teacher_token: "SECRET-TOKEN", key_string: "SECRET-KEY", relay_base: "https://relay.example",
      join_link: "https://app.example/#s=s1&k=SECRET-KEY", title: "Ca cũ", variant_code: "101", ends_at: "2026-01-02T00:00:00.000Z",
      expires_at: "2099-01-01T00:00:00.000Z", created_at: "2026-01-01T00:00:00.000Z", status: "open", revealed: false,
      question_count: 2, reveal_payload: { answers: {} }, cursor: "c1",
    });
    tx.objectStore("attempts").put({ session_id: "s1", attempt_id: "a1", student_code: "HS01", seq: 1, submitted: true, answered_count: 2, total_count: 2, events: [] });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
}

/** Mọi bản ghi của mọi store, để so hai máy từng bản ghi một. */
async function dump(page: Page, stores: string[]) {
  return page.evaluate(async (names) => {
    const db = await window.ve.openDB("vietexam-teacher-db");
    const out: Record<string, unknown[]> = {};
    for (const name of names) {
      out[name] = (await db.getAll(name)).map((row) => (row instanceof Uint8Array ? [...row] : row));
    }
    db.close();
    return out;
  }, stores);
}
const BACKED_UP = ["banks", "bank_questions", "exams", "media", "warnings"];

test.describe("DB v3 → v4", () => {
  test("mọi dữ liệu cũ vào Kho chung, store cũ còn nguyên", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    const got = await page.evaluate(async () => ({
      banks: await window.ve.listBanks(),
      questions: await window.ve.loadAllQuestions(),
      warnings: await window.ve.loadWarnings(),
      config: await window.ve.loadMixConfig(),
      lastImport: await window.ve.loadLastImportMeta(),
      decisions: await window.ve.loadDuplicateDecisions(),
      media: Object.keys(await window.ve.loadAllMedia()),
      sessions: await window.ve.loadLiveSessions(),
      attempts: await window.ve.loadAllAttempts(),
      exams: await window.ve.loadExams(),
    }));
    expect(got.banks).toMatchObject([{ id: "default", name: "Kho chung", archived: false }]);
    expect(got.questions.map((q) => [q.id, q.bank_id])).toEqual([["q1", "default"], ["q2", "default"]]);
    expect(got.warnings).toHaveLength(1);
    expect(got.config?.question_ids).toEqual(["q1", "q2"]);
    expect(got.lastImport?.fileName).toBe("cu.csv");
    expect(got.decisions).toEqual({ "q1|q2": "keep_both" });
    expect(got.media).toEqual(["word/media/1-a.png"]);
    expect(got.attempts).toHaveLength(1);
    expect(got.exams).toMatchObject([{ bank_id: "default", title: "Đề cũ", variants: [] }]);
    expect(got.sessions).toMatchObject([{ session_id: "s1", teacher_token: "SECRET-TOKEN", bank_id: "default", exam_id: got.exams[0]!.id }]);
    const legacy = await dump(page, ["questions"]);
    expect(legacy.questions).toHaveLength(2);
  });

  test("chạy chuyển đổi lần nữa không nhân đôi và không đè sửa đổi mới", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    await page.evaluate(async () => {
      const [first] = await window.ve.loadAllQuestions();
      await window.ve.saveQuestion({ ...first!, topic: "đã sửa" });
      await window.ve.deleteQuestion("q2");
    });
    const before = await dump(page, BACKED_UP);
    await page.reload();
    await load(page);
    await page.evaluate(async () => {
      const current = await window.ve.openDB("vietexam-teacher-db");
      const version = current.version;
      current.close();
      let done: Promise<void> = Promise.resolve();
      const db = await window.ve.openDB<import("../src/teacher/storage").TeacherDbSchema>("vietexam-teacher-db", version + 1, {
        upgrade(_db, _old, _new, tx) {
          done = window.ve.migrateToBanks(tx);
        },
      });
      await done;
      db.close();
    });
    expect(await dump(page, BACKED_UP)).toEqual(before);
  });

  test("lỗi giữa chừng thì DB ở nguyên v3; lần mở sau chuyển được", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    const failed = await page.evaluate(async () => {
      // Bước cuối của chuyển đổi (tạo "Đề cũ") cần randomUUID.
      crypto.randomUUID = () => {
        throw new Error("hỏng giữa chừng");
      };
      const opened = await window.ve.listBanks().then(() => true, () => false);
      const databases = await indexedDB.databases();
      return { opened, version: databases.find((d) => d.name === "vietexam-teacher-db")?.version };
    });
    expect(failed).toEqual({ opened: false, version: 3 });
    await page.reload();
    await load(page);
    expect(await page.evaluate(async () => (await window.ve.loadAllQuestions()).length)).toBe(2);
  });

  test("ứng dụng đang phát hành vẫn hiện câu cũ sau khi nâng", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Kho câu hỏi", exact: true }).click();
    await expect(page.getByText("Câu cũ một", { exact: true }).first()).toBeVisible();
  });
});

test.describe("kho theo môn", () => {
  test("mỗi kho chỉ thấy dữ liệu của mình; ảnh chỉ bị dọn khi không kho nào dùng", async ({ page }) => {
    await fresh(page);
    const got = await page.evaluate(async () => {
      const ve = window.ve;
      const toan = await ve.createBank({ subject: " Toán ", grade: "10", school_year: "2026–2027" });
      const van = await ve.createBank({ subject: "Văn", grade: "10", school_year: "2026–2027" });
      const question = (id: string, image: string) => ({
        id, type: "single" as const, stem: [{ kind: "text" as const, text: "Giống nhau", media: [image] }], options: [], correct: ["A"],
        keep_option_order: false, topic: "", tags: [], source: { file: "a", locator: "1" }, simhash: "0".repeat(16),
        low_confidence_hash: false, has_media: true, has_ole_equation: false,
      });
      await ve.replaceQuestions([question("x", "word/media/t.png")], toan.id);
      await ve.saveQuestions([question("x", "word/media/v.png")], van.id);
      await ve.mergeMedia({ "word/media/t.png": new Uint8Array([1]), "word/media/v.png": new Uint8Array([2]) });
      await ve.saveDuplicateDecisions({ k: "drop_a" }, toan.id);
      await ve.replaceWarnings([{ code: "BAD_ROW", severity: "warning", locator: "1", message: "m" }], "f", toan.id);
      await ve.replaceWarnings([], "f", van.id);
      await ve.saveExam({ id: "e1", bank_id: toan.id, title: "Giữa kì", mix_config: { variant_count: 1, seed: "s", question_ids: ["x"], locked_tail: [], shuffle_options: true, balance_topics: false }, variants: [], created_at: "2026-12-23T00:00:00.000Z" });
      // Thay cả kho Toán: ảnh của Văn phải còn.
      await ve.replaceQuestions([question("y", "word/media/n.png")], toan.id);
      await ve.replaceMedia({ "word/media/n.png": new Uint8Array([3]) });
      return {
        name: toan.name,
        toan: (await ve.loadAllQuestions(toan.id)).map((q) => q.id),
        van: (await ve.loadAllQuestions(van.id)).map((q) => q.id),
        chung: await ve.loadAllQuestions(),
        media: Object.keys(await ve.loadAllMedia()).sort(),
        decisions: [await ve.loadDuplicateDecisions(toan.id), await ve.loadDuplicateDecisions(van.id)],
        warnings: [(await ve.loadWarnings(toan.id)).length, (await ve.loadWarnings(van.id)).length],
        exams: [(await ve.loadExams(toan.id)).length, (await ve.loadExams(van.id)).length],
        unknown: await ve.saveQuestions([question("z", "word/media/n.png")], "không-có").then(() => "saved", () => "rejected"),
      };
    });
    expect(got).toEqual({
      name: "Toán 10 · 2026–2027",
      toan: ["y"],
      van: ["x"],
      chung: [],
      media: ["word/media/n.png", "word/media/v.png"],
      decisions: [{ k: "drop_a" }, {}],
      warnings: [1, 0],
      exams: [1, 0],
      unknown: "rejected",
    });
  });
});

test.describe("sao lưu và khôi phục", () => {
  async function backupBytes(page: Page, includeResults: boolean) {
    return page.evaluate(async (include) => {
      const blob = await window.ve.createBackup({ includeResults: include });
      return [...new Uint8Array(await blob.arrayBuffer())];
    }, includeResults);
  }
  const text = (page: Page, bytes: number[]) =>
    page.evaluate(async (b) => new Response(new Blob([new Uint8Array(b)]).stream().pipeThrough(new DecompressionStream("gzip"))).text(), bytes);
  const restore = (page: Page, bytes: number[], mode: "merge" | "replace") =>
    page.evaluate(
      async ([b, m]) => {
        const { backup, summary } = await window.ve.readBackup(new Blob([new Uint8Array(b)]));
        await window.ve.restoreBackup(backup, m);
        return summary;
      },
      [bytes, mode] as const,
    );

  test("khôi phục ở trình duyệt sạch ra đúng từng bản ghi; không lộ khóa ca thi", async ({ page, browser, baseURL }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    await page.evaluate(async () => {
      await window.ve.createBank({ subject: "Toán", grade: "10", school_year: "2026–2027" });
    });

    const plain = await backupBytes(page, false);
    const plainText = await text(page, plain);
    for (const secret of ["SECRET", "teacher_token", "key_string", "join_link", "HS01"]) expect(plainText).not.toContain(secret);
    const withResults = await backupBytes(page, true);
    const resultsText = await text(page, withResults);
    expect(resultsText).toContain("HS01");
    for (const secret of ["SECRET", "teacher_token", "key_string", "join_link"]) expect(resultsText).not.toContain(secret);

    const other = await browser.newContext({ baseURL });
    const target = await other.newPage();
    await fresh(target);
    const summary = await restore(target, withResults, "replace");
    expect(summary).toMatchObject({ banks: 2, questions: 2, exams: 1, sessions: 1, attempts: 1 });
    expect(await dump(target, BACKED_UP)).toEqual(await dump(page, BACKED_UP));
    expect(await dump(target, ["attempts"])).toEqual(await dump(page, ["attempts"]));
    const restored = await target.evaluate(async () => ({
      config: await window.ve.loadMixConfig(),
      decisions: await window.ve.loadDuplicateDecisions(),
      session: (await window.ve.loadLiveSessions())[0]!,
    }));
    expect(restored.config?.question_ids).toEqual(["q1", "q2"]);
    expect(restored.decisions).toEqual({ "q1|q2": "keep_both" });
    expect(restored.session).toMatchObject({ teacher_token: "", key_string: "", join_link: "", status: "closed", restored: true });
    expect(Date.parse(restored.session.expires_at)).toBeLessThanOrEqual(Date.now());

    // Ứng dụng mở được trên dữ liệu vừa khôi phục, không lỗi vì ca thi thiếu khóa.
    await target.goto("/");
    await target.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi online/ }).click();
    await expect(target.getByRole("button", { name: "Xóa dữ liệu lớp" })).toBeVisible();
    await expect(target.getByText(/Không khôi phục được phiên/)).toHaveCount(0);
    await other.close();
  });

  test("gộp giữ bản đang có; thay toàn bộ bỏ kho không có trong tệp; ca thi trên máy giữ khóa", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    const bytes = await backupBytes(page, true);
    await page.evaluate(async () => {
      const [first] = await window.ve.loadAllQuestions();
      await window.ve.saveQuestion({ ...first!, topic: "sửa sau khi sao lưu" });
      await window.ve.deleteQuestion("q2");
      await window.ve.createBank({ subject: "Lý", grade: "11", school_year: "2026–2027" });
    });
    const state = () =>
      page.evaluate(async () => ({
        banks: (await window.ve.listBanks()).length,
        topics: (await window.ve.loadAllQuestions()).map((q) => q.topic),
        token: (await window.ve.loadLiveSessions())[0]!.teacher_token,
      }));
    await restore(page, bytes, "merge");
    expect(await state()).toEqual({ banks: 2, topics: ["sửa sau khi sao lưu", "Tin học"], token: "SECRET-TOKEN" });
    await restore(page, bytes, "replace");
    expect(await state()).toEqual({ banks: 1, topics: ["Tin học", "Tin học"], token: "SECRET-TOKEN" });
  });

  test("tệp hỏng, giả hoặc quá lớn bị từ chối và dữ liệu không đổi", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    await page.evaluate(() => window.ve.listBanks());
    const before = await dump(page, BACKED_UP);
    const good = JSON.parse(await text(page, await backupBytes(page, false))) as Record<string, unknown>;
    const questions = good.questions as Record<string, unknown>[];
    const hostile = [
      { ...good, format: "khac" },
      { ...good, version: 99 },
      { ...good, questions: [{ ...questions[0], bank_id: "kho-ma" }] },
      { ...good, questions: [{ ...questions[0], options: "không phải mảng" }] },
      { ...good, media: { "../../etc/passwd": "AA==" } },
      { ...good, media: { "word/media/a.png": "không phải base64!" } },
    ].map((value) => JSON.stringify(value));
    const messages = await page.evaluate(async (payloads) => {
      const gzip = (part: BlobPart) => new Response(new Blob([part]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
      const files = [new Blob(["không phải gzip"]), await gzip("không phải JSON"), await gzip(new Uint8Array(window.ve.MAX_BACKUP_BYTES + 1))];
      for (const payload of payloads) files.push(await gzip(payload));
      const out: string[] = [];
      for (const file of files) {
        out.push(await window.ve.readBackup(file).then(() => "accepted", (e: Error) => e.name));
      }
      return out;
    }, hostile);
    expect(messages).toEqual(Array(9).fill("BackupError"));
    expect(await dump(page, BACKED_UP)).toEqual(before);
  });

  test("xóa một kho xóa luôn omrScans của kho đó, không đụng kho khác", async ({ page }) => {
    await fresh(page);
    const got = await page.evaluate(async () => {
      const ve = window.ve;
      const toan = await ve.createBank({ subject: "Toán", grade: "10", school_year: "2026–2027" });
      await ve.saveOmrScans([{ id: "s-toan", fileName: "t.png" }], toan.id);
      await ve.saveOmrScans([{ id: "s-chung", fileName: "c.png" }], "default");
      await ve.deleteBank(toan.id);
      const db = await ve.openDB("vietexam-teacher-db");
      const metaKeys = (await db.getAllKeys("meta")).map(String);
      db.close();
      return {
        toanScans: await ve.loadOmrScans(toan.id),
        chungScans: await ve.loadOmrScans("default"),
        metaKeys,
      };
    });
    expect(got.toanScans).toEqual([]);
    expect(got.chungScans).toEqual([{ id: "s-chung", fileName: "c.png" }]);
    expect(got.metaKeys.some((k) => k.includes("/omrScans") && k !== "default/omrScans")).toBe(false);
  });

  test("xóa toàn bộ kho để lại một Kho chung trống", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    await page.evaluate(async () => {
      await window.ve.createBank({ subject: "Toán", grade: "10", school_year: "2026–2027" });
      await window.ve.clearAllData();
    });
    const after = await dump(page, [...BACKED_UP, "questions", "meta"]);
    expect(after.banks).toMatchObject([{ id: "default", name: "Kho chung" }]);
    for (const name of ["bank_questions", "exams", "media", "warnings", "questions", "meta"]) expect(after[name]).toEqual([]);
  });

  test("sao lưu và khôi phục giữ question_order; bản sao lưu cũ thiếu question_order vẫn khôi phục được", async ({
    page,
    browser,
    baseURL,
  }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    // Ghi thêm question_order vào phiên s1.
    await page.evaluate(async () => {
      const [session] = await window.ve.loadLiveSessions();
      const db = await window.ve.openDB("vietexam-teacher-db");
      await db.put("sessions", { ...session!, question_order: ["q2", "q1"] });
      db.close();
    });

    const withOrder = await backupBytes(page, true);
    const parsed = JSON.parse(await text(page, withOrder)) as { sessions: Record<string, unknown>[] };
    expect(parsed.sessions[0]?.question_order).toEqual(["q2", "q1"]);

    // Khôi phục bản mới -> giữ nguyên question_order.
    const ctx1 = await browser.newContext({ baseURL });
    const page1 = await ctx1.newPage();
    await fresh(page1);
    await restore(page1, withOrder, "replace");
    const restoredNew = await page1.evaluate(async () => (await window.ve.loadLiveSessions())[0]!);
    expect(restoredNew.question_order).toEqual(["q2", "q1"]);
    await ctx1.close();

    // Tạo bản sao lưu cũ không có trường question_order -> khôi phục không lỗi.
    const legacyPayload = {
      ...parsed,
      sessions: parsed.sessions.map((s) => {
        const copy = { ...s };
        delete copy.question_order;
        return copy;
      }),
    };
    const legacyBytes = await page.evaluate(async (payload) => {
      const blob = await new Response(
        new Blob([payload]).stream().pipeThrough(new CompressionStream("gzip")),
      ).blob();
      return [...new Uint8Array(await blob.arrayBuffer())];
    }, JSON.stringify(legacyPayload));

    const ctx2 = await browser.newContext({ baseURL });
    const page2 = await ctx2.newPage();
    await fresh(page2);
    await restore(page2, legacyBytes, "replace");
    const restoredOld = await page2.evaluate(async () => (await window.ve.loadLiveSessions())[0]!);
    expect(restoredOld.question_order).toBeUndefined();
    expect(restoredOld.restored).toBe(true);
    await ctx2.close();
  });

  test("khôi phục thay thế giữ nguyên omrScans, omrRoster, omrExamId và chỉ thay thế BANK_META", async ({ page }) => {
    await blank(page);
    await seedV3(page);
    await load(page);
    const bytes = await backupBytes(page, false);

    // Tạo dữ liệu mới + OMR (không nằm trong bản sao lưu) rồi khôi phục "replace".
    const got = await page.evaluate(async (b) => {
      const ve = window.ve;
      const [first] = await ve.loadAllQuestions();
      await ve.saveQuestion({ ...first!, topic: "chỉnh sửa tạm" });
      await ve.saveMixConfig({
        variant_count: 9,
        seed: "temp-seed",
        question_ids: ["q1"],
        locked_tail: [],
        shuffle_options: false,
        balance_topics: false,
      });
      await ve.saveOmrScans([{ id: "scan-1", fileName: "phieu-1.jpg" }], "default");
      await ve.saveOmrRoster("HS01,Nguyen Van A", "default");
      await ve.saveOmrExamId("exam-omr-1", "default");
      const extraBank = await ve.createBank({ subject: "Hóa", grade: "12", school_year: "2026–2027" });
      await ve.saveMixConfig(
        {
          variant_count: 5,
          seed: "hoa-seed",
          question_ids: [],
          locked_tail: [],
          shuffle_options: true,
          balance_topics: false,
        },
        extraBank.id,
      );
      await ve.saveOmrScans([{ id: "scan-hoa", fileName: "phieu-hoa.jpg" }], extraBank.id);

      const { backup } = await ve.readBackup(new Blob([new Uint8Array(b)]));
      await ve.restoreBackup(backup, "replace");

      return {
        banks: (await ve.listBanks()).map((bank) => bank.id),
        topics: (await ve.loadAllQuestions()).map((q) => q.topic),
        mixConfig: await ve.loadMixConfig("default"),
        extraMixConfig: await ve.loadMixConfig(extraBank.id),
        omrScans: await ve.loadOmrScans("default"),
        omrRoster: await ve.loadOmrRoster("default"),
        omrExamId: await ve.loadOmrExamId("default"),
        extraOmrScans: await ve.loadOmrScans(extraBank.id),
      };
    }, bytes);

    // Dữ liệu ngân hàng đề và BANK_META được thay đúng theo bản sao lưu.
    expect(got.banks).toEqual(["default"]);
    expect(got.topics).toEqual(["Tin học", "Tin học"]);
    expect(got.mixConfig?.seed).not.toBe("temp-seed");
    expect(got.mixConfig?.question_ids).toEqual(["q1", "q2"]);
    expect(got.extraMixConfig).toBeNull();

    // Dữ liệu OMR (không có trong bản sao lưu) phải còn nguyên.
    expect(got.omrScans).toEqual([{ id: "scan-1", fileName: "phieu-1.jpg" }]);
    expect(got.omrRoster).toBe("HS01,Nguyen Van A");
    expect(got.omrExamId).toBe("exam-omr-1");
    expect(got.extraOmrScans).toEqual([{ id: "scan-hoa", fileName: "phieu-hoa.jpg" }]);
  });
});
