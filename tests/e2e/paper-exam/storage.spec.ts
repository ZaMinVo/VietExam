// paper-exam-grading: lưu, xoá, sao lưu, khôi phục đề phiếu giấy.
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

type Restore = "merge" | "replace";
/** Phần của window.ve mà test dùng; chữ ký theo đặc tả. */
interface Ve {
  savePaperExam(bankId: string, exam: unknown): Promise<void>;
  listPaperExams(bankId: string): Promise<{ id: string; title: string; results: unknown[]; keys: unknown[] }[]>;
  deletePaperExam(bankId: string, id: string): Promise<void>;
  createBank(details: { subject: string; grade: string; school_year: string }): Promise<{ id: string }>;
  deleteBank(id: string): Promise<void>;
  clearAllOmrClassData(): Promise<void>;
  createBackup(options?: { includeResults?: boolean }): Promise<Blob>;
  readBackup(file: Blob): Promise<{ backup: unknown; summary: { paperExams: number } }>;
  restoreBackup(backup: unknown, mode: Restore): Promise<void>;
}
declare const ve: Ve;

let bundle = "";
test.beforeAll(async () => {
  const entry = new URL("./entry.ts", import.meta.url).pathname;
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: { write: false, minify: false, lib: { entry: decodeURIComponent(entry), formats: ["iife"], name: "ve" } },
  });
  const outputs = Array.isArray(result) ? result : [result];
  bundle = outputs.flatMap((o) => ("output" in o ? o.output : [])).find((c) => c.type === "chunk")!.code;
});

test.beforeEach(async ({ page }) => {
  // Trang trống được chặn tại chỗ, không cần máy chủ.
  await page.route("**/blank.html", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await page.goto("http://localhost:4188/blank.html");
  await page.addScriptTag({ content: bundle });
});

const result = {
  studentCode: "001209",
  variantCode: "107",
  part1: [],
  part2: [],
  part3: Array(10).fill("1"),
  essayPoints100: null,
  scannedAt: "2026-12-29T02:00:00.000Z",
};
const paper = (id: string, changes: Record<string, unknown> = {}) => ({
  id,
  title: `Đề ${id}`,
  templateId: 57,
  createdAt: "2026-12-29T01:00:00.000Z",
  keys: [{ variantCode: "107", key: { part1: [], part2: [], part3: Array(10).fill("1") } }],
  results: [result],
  ...changes,
});

const save = (page: Page, bankId: string, exam: unknown) =>
  page.evaluate(([b, e]) => ve.savePaperExam(b as string, e), [bankId, exam] as const);
const list = (page: Page, bankId = "default") => page.evaluate((b) => ve.listPaperExams(b), bankId);

/** Sao lưu rồi trả nội dung JSON trong tệp. */
const backupJson = (page: Page, includeResults: boolean) =>
  page.evaluate(async (include) => {
    const blob = await ve.createBackup({ includeResults: include });
    const text = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text();
    return JSON.parse(text) as { version: number; meta: { bank_id: string; name: string; value: ReturnType<typeof paper>[] }[] };
  }, includeResults);

/** Đóng gói JSON thành tệp rồi đọc; khôi phục nếu có chế độ. */
const readJson = (page: Page, data: unknown, mode?: Restore) =>
  page.evaluate(
    async ([json, how]) => {
      const blob = await new Response(new Blob([json as string]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
      try {
        const read = await ve.readBackup(blob);
        if (how) await ve.restoreBackup(read.backup, how as Restore);
        return "ok";
      } catch (error) {
        return (error as Error).name;
      }
    },
    [JSON.stringify(data), mode ?? null] as const,
  );

test("Lưu rồi đọc lại", async ({ page }) => {
  await save(page, "default", paper("p1"));
  expect(await list(page)).toEqual([paper("p1")]);
});

test("Thay theo id", async ({ page }) => {
  await save(page, "default", paper("p1"));
  await save(page, "default", paper("p1", { title: "Bản sau" }));
  expect((await list(page)).map((e) => e.title)).toEqual(["Bản sau"]);
});

test("Kho không tồn tại thì từ chối", async ({ page }) => {
  expect(await page.evaluate(() => typeof ve.savePaperExam)).toBe("function");
  await expect(save(page, "khong-co", paper("p1"))).rejects.toThrow();
});

test("Xoá đề", async ({ page }) => {
  await save(page, "default", paper("p1"));
  await save(page, "default", paper("p2"));
  await page.evaluate(() => ve.deletePaperExam("default", "p1"));
  expect((await list(page)).map((e) => e.id)).toEqual(["p2"]);
});

test("Không đổi phiên bản kho dữ liệu; lưu ở meta <bankId>/paperExams", async ({ page }) => {
  await save(page, "default", paper("p1"));
  const found = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("vietexam-teacher-db");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve) => {
      const request = db.transaction("meta").objectStore("meta").getAllKeys();
      request.onsuccess = () => resolve(request.result);
    });
    return { version: db.version, keys };
  });
  expect(found.version).toBe(4);
  expect(found.keys).toContain("default/paperExams");
});

test("Xoá dữ liệu lớp", async ({ page }) => {
  await save(page, "default", paper("p1"));
  await page.evaluate(() => ve.clearAllOmrClassData());
  expect(await list(page)).toEqual([paper("p1", { results: [] })]);
});

test("Xoá kho", async ({ page }) => {
  const bankId = await page.evaluate(async () => (await ve.createBank({ subject: "Toán", grade: "12", school_year: "2026–2027" })).id);
  await save(page, bankId, paper("p1"));
  expect(await list(page, bankId)).toHaveLength(1);
  await page.evaluate((id) => ve.deleteBank(id), bankId);
  expect(await list(page, bankId)).toEqual([]);
});

