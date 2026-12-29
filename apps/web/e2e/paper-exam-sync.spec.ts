// Đồng bộ đề phiếu giấy: sau khi khôi phục kiểu Thay thế và khi mở hai thẻ cùng lúc.
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";
import { examSheetLayout } from "../../../packages/core/src/omr/layout";
import type { AnswerLabel, Point, TrueFalse } from "../../../packages/core/src/omr/types";

interface FilledSheetData {
  templateId: number;
  studentCode: string;
  variantCode: string;
  part1: (AnswerLabel | null)[];
  part2: (TrueFalse | null)[][];
  part3: (string | null)[];
  essayPoints100?: number | null;
}

const ANSWER_INDEX: Record<AnswerLabel, number> = { A: 0, B: 1, C: 2, D: 3 };
const FRAC_INDEX: Record<number, number> = { 0: 0, 25: 1, 50: 2, 75: 3 };

function filledPointsForSheet(data: FilledSheetData): { points: Point[]; radius: number } {
  const layout = examSheetLayout(data.templateId);
  const points: Point[] = [];

  for (let c = 0; c < data.studentCode.length; c++) {
    const d = Number(data.studentCode[c]);
    points.push(layout.studentCode[c]![d]!);
  }
  for (let c = 0; c < data.variantCode.length; c++) {
    const d = Number(data.variantCode[c]);
    points.push(layout.variantCode[c]![d]!);
  }
  data.part1.forEach((ans, i) => {
    if (ans !== null) points.push(layout.part1[i]!.bubbles[ANSWER_INDEX[ans]]!);
  });
  data.part2.forEach((row, i) => {
    row.forEach((val, k) => {
      if (val !== null) points.push(layout.part2[i]!.rows[k]![val === "D" ? 0 : 1]!);
    });
  });
  data.part3.forEach((raw, i) => {
    if (!raw) return;
    const cols = layout.part3[i]!.columns;
    const chars = [...raw];
    let placed: number[] | null = null;
    for (let start = 4 - chars.length; start >= 0; start--) {
      const idxs: number[] = [];
      let ok = true;
      for (let j = 0; j < chars.length; j++) {
        const k = cols[start + j]!.chars.indexOf(chars[j]!);
        if (k < 0) {
          ok = false;
          break;
        }
        idxs.push(k);
      }
      if (ok) {
        placed = idxs;
        for (let j = 0; j < chars.length; j++) {
          points.push(cols[start + j]!.points[placed[j]!]!);
        }
        break;
      }
    }
    if (!placed) throw new Error(`Cannot place short answer "${raw}" in part 3 q${i + 1}`);
  });
  if (layout.essay && data.essayPoints100 !== null && data.essayPoints100 !== undefined) {
    const whole = Math.floor(data.essayPoints100 / 100);
    const frac = data.essayPoints100 % 100;
    points.push(layout.essay.whole[whole]!);
    points.push(layout.essay.frac[FRAC_INDEX[frac]!]!);
  }
  return { points, radius: layout.bubbleRadius };
}

async function renderFilledSheetPng(page: Page, data: FilledSheetData): Promise<Buffer> {
  await page.getByTestId("omr-open-print-btn").click();
  const dialog = page.getByRole("dialog", { name: "In phiếu trả lời A4" });
  await expect(dialog).toBeVisible();
  await dialog.locator("#ve-omr-template-select").click();
  await page.locator(".ant-select-item-option").filter({ hasText: `Mẫu ${data.templateId} (` }).click();
  const preview = dialog.getByTestId("omr-sheet-preview");
  await expect(preview).toHaveAttribute("data-template-id", String(data.templateId));
  const blankSvg = await preview.innerHTML();
  await dialog.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(dialog).toBeHidden();

  const { points, radius } = filledPointsForSheet(data);
  const marks = points
    .map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${(radius * 0.92).toFixed(2)}" fill="#000000"/>`)
    .join("\n");
  const filledSvg = blankSvg.replace("</svg>", `${marks}\n</svg>`);

  const base64 = await page.evaluate(async (svg) => {
    const width = 1512;
    const height = 2016;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("SVG load failed"));
        el.src = url;
      });
      const scale = Math.min((width * 0.9) / img.naturalWidth, (height * 0.9) / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
    } finally {
      URL.revokeObjectURL(url);
    }
    const dataUrl = canvas.toDataURL("image/png");
    const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
    const bytes = new Array<number>(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }, filledSvg);
  return Buffer.from(new Uint8Array(base64));
}

