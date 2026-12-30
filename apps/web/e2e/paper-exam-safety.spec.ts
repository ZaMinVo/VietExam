// Đề phiếu giấy: không ghi vào kho thứ sẽ làm hỏng tệp sao lưu, không mất đề khi khôi phục tệp version 1,
// và "Xoá dữ liệu lớp" đếm cả bài phiếu giấy.
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";

interface Ve {
  savePaperExam(bankId: string, exam: unknown): Promise<void>;
  listPaperExams(bankId: string): Promise<{ id: string }[]>;
  createBank(details: { subject: string; grade: string; school_year: string }): Promise<{ id: string }>;
  listBanks(): Promise<{ id: string }[]>;
  countAllOmrClassData(): Promise<{ scanCount: number }>;
  createBackup(): Promise<Blob>;
  readBackup(file: Blob): Promise<{ backup: unknown }>;
  restoreBackup(backup: unknown, mode: "merge" | "replace"): Promise<void>;
}
declare const ve: Ve;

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
test.beforeEach(async ({ page }) => {
  await page.route("**/blank.html", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await page.goto("/blank.html");
  await page.addScriptTag({ content: bundle });
});

const answers = Array(10).fill("1");
const exam = (changes: Record<string, unknown> = {}) => ({
  id: "p1",
  title: "Đề 1",
  templateId: 57,
  createdAt: "2026-12-29T01:00:00.000Z",
  keys: [{ variantCode: "107", key: { part1: [], part2: [], part3: answers } }],
  results: [] as unknown[],
  ...changes,
});

test("savePaperExam từ chối đề sai dạng", async ({ page }) => {
  const bad = [
    exam({ templateId: 50 }),
    exam({ keys: [{ variantCode: "107", key: { part1: [], part2: [], part3: ["1"] } }] }),
    exam({ results: [{ studentCode: "1", variantCode: "107", part1: [], part2: [], part3: answers, essayPoints100: null, scannedAt: "x" }] }),
  ];
  for (const value of bad) {
    await expect(page.evaluate((v) => ve.savePaperExam("default", v), value)).rejects.toThrow("Đề phiếu giấy không hợp lệ");
  }
  expect(await page.evaluate(() => ve.listPaperExams("default"))).toEqual([]);
});

test("Khôi phục thay thế tệp version 1 giữ nguyên đề phiếu giấy và kho của nó", async ({ page }) => {
  const found = await page.evaluate(async (value) => {
    const file = await ve.createBackup(); // chưa có đề phiếu giấy: version 1
    const bank = await ve.createBank({ subject: "Toán", grade: "12", school_year: "2026–2027" });
    await ve.savePaperExam(bank.id, value);
    await ve.savePaperExam("default", value);
    await ve.restoreBackup((await ve.readBackup(file)).backup, "replace");
    return {
      kept: (await ve.listPaperExams(bank.id)).length + (await ve.listPaperExams("default")).length,
      bank: (await ve.listBanks()).some((b) => b.id === bank.id),
    };
  }, exam());
  expect(found).toEqual({ kept: 2, bank: true });
});

test("Đếm dữ liệu lớp gồm bài phiếu giấy", async ({ page }) => {
  const result = { studentCode: "001209", variantCode: "107", part1: [], part2: [], part3: answers, essayPoints100: null, scannedAt: "2026-12-29T02:00:00.000Z" };
  await page.evaluate((v) => ve.savePaperExam("default", v), exam({ results: [result] }));
  expect((await page.evaluate(() => ve.countAllOmrClassData())).scanCount).toBe(1);
});