test("Có đề phiếu giấy thì là version 2; dạng mục meta trong tệp", async ({ page }) => {
  await save(page, "default", paper("p1"));
  const data = await backupJson(page, true);
  expect(data.version).toBe(2);
  expect(data.meta).toContainEqual({ bank_id: "default", name: "paperExams", value: [paper("p1")] });
});

test("Không có đề phiếu giấy thì ghi version 1", async ({ page }) => {
  expect((await backupJson(page, true)).version).toBe(1);
});

test("Không kèm kết quả", async ({ page }) => {
  await save(page, "default", paper("p1"));
  const data = await backupJson(page, false);
  expect(data.version).toBe(2);
  expect(data.meta.find((m) => m.name === "paperExams")?.value).toEqual([paper("p1", { results: [] })]);
});

test("Tóm tắt", async ({ page }) => {
  await save(page, "default", paper("p1"));
  await save(page, "default", paper("p2"));
  const count = await page.evaluate(async () => (await ve.readBackup(await ve.createBackup())).summary.paperExams);
  expect(count).toBe(2);
});

for (const mode of ["merge", "replace"] as const) {
  test(`Khôi phục đủ đề, đáp án, kết quả lên máy trống (${mode})`, async ({ page }) => {
    await save(page, "default", paper("p1"));
    const data = await backupJson(page, true);
    await page.evaluate(() => ve.deletePaperExam("default", "p1"));
    expect(await readJson(page, data, mode)).toBe("ok");
    expect(await list(page)).toEqual([paper("p1")]);
  });

  test(`Thay thế không làm mất kết quả (chế độ ${mode}, kể cả đề tệp không có)`, async ({ page }) => {
    await save(page, "default", paper("p1"));
    const withoutResults = await backupJson(page, false);
    await save(page, "default", paper("local"));
    expect(await readJson(page, withoutResults, mode)).toBe("ok");
    expect((await list(page)).sort((a, b) => a.id.localeCompare(b.id))).toEqual([paper("local"), paper("p1")]);
  });
}

test("Thay thế không làm mất kết quả: kho chỉ có trên máy được giữ lại", async ({ page }) => {
  const data = await backupJson(page, false);
  const bankId = await page.evaluate(async () => (await ve.createBank({ subject: "Toán", grade: "12", school_year: "2026–2027" })).id);
  await save(page, bankId, paper("p1"));
  expect(await readJson(page, data, "replace")).toBe("ok");
  expect(await list(page, bankId)).toEqual([paper("p1")]);
  // Kho còn thì lưu thêm được.
  await save(page, bankId, paper("p2"));
});

test("Đề trên máy chưa có kết quả: gộp giữ bản máy, thay thế lấy bản tệp và xoá đề tệp không có", async ({ page }) => {
  await save(page, "default", paper("p1", { results: [], title: "Trong tệp" }));
  const data = await backupJson(page, false);
  await save(page, "default", paper("p1", { results: [], title: "Trên máy" }));
  await save(page, "default", paper("extra", { results: [] }));
  expect(await readJson(page, data, "merge")).toBe("ok");
  expect((await list(page)).map((e) => e.title).sort()).toEqual(["Trên máy", "Đề extra"].sort());
  expect(await readJson(page, data, "replace")).toBe("ok");
  expect((await list(page)).map((e) => e.title)).toEqual(["Trong tệp"]);
});

test("Gộp: đề trên máy chưa có kết quả được thay khi bản trong tệp có kết quả", async ({ page }) => {
  await save(page, "default", paper("p1", { title: "Trong tệp" }));
  const data = await backupJson(page, true);
  await page.evaluate(() => ve.deletePaperExam("default", "p1"));
  await save(page, "default", paper("p1", { results: [], title: "Trên máy" }));
  expect(await readJson(page, data, "merge")).toBe("ok");
  expect(await list(page)).toEqual([paper("p1", { title: "Trong tệp" })]);
});

test("Khôi phục version 1", async ({ page }) => {
  const data = await backupJson(page, true);
  expect(data.version).toBe(1);
  expect(await readJson(page, data, "replace")).toBe("ok");
});

const badKey = (key: unknown) => [{ variantCode: "107", key }];
const good = { part1: [], part2: [], part3: Array(10).fill("1") };
for (const [name, changes] of [
  ["templateId 50", { templateId: 50 }],
  ["templateId 58", { templateId: 58 }],
  ["đáp án thiếu câu", { keys: badKey({ ...good, part3: ["1"] }) }],
  ["đáp án ngắn không phải số", { keys: badKey({ ...good, part3: Array(10).fill("a") }) }],
  ["mã đề 2 chữ số", { keys: [{ variantCode: "10", key: good }] }],
  ["mã đề trùng", { keys: [...badKey(good), ...badKey(good)] }],
  ["SBD 5 chữ số", { results: [{ ...result, studentCode: "00120" }] }],
] as const) {
  test(`Tệp version 2 sai dạng: ${name}`, async ({ page }) => {
    await save(page, "default", paper("p1"));
    const data = await backupJson(page, true);
    expect(await readJson(page, data)).toBe("ok");
    await page.evaluate(() => ve.deletePaperExam("default", "p1"));
    data.meta.find((m) => m.name === "paperExams")!.value = [paper("p1", changes)];
    expect(await readJson(page, data, "replace")).toBe("BackupError");
    expect(await list(page)).toEqual([]);
  });
}