interface Ve {
  savePaperExam(bankId: string, exam: unknown): Promise<void>;
  listPaperExams(bankId: string): Promise<unknown[]>;
  deletePaperExam(bankId: string, id: string): Promise<void>;
  createBackup(options?: { includeResults?: boolean }): Promise<Blob>;
  createBank(input: { subject: string; grade: string; school_year: string }): Promise<{ id: string }>;
}
declare const ve: Ve;

interface StoredExam {
  id: string;
  title: string;
  templateId: number;
  keys: { variantCode: string; key: { part1: string[]; part2: string[][]; part3: string[] } }[];
  results: { studentCode: string; variantCode: string; part3?: string[] }[];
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

const seedExams = async (page: Page, exams: unknown[]) => {
  await blank(page);
  await page.evaluate(async (list) => {
    for (const e of list) await ve.savePaperExam("default", e);
  }, exams);
};

const scanAndConfirm = async (page: Page, png: Buffer, name: string) => {
  await page.getByTestId("paper-scan-file-input").setInputFiles({ name, mimeType: "image/png", buffer: png });
  await page.getByTestId(`paper-scan-review-btn-${name}`).click();
  await page.getByTestId("paper-review-confirm-btn").click();
};

const makeSheetData = (studentCode: string, variantCode: string, first = "0,5"): FilledSheetData => ({
  templateId: 57,
  studentCode,
  variantCode,
  part1: [],
  part2: [],
  part3: p3(first),
});

test("Hai thẻ: thẻ B sửa đáp án, thẻ A xóa một điểm rồi lưu đáp án cũ thì không ghi đè bản mới", async ({ page }) => {
  await seedExams(page, [makeExam({ results: [makeResult("000001"), makeResult("000003")] })]);
  await openPaper(page);

  const tab2 = await page.context().newPage();
  await openPaper(tab2);
  await tab2.getByTestId("key-p3-1").fill("0,6");
  await tab2.getByTestId("paper-key-save-btn").click();
  await expect(tab2.getByTestId("paper-exam-notice")).toContainText("Đã lưu");

  const row = page.locator("tr", { hasText: "000001" });
  await row.getByRole("button", { name: "Xóa" }).click();
  await page.locator(".ant-popconfirm").getByRole("button", { name: "Xóa" }).click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã xóa điểm của SBD 000001");

  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,6");
  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText(/Đã lưu|thay đổi ở nơi khác/);
  const exams = await readStoredExams(page);
  expect(exams[0]!.keys[0]!.key.part3[0]).toBe("0,6");
  await tab2.close();
});

test("Hai thẻ: thẻ B sửa mã 107, thẻ A chấm phiếu mã 108 rồi lưu mã 107 cũ thì không ghi đè", async ({ page }) => {
  await seedExams(page, [makeExam({ keys: [makeKey("107"), makeKey("108")] })]);
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "108"));

  const tab2 = await page.context().newPage();
  await openPaper(tab2);
  await tab2.getByTestId("paper-variant-tab-107").click();
  await tab2.getByTestId("key-p3-1").fill("0,6");
  await tab2.getByTestId("paper-key-save-btn").click();
  await expect(tab2.getByTestId("paper-exam-notice")).toContainText("Đã lưu");

  await scanAndConfirm(page, png, "a-108.png");
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã chấm SBD 000005");
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,6");

  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText(/Đã lưu|thay đổi ở nơi khác/);
  const exams = await readStoredExams(page);
  expect(exams[0]!.keys.find((k) => k.variantCode === "107")!.key.part3[0]).toBe("0,6");
  await tab2.close();
});

test("Hai thẻ: thẻ B chấm SBD 000005, thẻ A chấm cùng SBD thì phải hỏi trước khi thay điểm", async ({ page }) => {
  await seedExams(page, [makeExam()]);
  await openPaper(page);
  const pngB = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  const pngA = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,7"));

  const tab2 = await page.context().newPage();
  await openPaper(tab2);
  await scanAndConfirm(tab2, pngB, "b-000005.png");
  await expect(tab2.getByTestId("paper-exam-notice")).toContainText("Đã chấm SBD 000005");

  await scanAndConfirm(page, pngA, "a-000005.png");
  await expect(page.getByTestId("paper-duplicate-replace-btn")).toBeVisible();
  expect((await readStoredExams(page))[0]!.results[0]!.part3?.[0]).toBe("0,5");

  await page.getByTestId("paper-duplicate-replace-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã chấm SBD 000005");
  expect((await readStoredExams(page))[0]!.results[0]!.part3?.[0]).toBe("0,7");
  await tab2.close();
});

