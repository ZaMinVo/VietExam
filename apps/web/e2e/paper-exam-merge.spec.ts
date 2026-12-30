// Khôi phục: kiểu Gộp không bao giờ thay đáp án và mẫu của đề phiếu giấy trên máy; cả hai kiểu
// giữ bài chấm trên máy. Điểm trong tệp không được nhập thì báo cho giáo viên.
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

type Mode = "merge" | "replace";
interface Report {
  skippedPaperExams: string[];
  skippedPaperResults?: { title: string; count: number }[];
}
interface Ve {
  savePaperExam(bankId: string, exam: unknown): Promise<void>;
  listPaperExams(bankId: string): Promise<unknown[]>;
  deletePaperExam(bankId: string, id: string): Promise<void>;
  createBackup(options?: { includeResults?: boolean }): Promise<Blob>;
  readBackup(file: Blob): Promise<{ backup: unknown }>;
  restoreBackup(backup: unknown, mode: Mode): Promise<Report>;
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

const onMachine = { ...result, studentCode: "000042" };
/** Cùng SBD với bài trên máy nhưng khác điểm. */
const regraded = { ...onMachine, part3: answers("0,7") };

test("Gộp: máy đã có bài chấm, đáp án trùng thì giữ nguyên và báo đúng số bài khác trong tệp", async ({ page }) => {
  const mine = exam({ results: [onMachine] });
  const done = await restore(page, [mine], [inFile({ results: [onMachine, regraded, result] })]);
  expect(done).toEqual({
    report: { skippedPaperExams: [], skippedPaperResults: [{ title: "Trên máy", count: 2 }] },
    exams: [mine],
  });
});

test("Gộp: bài trong tệp giống hệt bài trên máy thì không báo, dù khác thứ tự", async ({ page }) => {
  const mine = exam({ results: [onMachine, result] });
  const reordered = Object.fromEntries(Object.entries(onMachine).reverse());
  const done = await restore(page, [mine], [inFile({ results: [result, reordered] })]);
  expect(done).toEqual({ report: { skippedPaperExams: [] }, exams: [mine] });
});

test("Gộp: máy đã có bài chấm mà tệp không kèm kết quả thì không báo", async ({ page }) => {
  const mine = exam({ results: [onMachine] });
  const done = await restore(page, [mine], [inFile({ results: [] })]);
  expect(done).toEqual({ report: { skippedPaperExams: [] }, exams: [mine] });
});

test("Thay thế: máy đã có bài chấm thì giữ nguyên và báo đúng số bài khác trong tệp", async ({ page }) => {
  const mine = exam({ results: [onMachine] });
  const done = await restore(page, [mine], [inFile({ results: [onMachine, regraded, result] })], "replace");
  expect(done).toEqual({
    report: { skippedPaperExams: [], skippedPaperResults: [{ title: "Trên máy", count: 2 }] },
    exams: [mine],
  });
});

test("Thay thế: máy đã có bài chấm, đáp án khác thì giữ nguyên và báo tên như Gộp", async ({ page }) => {
  const mine = exam({ results: [onMachine] });
  const done = await restore(page, [mine], [inFile({ keys: [key("107", "0,6")] })], "replace");
  expect(done).toEqual({ report: { skippedPaperExams: ["Trên máy"] }, exams: [mine] });
});

test("Thay thế: bài trong tệp giống hệt bài trên máy thì không báo", async ({ page }) => {
  const mine = exam({ results: [onMachine, result] });
  const done = await restore(page, [mine], [inFile({ results: [result, onMachine] })], "replace");
  expect(done).toEqual({ report: { skippedPaperExams: [] }, exams: [mine] });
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

test("Màn khôi phục báo tên đề và số bài không được nhập, cùng lúc với đề khác đáp án", async ({ page }) => {
  const bytes = await prepare(
    page,
    [
      exam({ title: "Toán giữa kỳ", results: [onMachine] }),
      exam({ id: "p2", title: "Lý cuối kỳ", results: [onMachine] }),
      exam({ id: "p3", title: "Hóa 15 phút", results: [onMachine] }),
      exam({ id: "p4", title: "Sinh học kỳ", results: [onMachine] }),
    ],
    [
      inFile({ results: [onMachine, regraded, result] }),
      inFile({ id: "p2", keys: [key("107", "0,6")] }),
      inFile({ id: "p3", results: [onMachine] }),
      inFile({ id: "p4" }),
    ],
  );
  const dialog = await openPreview(page, bytes);
  await dialog.getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  const results = dialog.getByTestId("restore-skipped-results");
  await expect(results).toContainText("Không nhập 3 bài chấm từ tệp");
  await expect(results.getByRole("listitem")).toHaveText(["Toán giữa kỳ: 2 bài", "Sinh học kỳ: 1 bài"]);
  const papers = dialog.getByTestId("restore-skipped-papers");
  await expect(papers).toContainText("Không nhập điểm từ tệp cho 1 đề phiếu giấy");
  await expect(papers.getByRole("listitem")).toHaveText(["Lý cuối kỳ"]);
});

test("Màn khôi phục không báo khi mọi bài trong tệp giống hệt bài trên máy", async ({ page }) => {
  const dialog = await openPreview(page, await prepare(page, [exam({ results: [result] })], [inFile()]));
  await dialog.getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await expect(dialog.getByText("Đã gộp dữ liệu từ bản sao lưu vào máy.")).toBeVisible();
  await expect(dialog.getByTestId("restore-skipped-results")).toHaveCount(0);
  await expect(dialog.getByTestId("restore-skipped-papers")).toHaveCount(0);
});

test("Màn khôi phục báo tên đề và số bài không được nhập khi Thay thế", async ({ page }) => {
  const bytes = await prepare(
    page,
    [exam({ title: "Toán giữa kỳ", results: [onMachine] }), exam({ id: "p2", title: "Lý cuối kỳ", results: [onMachine] })],
    [inFile({ results: [onMachine, regraded, result] }), inFile({ id: "p2", keys: [key("107", "0,6")] })],
  );
  const dialog = await openPreview(page, bytes);
  await dialog.getByText("Thay thế toàn bộ kho, câu hỏi, ảnh và đề").click();
  await dialog.getByRole("button", { name: "Khôi phục (Thay thế)" }).click();
  await page.getByRole("button", { name: "Thay thế ngay" }).click();
  const results = dialog.getByTestId("restore-skipped-results");
  await expect(results).toContainText("Không nhập 2 bài chấm từ tệp");
  await expect(results.getByRole("listitem")).toHaveText(["Toán giữa kỳ: 2 bài"]);
  const papers = dialog.getByTestId("restore-skipped-papers");
  await expect(papers).toContainText("Không nhập điểm từ tệp cho 1 đề phiếu giấy");
  await expect(papers.getByRole("listitem")).toHaveText(["Lý cuối kỳ"]);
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
