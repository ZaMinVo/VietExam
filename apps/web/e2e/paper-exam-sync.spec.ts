// Đồng bộ đề phiếu giấy: sau khi khôi phục kiểu Thay thế và khi mở hai thẻ cùng lúc.
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

interface Ve {
  savePaperExam(bankId: string, exam: unknown): Promise<void>;
  listPaperExams(bankId: string): Promise<unknown[]>;
  deletePaperExam(bankId: string, id: string): Promise<void>;
  createBackup(options?: { includeResults?: boolean }): Promise<Blob>;
}
declare const ve: Ve;

interface StoredExam {
  id: string;
  title: string;
  templateId: number;
  keys: { variantCode: string; key: { part1: string[]; part2: string[][]; part3: string[] } }[];
  results: { studentCode: string; variantCode: string }[];
}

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

const blank = async (page: Page) => {
  await page.route("**/blank.html", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await page.goto("/blank.html");
  await page.addScriptTag({ content: bundle });
};

const p3 = (first = "0,5") => [first, ...Array<string>(9).fill("1")];
const makeKey = (variantCode: string, first?: string) => ({ variantCode, key: { part1: [], part2: [], part3: p3(first) } });
const makeResult = (studentCode: string, variantCode = "107") => ({
  studentCode,
  variantCode,
  part1: [],
  part2: [],
  part3: p3(),
  essayPoints100: null,
  scannedAt: "2026-12-29T02:00:00.000Z",
});
const makeExam = (changes: Record<string, unknown> = {}) => ({
  id: "p1",
  title: "Trên máy",
  templateId: 57,
  createdAt: "2026-12-29T01:00:00.000Z",
  keys: [makeKey("107")],
  results: [] as unknown[],
  ...changes,
});

const setupBackup = async (page: Page, local: unknown[], file: unknown[]) => {
  await blank(page);
  return page.evaluate(
    async ([l, f]) => {
      for (const e of f as { id: string }[]) await ve.savePaperExam("default", e);
      const b = await ve.createBackup({ includeResults: true });
      for (const e of f as { id: string }[]) await ve.deletePaperExam("default", e.id);
      for (const e of l as { id: string }[]) await ve.savePaperExam("default", e);
      return [...new Uint8Array(await b.arrayBuffer())];
    },
    [local, file] as const,
  );
};

const openPaper = async (page: Page) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByText("Phiếu THPT & định kỳ (thử nghiệm)").click();
  await expect(page.getByTestId("key-p3-1")).toBeVisible();
};

const restoreUi = async (page: Page, bytes: number[], replace: boolean) => {
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const d = page.getByRole("dialog", { name: "Sao lưu & Khôi phục dữ liệu" });
  await d.locator("#backup-file-upload").setInputFiles({
    name: "a.vietexam",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(new Uint8Array(bytes)),
  });
  if (replace) {
    await d.getByText("Thay thế toàn bộ kho, câu hỏi, ảnh và đề").click();
    await d.getByRole("button", { name: "Khôi phục (Thay thế)" }).click();
    await page.getByRole("button", { name: "Thay thế ngay" }).click();
  } else {
    await d.getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  }
  await expect(d.getByText(/Đã (gộp|thay thế)/)).toBeVisible();
  await d.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(d).toBeHidden();
};

const readStoredExams = (page: Page): Promise<StoredExam[]> =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const get = req.result.transaction("meta").objectStore("meta").get("default/paperExams");
          get.onerror = () => {
            req.result.close();
            reject(get.error);
          };
          get.onsuccess = () => {
            req.result.close();
            resolve((get.result?.value as StoredExam[]) ?? []);
          };
        };
      }),
  );

test("Thay thế khi màn phiếu đang mở: ô đáp án cập nhật theo tệp và lưu lại không ghi đè bản cũ", async ({ page }) => {
  const bytes = await setupBackup(
    page,
    [makeExam()],
    [makeExam({ title: "Tệp", keys: [makeKey("107", "0,6")], results: [makeResult("000002")] })],
  );
  await openPaper(page);
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,5");

  await restoreUi(page, bytes, true);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,6");

  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã lưu");
  const exams = await readStoredExams(page);
  expect(exams[0]!.keys[0]!.key.part3[0]).toBe("0,6");
  expect(exams[0]!.results).toHaveLength(1);
});