test("Hai thẻ: điểm cũ đổi trong lúc hộp hỏi thay SBD đang mở thì phải hỏi lại", async ({ page }) => {
  await seedExams(page, [makeExam({ results: [makeResult("000005")] })]);
  await openPaper(page);
  const pngA = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,7"));
  const pngB = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,6"));

  await scanAndConfirm(page, pngA, "a-dup.png");
  await expect(page.getByTestId("paper-duplicate-replace-btn")).toBeVisible();

  const tab2 = await page.context().newPage();
  await openPaper(tab2);
  await scanAndConfirm(tab2, pngB, "b-dup.png");
  await expect(page.getByTestId("paper-duplicate-replace-btn")).toBeVisible();
  await tab2.getByTestId("paper-duplicate-replace-btn").click();
  await expect(tab2.getByTestId("paper-exam-notice")).toContainText("Đã chấm SBD 000005");

  await page.getByTestId("paper-duplicate-replace-btn").click();
  await expect(page.getByTestId("paper-duplicate-replace-btn")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "SBD đã có kết quả" })).toContainText("thay đổi ở nơi khác");
  expect((await readStoredExams(page))[0]!.results[0]!.part3?.[0]).toBe("0,6");

  await page.getByTestId("paper-duplicate-replace-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã chấm SBD 000005");
  expect((await readStoredExams(page))[0]!.results[0]!.part3?.[0]).toBe("0,7");
  await tab2.close();
});

test("Gõ dở đáp án rồi Gộp khi đáp án gốc không đổi thì giữ nguyên phần đang gõ", async ({ page }) => {
  const bytes = await setupBackup(page, [makeExam()], [makeExam({ results: [makeResult("000002")] })]);
  await openPaper(page);
  await page.getByTestId("key-p3-1").fill("0,9");

  await restoreUi(page, bytes, false);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
});

test("Soạn dở mã đề mới chưa lưu rồi Gộp khi đáp án gốc không đổi thì giữ nguyên mã đề mới", async ({ page }) => {
  const bytes = await setupBackup(page, [makeExam()], [makeExam({ results: [makeResult("000002")] })]);
  await openPaper(page);
  await page.getByTestId("paper-variant-input").fill("109");
  await page.getByTestId("paper-variant-add-btn").click();
  await page.getByTestId("key-p3-1").fill("0,9");

  await restoreUi(page, bytes, false);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
  await expect(page.getByTestId("paper-variant-tab-109")).toBeVisible();
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
});

test("Gõ dở đáp án rồi Thay thế khi đáp án gốc đã đổi thì báo cảnh báo và tải lại bản mới", async ({ page }) => {
  const bytes = await setupBackup(
    page,
    [makeExam()],
    [makeExam({ keys: [makeKey("107", "0,6")], results: [makeResult("000002")] })],
  );
  await openPaper(page);
  await page.getByTestId("key-p3-1").fill("0,9");

  await restoreUi(page, bytes, true);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
  await expect(page.getByTestId("paper-exam-notice")).toContainText("thay đổi ở nơi khác");
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,6");
});

const uploadSheet = async (page: Page, png: Buffer, name: string) => {
  await page.getByTestId("paper-scan-file-input").setInputFiles({ name, mimeType: "image/png", buffer: png });
  await expect(page.getByTestId(`paper-scan-review-btn-${name}`)).toBeVisible();
};

const switchBankToToan12 = async (page: Page) => {
  if (!(await page.getByRole("combobox", { name: "Chọn kho theo môn" }).isVisible())) {
    await page.locator(".ve-sidebar-collapse-summary").click();
  }
  await page.locator(".ve-bank-bar-select").click();
  await page.locator(".ant-select-item-option").filter({ hasText: "Toán 12" }).click();
};

