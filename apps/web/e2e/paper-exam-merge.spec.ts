// Khôi phục kiểu Gộp: đáp án và mẫu của đề phiếu giấy trên máy không bao giờ bị tệp thay;
// đề bị bỏ qua được báo tên cho giáo viên.
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

type Mode = "merge" | "replace";
interface Ve {
  savePaperExam(bankId: string, exam: unknown): Promise<void>;
  listPaperExams(bankId: string): Promise<unknown[]>;
  deletePaperExam(bankId: string, id: string): Promise<void>;
  createBackup(options?: { includeResults?: boolean }): Promise<Blob>;
  readBackup(file: Blob): Promise<{ backup: unknown }>;
  restoreBackup(backup: unknown, mode: Mode): Promise<{ skippedPaperExams: string[] }>;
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

const answers = (first = "0,5") => [first, ...Array<string>(9).fill("1")];
const key = (variantCode: string, first?: string) => ({ variantCode, key: { part1: [], part2: [], part3: answers(first) } });
const result = {
  studentCode: "001209",
  variantCode: "107",
  part1: [],
  part2: [],
  part3: answers(),
  essayPoints100: null,
  scannedAt: "2026-12-29T02:00:00.000Z",
};
const exam = (changes: Record<string, unknown> = {}) => ({
  id: "p1",
  title: "Trên máy",
  templateId: 57,
  createdAt: "2026-12-29T01:00:00.000Z",
  keys: [key("107"), key("108")],
  results: [] as unknown[],
  ...changes,
});
const inFile = (changes: Record<string, unknown> = {}) => exam({ title: "Trong tệp", results: [result], ...changes });

/** Tạo tệp chứa `file`, đưa máy về đúng `local`. Trả nội dung tệp. */
const prepare = (page: Page, local: { id: string }[], file: { id: string }[]) =>
  page.evaluate(
    async ([mine, theirs]) => {
      for (const e of theirs!) await ve.savePaperExam("default", e);
      const blob = await ve.createBackup({ includeResults: true });
      for (const e of theirs!) await ve.deletePaperExam("default", e.id);
      for (const e of mine!) await ve.savePaperExam("default", e);
      return [...new Uint8Array(await blob.arrayBuffer())];
    },
    [local, file] as const,
  );

const restore = async (page: Page, local: { id: string }[], file: { id: string }[], mode: Mode = "merge") => {
  const bytes = await prepare(page, local, file);
  return page.evaluate(
    async ([data, how]) => {
      const report = await ve.restoreBackup((await ve.readBackup(new Blob([new Uint8Array(data)]))).backup, how);
      return { report, exams: await ve.listPaperExams("default") };
    },
    [bytes, mode] as const,
  );
};

const template51 = {
  templateId: 51,
  results: [{ ...result, part1: Array(12).fill("A"), part2: Array(4).fill(["D", "D", "D", "D"]), part3: Array(6).fill("1") }],
  keys: [
    {
      variantCode: "107",
      key: { part1: Array(12).fill("A"), part2: Array(4).fill(["D", "D", "D", "D"]), part3: Array(6).fill("1") },
    },
  ],
};

for (const [name, changes] of [
  ["một đáp án khác", { keys: [key("107", "0,6"), key("108")] }],
  ["tệp thừa mã đề", { keys: [key("107"), key("108"), key("109")] }],
  ["tệp thiếu mã đề", { keys: [key("107")] }],
  ["mẫu khác", template51],
] as const) {
  test(`Gộp giữ nguyên đề trên máy và báo tên: ${name}`, async ({ page }) => {
    const done = await restore(page, [exam()], [inFile(changes)]);
    expect(done).toEqual({ report: { skippedPaperExams: ["Trên máy"] }, exams: [exam()] });
  });
}

test("Gộp: đáp án khác nhưng tệp không kèm kết quả thì giữ nguyên, không báo vì không bỏ điểm nào", async ({ page }) => {
  const done = await restore(page, [exam()], [inFile({ keys: [key("107", "0,6")], results: [] })]);
  expect(done).toEqual({ report: { skippedPaperExams: [] }, exams: [exam()] });
});

test("Gộp: đề trên máy đã có kết quả, đáp án khác thì giữ nguyên và báo tên", async ({ page }) => {
  const mine = exam({ results: [{ ...result, studentCode: "000042" }] });
  const done = await restore(page, [mine], [inFile({ keys: [key("107", "0,6")] })]);
  expect(done).toEqual({ report: { skippedPaperExams: ["Trên máy"] }, exams: [mine] });
});

test("Gộp: đáp án trùng dù khác thứ tự mã đề và cách viết số thì nhập điểm, không báo", async ({ page }) => {
  const theirs = inFile({ keys: [key("108", "0,50"), key("107")] });
  const done = await restore(page, [exam()], [theirs]);
  expect(done).toEqual({ report: { skippedPaperExams: [] }, exams: [theirs] });
});

test("Gộp: đề bị bỏ qua không cản đề mới trong tệp", async ({ page }) => {
  const fresh = inFile({ id: "p2", title: "Đề mới" });
  const done = await restore(page, [exam()], [inFile({ keys: [key("107", "0,6")] }), fresh]);
  expect(done).toEqual({ report: { skippedPaperExams: ["Trên máy"] }, exams: [exam(), fresh] });
});

test("Thay thế: đáp án khác vẫn lấy bản trong tệp, không báo", async ({ page }) => {
  const theirs = inFile({ keys: [key("107", "0,6")] });
  const done = await restore(page, [exam()], [theirs], "replace");
  expect(done).toEqual({ report: { skippedPaperExams: [] }, exams: [theirs] });
});

async function openPreview(page: Page, bytes: number[]) {
  await page.goto("/");
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const dialog = page.getByRole("dialog", { name: "Sao lưu & Khôi phục dữ liệu" });
  await dialog.locator("#backup-file-upload").setInputFiles({
    name: "sao-luu.vietexam",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(new Uint8Array(bytes)),
  });
  await expect(dialog.getByTestId("backup-preview")).toBeVisible();
  return dialog;
}

test("Màn khôi phục báo tên từng đề không nhập điểm khi Gộp", async ({ page }) => {
  const other = { keys: [key("107", "0,6")] };
  const bytes = await prepare(
    page,
    [exam({ title: "Toán giữa kỳ" }), exam({ id: "p2", title: "Lý cuối kỳ" }), exam({ id: "p3", title: "Hóa 15 phút" })],
    [inFile(other), inFile({ id: "p2", ...other }), inFile({ id: "p3" })],
  );
  const dialog = await openPreview(page, bytes);
  await dialog.getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await expect(dialog.getByText("Đã gộp dữ liệu từ bản sao lưu vào máy.")).toBeVisible();
  const warning = dialog.getByTestId("restore-skipped-papers");
  await expect(warning).toContainText("Không nhập điểm từ tệp cho 2 đề phiếu giấy");
  await expect(warning.getByRole("listitem")).toHaveText(["Toán giữa kỳ", "Lý cuối kỳ"]);
});

test("Gộp không bỏ qua đề nào thì không cảnh báo", async ({ page }) => {
  const dialog = await openPreview(page, await prepare(page, [exam()], [inFile()]));
  // Đề trùng đáp án nhận cả tên trong tệp, nên không được hứa giữ nguyên mọi dữ liệu.
  await expect(dialog.getByTestId("backup-preview")).not.toContainText("giữ nguyên dữ liệu cũ");
  await expect(dialog.getByTestId("backup-preview")).toContainText("giữ đáp án và điểm trên máy");
  await dialog.getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await expect(dialog.getByText("Đã gộp dữ liệu từ bản sao lưu vào máy.")).toBeVisible();
  await expect(dialog.getByTestId("restore-skipped-papers")).toHaveCount(0);
});

for (const [version, file, message] of [
  [2, [inFile()], "Đề phiếu giấy chưa có kết quả và không có trong tệp cũng sẽ bị xóa"],
  [1, [], "Đề phiếu giấy trên máy được giữ nguyên"],
] as const) {
  test(`Cảnh báo Thay thế nói rõ đề phiếu giấy (tệp version ${version})`, async ({ page }) => {
    const dialog = await openPreview(page, await prepare(page, [exam({ id: "local" })], [...file]));
    await dialog.getByText("Thay thế toàn bộ kho, câu hỏi, ảnh và đề").click();
    await dialog.getByRole("button", { name: "Khôi phục (Thay thế)" }).click();
    await expect(page.locator(".ant-popconfirm")).toContainText(message);
  });
}