test("Hai thẻ: thẻ A lưu đáp án sau khi thẻ B Gộp nhập điểm thì không làm mất điểm", async ({ page }) => {
  const bytes = await setupBackup(page, [makeExam()], [makeExam({ results: [makeResult("000002")] })]);
  await openPaper(page);

  const tab2 = await page.context().newPage();
  await openPaper(tab2);
  await restoreUi(tab2, bytes, false);
  expect((await readStoredExams(page))[0]!.results).toHaveLength(1);

  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã lưu");
  const exams = await readStoredExams(page);
  expect(exams[0]!.results.map((r) => r.studentCode)).toEqual(["000002"]);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
  await tab2.close();
});

test("Hai thẻ: thẻ B Thay thế đổi đáp án, thẻ A lưu bản cũ thì không ghi đè, báo cảnh báo và tải lại", async ({ page }) => {
  const bytes = await setupBackup(
    page,
    [makeExam()],
    [makeExam({ title: "Bản mới", keys: [makeKey("107", "0,6")], results: [makeResult("000002")] })],
  );
  await openPaper(page);
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,5");

  const tab2 = await page.context().newPage();
  await openPaper(tab2);
  await restoreUi(tab2, bytes, true);

  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("thay đổi ở nơi khác");
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,6");
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");

  const exams = await readStoredExams(page);
  expect(exams[0]!.keys[0]!.key.part3[0]).toBe("0,6");
  expect(exams[0]!.results.map((r) => r.studentCode)).toEqual(["000002"]);
  await tab2.close();
});

test("Hai thẻ: thẻ A xóa một điểm sau khi thẻ B thêm điểm khác thì giữ lại điểm mới của thẻ B", async ({ page }) => {
  await blank(page);
  await page.evaluate(async (e) => {
    await ve.savePaperExam("default", e);
  }, makeExam({ results: [makeResult("000001")] }));
  await openPaper(page);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000001");

  // Mô phỏng thẻ B lưu thêm kết quả 000002 trực tiếp vào kho
  await page.evaluate(
    (extra) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const tx = req.result.transaction("meta", "readwrite");
          const store = tx.objectStore("meta");
          const get = store.get("default/paperExams");
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            const list = (get.result?.value as { id: string; results: unknown[] }[]) ?? [];
            const next = list.map((e) => (e.id === "p1" ? { ...e, results: [...e.results, extra] } : e));
            store.put({ key: "default/paperExams", value: next });
          };
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => {
            req.result.close();
            reject(tx.error);
          };
        };
      }),
    makeResult("000002"),
  );

  const row = page.locator("tr", { hasText: "000001" });
  await row.getByRole("button", { name: "Xóa" }).click();
  await page.locator(".ant-popconfirm").getByRole("button", { name: "Xóa" }).click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã xóa điểm của SBD 000001");

  const exams = await readStoredExams(page);
  expect(exams[0]!.results.map((r) => r.studentCode)).toEqual(["000002"]);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
});

test("Hai thẻ: thẻ A xóa mã đề không dùng sau khi thẻ B Gộp nhập điểm thì không làm mất điểm", async ({ page }) => {
  const bytes = await setupBackup(
    page,
    [makeExam({ keys: [makeKey("107"), makeKey("108")] })],
    [makeExam({ keys: [makeKey("107"), makeKey("108")], results: [makeResult("000002", "107")] })],
  );
  await openPaper(page);

  const tab2 = await page.context().newPage();
  await openPaper(tab2);
  await restoreUi(tab2, bytes, false);

  await page.getByTestId("paper-variant-tab-108").click();
  await page.getByRole("button", { name: "Xóa mã đề" }).click();
  await page.locator(".ant-popconfirm").getByRole("button", { name: "Xóa" }).click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã xóa đáp án mã đề 108");

  const exams = await readStoredExams(page);
  expect(exams[0]!.keys.map((k) => k.variantCode)).toEqual(["107"]);
  expect(exams[0]!.results.map((r) => r.studentCode)).toEqual(["000002"]);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
  await tab2.close();
});