const readAllBankExams = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, { id: string; results: string[] }[]>>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const store = req.result.transaction("meta").objectStore("meta");
          const keysReq = store.getAllKeys();
          keysReq.onerror = () => {
            req.result.close();
            reject(keysReq.error);
          };
          keysReq.onsuccess = () => {
            const valsReq = store.getAll();
            valsReq.onerror = () => {
              req.result.close();
              reject(valsReq.error);
            };
            valsReq.onsuccess = () => {
              req.result.close();
              const out: Record<string, { id: string; results: string[] }[]> = {};
              keysReq.result.forEach((k, i) => {
                const key = String(k);
                if (key.endsWith("/paperExams")) {
                  const list = ((valsReq.result[i] as { value?: StoredExam[] })?.value ?? []);
                  out[key] = list.map((e) => ({
                    id: e.id,
                    results: e.results.map((r) => `${r.studentCode}:${r.part3?.[0] ?? ""}`),
                  }));
                }
              });
              resolve(out);
            };
          };
        };
      }),
  );

test("Hai đề cùng mẫu cùng mã: đổi kho không mang phiếu chờ sang đề kho khác", async ({ page }) => {
  await blank(page);
  await page.evaluate(
    async ([a, b]) => {
      await ve.savePaperExam("default", a);
      const bank2 = await ve.createBank({ subject: "Toán", grade: "12", school_year: "2026–2027" });
      await ve.savePaperExam(bank2.id, b);
    },
    [
      makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] }),
      makeExam({ id: "p2", title: "Lớp B", keys: [makeKey("107", "0,9")] }),
    ] as const,
  );
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(page, png, "a.png");

  await switchBankToToan12(page);
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
  await expect(page.getByTestId("paper-scan-review-btn-a.png")).toHaveCount(0);
  const store = await readAllBankExams(page);
  for (const list of Object.values(store)) {
    for (const exam of list) expect(exam.results).toEqual([]);
  }
});

test("Nháp dở ở đề A rồi đổi kho sang đề B thì không báo bị xóa", async ({ page }) => {
  await blank(page);
  await page.evaluate(
    async ([a, b]) => {
      await ve.savePaperExam("default", a);
      const bank2 = await ve.createBank({ subject: "Toán", grade: "12", school_year: "2026–2027" });
      await ve.savePaperExam(bank2.id, b);
    },
    [
      makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] }),
      makeExam({ id: "p2", title: "Lớp B", keys: [makeKey("107", "0,9")] }),
    ] as const,
  );
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(page, png, "a.png");
  await page.getByTestId("key-p3-1").fill("0,8");

  await switchBankToToan12(page);
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
  await expect(page.getByTestId("paper-scan-review-btn-a.png")).toHaveCount(0);
  const noticeText = (await page.getByTestId("paper-exam-notice").allInnerTexts()).join(" ");
  expect(noticeText).not.toContain("bị xóa");
});

test("Thay thế bằng tệp không có đề đang mở: phiếu chờ bị dọn và báo đề đã bị xóa", async ({ page }) => {
  const bytes = await setupBackup(
    page,
    [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] })],
    [makeExam({ id: "p2", title: "Lớp B", keys: [makeKey("107", "0,9")] })],
  );
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(page, png, "a.png");

  await restoreUi(page, bytes, true);
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
  await expect(page.getByTestId("paper-scan-review-btn-a.png")).toHaveCount(0);
  await expect(page.getByTestId("paper-exam-notice")).toContainText("bị xóa ở nơi khác");
});

test("Hai thẻ: thẻ B xóa đề A, thẻ A xác nhận phiếu chờ thì báo đã xóa và không chấm vào đề B", async ({ page }) => {
  await seedExams(page, [
    makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] }),
    makeExam({ id: "p2", title: "Lớp B", keys: [makeKey("107", "0,9")] }),
  ]);
  const tab2 = await page.context().newPage();
  await blank(tab2);

  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(page, png, "a.png");

  await tab2.evaluate(() => ve.deletePaperExam("default", "p1"));
  await page.getByTestId("paper-scan-review-btn-a.png").click();
  await page.getByTestId("paper-review-confirm-btn").click();

  await expect(page.getByTestId("paper-exam-notice")).toContainText("bị xóa ở nơi khác");
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
  await expect(page.getByTestId("paper-scan-review-btn-a.png")).toHaveCount(0);
  const exams = await readStoredExams(page);
  expect(exams.map((e) => e.id)).toEqual(["p2"]);
  expect(exams[0]!.results).toEqual([]);
  await tab2.close();
});

test("Hai thẻ: đang mở hộp trùng SBD ở đề A, thẻ B xóa đề A thì đóng hộp và không ghi sang đề B", async ({ page }) => {
  await seedExams(page, [
    makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")], results: [makeResult("000005")] }),
    makeExam({ id: "p2", title: "Lớp B", keys: [makeKey("107", "0,9")] }),
  ]);
  const tab2 = await page.context().newPage();
  await blank(tab2);

  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,7"));
  await scanAndConfirm(page, png, "dup-a.png");
  await expect(page.getByTestId("paper-duplicate-replace-btn")).toBeVisible();

  await tab2.evaluate(() => ve.deletePaperExam("default", "p1"));
  await page.getByTestId("paper-duplicate-replace-btn").click();

  await expect(page.getByTestId("paper-exam-notice")).toContainText("bị xóa ở nơi khác");
  await expect(page.getByTestId("paper-duplicate-replace-btn")).toBeHidden();
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
  await expect(page.getByTestId("paper-scan-review-btn-dup-a.png")).toHaveCount(0);
  const exams = await readStoredExams(page);
  expect(exams.map((e) => e.id)).toEqual(["p2"]);
  expect(exams[0]!.results).toEqual([]);
  await tab2.close();
});

test("Xóa mã đề cuối cùng vẫn giữ nguyên danh sách phiếu chờ", async ({ page }) => {
  await seedExams(page, [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] })]);
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(page, png, "keep-me.png");

  await page.getByRole("button", { name: "Xóa mã đề" }).click();
  await page.locator(".ant-popconfirm").getByRole("button", { name: "Xóa", exact: true }).click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã xóa đáp án mã đề 107");
  await expect(page.getByTestId("paper-scan-review-btn-keep-me.png")).toBeVisible();
});

test("Quét chậm rồi đổi sang đề khác: kết quả quét không hiện ở đề mới và nút tải không kẹt", async ({ page }) => {
  await page.addInitScript(() => {
    const orig = Worker.prototype.postMessage;
    const held: (() => void)[] = [];
    (window as unknown as { __slowScanHeld: number; __releaseSlowScans: () => void }).__slowScanHeld = 0;
    (window as unknown as { __releaseSlowScans: () => void }).__releaseSlowScans = () => {
      while (held.length > 0) held.shift()?.();
    };
    Worker.prototype.postMessage = function (
      this: Worker,
      message: unknown,
      optionsOrTransfer?: Transferable[] | StructuredSerializeOptions,
    ) {
      const dispatch = () => {
        if (Array.isArray(optionsOrTransfer)) {
          orig.call(this, message, { transfer: optionsOrTransfer });
        } else {
          orig.call(this, message, optionsOrTransfer);
        }
      };
      if (message && typeof message === "object" && (message as { mode?: string }).mode === "exam") {
        (window as unknown as { __slowScanHeld: number }).__slowScanHeld++;
        held.push(dispatch);
        return;
      }
      dispatch();
    } as typeof Worker.prototype.postMessage;
  });

  await seedExams(page, [
    makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] }),
    makeExam({ id: "p2", title: "Lớp B", keys: [makeKey("107", "0,9")] }),
  ]);
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));

  await page.getByTestId("paper-scan-file-input").setInputFiles({ name: "slow-a.png", mimeType: "image/png", buffer: png });
  await page.waitForFunction(() => (window as unknown as { __slowScanHeld: number }).__slowScanHeld > 0);
  await expect(page.getByTestId("paper-scan-upload-btn")).toHaveClass(/ant-btn-loading/);

  // Đổi sang đề Lớp B trong lúc quét đề Lớp A chưa xong
  await page.getByRole("combobox", { name: "Chọn đề phiếu giấy" }).click();
  await page.locator(".ant-select-item-option").filter({ hasText: "Lớp B" }).click();
  await expect(page.getByTestId("key-p3-1")).toHaveValue("0,9");
  await expect(page.getByTestId("paper-scan-upload-btn")).not.toHaveClass(/ant-btn-loading/);

  // Cho worker của đề A hoàn tất
  await page.evaluate(() => (window as unknown as { __releaseSlowScans: () => void }).__releaseSlowScans());
  await page.waitForTimeout(800);

  await expect(page.getByTestId("paper-scan-review-btn-slow-a.png")).toHaveCount(0);
  await expect(page.getByTestId("paper-scan-upload-btn")).not.toHaveClass(/ant-btn-loading/);
});

test("Khôi phục kiểu Gộp cùng đề vẫn giữ nguyên danh sách phiếu chờ", async ({ page }) => {
  const bytes = await setupBackup(
    page,
    [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] })],
    [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")], results: [makeResult("000002")] })],
  );
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(page, png, "stay.png");

  await restoreUi(page, bytes, false);
  await expect(page.getByTestId("paper-exam-section")).toContainText("000002");
  await expect(page.getByTestId("paper-scan-review-btn-stay.png")).toBeVisible();
});

test("Xóa dữ liệu lớp cùng thẻ khi còn phiếu chờ: phiếu chờ bị bỏ và không ghi lại điểm", async ({ page }) => {
  await seedExams(page, [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")], results: [makeResult("000002")] })]);
  await openPaper(page);
  const png = await renderFilledSheetPng(page, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(page, png, "clear-same.png");

  // Xóa dữ liệu lớp ngay trên cùng thẻ (thẻ Chấm phiếu)
  const card = page.getByTestId("class-data-card");
  await card.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await card.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
  await expect(page.getByTestId("paper-exam-section")).toContainText("3. Bảng điểm (0 bài)");
  await expect(page.getByTestId("paper-scan-review-btn-clear-same.png")).toHaveCount(0);

  const stored = await readStoredExams(page);
  expect(stored[0]?.results).toHaveLength(0);
});

test("Xóa dữ liệu lớp ở thẻ khác khi thẻ này còn phiếu chờ: phiếu chờ bị bỏ và không ghi lại điểm", async ({
  context,
}) => {
  const tabA = await context.newPage();
  const tabB = await context.newPage();
  await seedExams(tabA, [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")], results: [makeResult("000002")] })]);
  await openPaper(tabA);
  const png = await renderFilledSheetPng(tabA, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(tabA, png, "clear-other.png");

  await openPaper(tabB);
  const cardB = tabB.getByTestId("class-data-card");
  await cardB.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await cardB.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
  await expect(tabB.getByTestId("paper-exam-section")).toContainText("3. Bảng điểm (0 bài)");

  // Quay lại thẻ A: phiếu chờ phải bị bỏ (không còn nút xem lại để ghi lại điểm)
  await expect(tabA.getByTestId("paper-scan-review-btn-clear-other.png")).toHaveCount(0);
  const stored = await readStoredExams(tabA);
  expect(stored[0]?.results).toHaveLength(0);
  await tabA.close();
  await tabB.close();
});

test("Hai thẻ: thẻ khác đã thay điểm cùng SBD thì thẻ cũ bấm Xóa không làm mất bài mới, báo và nạp lại", async ({
  context,
}) => {
  const tabA = await context.newPage();
  const tabB = await context.newPage();
  await seedExams(tabA, [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")], results: [makeResult("000005")] })]);
  await openPaper(tabA);
  await expect(tabA.getByTestId("paper-exam-section")).toContainText("000005");

  // Thẻ B thay kết quả của SBD 000005
  await openPaper(tabB);
  const png = await renderFilledSheetPng(tabB, makeSheetData("000005", "107", "0,5"));
  await uploadSheet(tabB, png, "replace-b.png");
  await tabB.getByTestId("paper-scan-review-btn-replace-b.png").click();
  await tabB.getByTestId("paper-review-confirm-btn").click();
  await tabB.getByTestId("paper-duplicate-replace-btn").click();
  await expect(tabB.getByTestId("paper-exam-notice")).toContainText("Đã chấm SBD 000005");

  const afterB = await readStoredExams(tabA);
  const scannedAtB = (afterB[0]?.results.find((r) => r.studentCode === "000005") as { scannedAt?: string } | undefined)
    ?.scannedAt;
  expect(scannedAtB).toBeTruthy();

  // Thẻ A bấm Xóa điểm SBD 000005 (dữ liệu cũ) -> bị chặn, không xóa bài mới của thẻ B
  const rowA = tabA.getByTestId("paper-exam-section").locator("tr", { hasText: "000005" });
  await rowA.getByRole("button", { name: "Xóa" }).click();
  await tabA.locator(".ant-popover").getByRole("button", { name: "Xóa" }).click();

  await expect(tabA.getByTestId("paper-exam-notice")).toContainText("thay đổi ở nơi khác");
  const afterBlocked = await readStoredExams(tabA);
  expect(
    (afterBlocked[0]?.results.find((r) => r.studentCode === "000005") as { scannedAt?: string } | undefined)?.scannedAt,
  ).toBe(scannedAtB);

  // Bấm Xóa lại lần sau (đã nạp bản mới) thì xóa được
  const rowA2 = tabA.getByTestId("paper-exam-section").locator("tr", { hasText: "000005" });
  await rowA2.getByRole("button", { name: "Xóa" }).click();
  await tabA.locator(".ant-popover").getByRole("button", { name: "Xóa" }).click();
  await expect(tabA.getByTestId("paper-exam-notice")).toContainText("Đã xóa điểm của SBD 000005");
  expect((await readStoredExams(tabA))[0]?.results).toHaveLength(0);

  await tabA.close();
  await tabB.close();
});

test("Hai thẻ: thẻ khác đã nhập thêm bài thì thẻ cũ bấm Xóa đề không làm mất đề, báo và nạp lại", async ({
  context,
}) => {
  const tabA = await context.newPage();
  const tabB = await context.newPage();
  await seedExams(tabA, [makeExam({ id: "p1", title: "Lớp A", keys: [makeKey("107", "0,5")] })]);
  await openPaper(tabA);
  await expect(tabA.getByTestId("paper-exam-section")).toContainText("3. Bảng điểm (0 bài)");

  // Thẻ B chấm thêm một bài vào đề p1
  await openPaper(tabB);
  const png = await renderFilledSheetPng(tabB, makeSheetData("000009", "107", "0,5"));
  await uploadSheet(tabB, png, "new-b.png");
  await tabB.getByTestId("paper-scan-review-btn-new-b.png").click();
  await tabB.getByTestId("paper-review-confirm-btn").click();
  await expect(tabB.getByTestId("paper-exam-notice")).toContainText("Đã chấm SBD 000009");

  // Thẻ A bấm Xóa đề (khi vẫn thấy 0 bài) -> bị chặn, báo và nạp lại thành 1 bài
  await tabA.getByTestId("paper-exam-section").getByRole("button", { name: "Xóa đề" }).click();
  await tabA.locator(".ant-popover").getByRole("button", { name: "Xóa" }).click();

  await expect(tabA.getByTestId("paper-exam-notice")).toContainText("thay đổi ở nơi khác");
  await expect(tabA.getByTestId("paper-exam-section")).toContainText("3. Bảng điểm (1 bài)");
  expect((await readStoredExams(tabA))[0]?.results.some((r) => r.studentCode === "000009")).toBe(true);

  // Xóa đề lại lần sau (đã nạp bản mới) thì xóa được
  await tabA.getByTestId("paper-exam-section").getByRole("button", { name: "Xóa đề" }).click();
  await tabA.locator(".ant-popover").getByRole("button", { name: "Xóa" }).click();
  await expect(tabA.getByTestId("paper-exam-notice")).toContainText('Đã xóa đề phiếu giấy "Lớp A"');
  expect(await readStoredExams(tabA)).toHaveLength(0);

  await tabA.close();
  await tabB.close();
});

test("Xóa mã đề đã có bài chấm: cảnh báo kèm số bài, hủy không đổi gì", async ({ page }) => {
  await seedExams(page, [
    makeExam({
      id: "p1",
      title: "Lớp A",
      keys: [makeKey("107", "0,5")],
      results: [makeResult("000001"), makeResult("000002")],
    }),
  ]);
  await openPaper(page);

  await page.getByTestId("paper-exam-section").getByRole("button", { name: "Xóa mã đề" }).click();
  const pop = page.locator(".ant-popover");
  await expect(pop).toBeVisible();
  await expect(pop).toContainText("2 bài");

  // Bấm Hủy: mã đề và 2 bài chấm không đổi
  await pop.getByRole("button", { name: "Hủy" }).click();
  await expect(page.getByTestId("paper-variant-tab-107")).toBeVisible();
  const stored = await readStoredExams(page);
  expect(stored[0]?.keys).toHaveLength(1);
  expect(stored[0]?.results).toHaveLength(2);
});
