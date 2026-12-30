import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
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
    // Right-align if it fits, otherwise left-align; pick first valid contiguous placement.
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

async function openPaperExamSection(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();
  await page.getByText("Phiếu THPT & định kỳ (thử nghiệm)").click();
  await expect(page.getByTestId("paper-exam-section")).toBeVisible();
}

async function createExamWithTemplate(page: Page, title: string, templateId: number): Promise<void> {
  await page.getByTestId("paper-exam-create-btn").click();
  const dialog = page.getByRole("dialog", { name: "Tạo đề phiếu giấy (thử nghiệm)" });
  await dialog.getByTestId("paper-exam-title-input").fill(title);
  if (templateId !== 51) {
    await dialog.locator("#paper-exam-template-input").click();
    await page.locator(".ant-select-item-option").filter({ hasText: `Mẫu ${templateId}:` }).click();
  }
  await dialog.getByRole("button", { name: "Tạo đề" }).click();
  await expect(dialog).toBeHidden();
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
      // Center A4 aspect ratio inside 1512x2016 (white margin around it for marker detection).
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

async function enterAndSaveKey(
  page: Page,
  variantCode: string,
  key: { part1: AnswerLabel[]; part2: TrueFalse[][]; part3: string[] },
): Promise<void> {
  await page.getByTestId("paper-variant-input").fill(variantCode);
  await page.getByTestId("paper-variant-add-btn").click();
  await expect(page.getByText(`Đáp án mã đề ${variantCode}`, { exact: true })).toBeVisible();

  for (let i = 0; i < key.part1.length; i++) {
    const group = page
      .locator("div")
      .filter({ has: page.locator(`> span:text-is("Câu ${i + 1}:")`) })
      .filter({ hasText: "A" })
      .first();
    await group.getByText(key.part1[i]!, { exact: true }).click();
  }
  const labels = ["a", "b", "c", "d"];
  for (let q = 0; q < key.part2.length; q++) {
    const row = page
      .locator("div")
      .filter({ has: page.locator(`> span:text-is("Câu ${q + 1}:")`) })
      .filter({ hasText: "a)" })
      .first();
    for (let s = 0; s < 4; s++) {
      const cell = row.locator("div").filter({ has: page.locator(`> span:text-is("${labels[s]})")`) }).first();
      await cell.getByText(key.part2[q]![s] === "D" ? "Đ" : "S", { exact: true }).click();
    }
  }
  for (let i = 0; i < key.part3.length; i++) {
    await page.getByTestId(`key-p3-${i + 1}`).fill(key.part3[i]!);
  }
  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText(`Đã lưu đáp án mã đề ${variantCode}`);
}

async function scanConfirmAndAssertScore(
  page: Page,
  png: Buffer,
  fileName: string,
  expectedRow: [string, string, string, string, string, string, string],
): Promise<void> {
  await page.getByTestId("paper-scan-file-input").setInputFiles({
    name: fileName,
    mimeType: "image/png",
    buffer: png,
  });
  const scanItem = page.getByTestId(`paper-scan-item-${fileName}`);
  await expect(scanItem).toBeVisible();
  await expect(scanItem).toContainText("Đọc rõ");
  await expect(scanItem).toContainText(`SBD: ${expectedRow[0]}`);
  await expect(scanItem).toContainText(`Mã đề: ${expectedRow[1]}`);

  await page.getByTestId(`paper-scan-review-btn-${fileName}`).click();
  const reviewDialog = page.getByRole("dialog", { name: new RegExp(`Xác nhận phiếu: ${fileName}`) });
  await expect(reviewDialog.getByTestId("paper-review-sbd")).toHaveValue(expectedRow[0]);
  await expect(reviewDialog).toContainText("Các ô đều đọc rõ");
  await reviewDialog.getByTestId("paper-review-confirm-btn").click();
  await expect(reviewDialog).toBeHidden();

  const row = page.locator("table tbody tr").filter({ hasText: expectedRow[0] });
  await expect(row).toBeVisible();
  const cells = await row.locator("td").allInnerTexts();
  expect(cells.slice(0, 7)).toEqual(expectedRow);

  // Download CSV and verify UTF-8 BOM + exact header + exact scores.
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("paper-export-csv-btn").click();
  const download = await downloadPromise;
  const csvPath = await download.path();
  expect(csvPath).toBeTruthy();
  const raw = readFileSync(csvPath!, "utf8");
  expect(raw.charCodeAt(0)).toBe(0xfeff);
  const text = raw.slice(1).replace(/\r\n/g, "\n").trim();
  const lines = text.split("\n");
  const headerCells = lines[0]!.split(",").map((c: string) => c.replace(/^"|"$/g, ""));
  expect(headerCells).toEqual(["SBD", "Mã đề", "Phần I", "Phần II", "Phần III", "Tự luận", "Tổng"]);
  const csvCells = lines[1]!.split(",").map((c: string) => c.replace(/^"|"$/g, "").replace(/^'/, ""));
  expect(csvCells).toEqual(expectedRow);
}

test("Chấm điểm thật mẫu 51 (TOÁN): bảng điểm và CSV khớp từng phần tính tay", async ({ page }) => {
  await openPaperExamSection(page);
  await createExamWithTemplate(page, "Toán 51 chấm thật", 51);
  await enterAndSaveKey(page, "101", {
    part1: Array.from({ length: 12 }, () => "A" as AnswerLabel),
    part2: Array.from({ length: 4 }, () => ["D", "D", "D", "D"] as TrueFalse[]),
    part3: ["-1,5", "2024", "0,5", "12", "3,25", "7"],
  });
  const png = await renderFilledSheetPng(page, {
    templateId: 51,
    studentCode: "001209",
    variantCode: "101",
    // 10/12 right -> 2.5
    part1: ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A", "B", "B"],
    // Q1=4(1), Q2=3(0.5), Q3=2(0.25), Q4=1(0.1) -> 1.85
    part2: [
      ["D", "D", "D", "D"],
      ["D", "D", "D", "S"],
      ["D", "D", "S", "S"],
      ["D", "S", "S", "S"],
    ],
    // 4 right (incl "0,50" == "0,5"), 1 wrong, 1 blank -> 2
    part3: ["-1,5", "2024", "0,50", "13", "3,25", null],
  });
  await scanConfirmAndAssertScore(page, png, "toan-51.png", ["001209", "101", "2.5", "1.85", "2", "0", "6.35"]);
});

test("Chấm điểm thật mẫu 54 (định kỳ có tự luận): bảng điểm và CSV khớp từng phần tính tay", async ({ page }) => {
  await openPaperExamSection(page);
  await createExamWithTemplate(page, "Định kỳ 54 chấm thật", 54);
  await enterAndSaveKey(page, "204", {
    part1: Array.from({ length: 12 }, () => "C" as AnswerLabel),
    part2: [
      ["D", "S", "D", "S"],
      ["S", "S", "D", "D"],
    ],
    part3: ["-2", "1,5", "0,25", "9"],
  });
  const png = await renderFilledSheetPng(page, {
    templateId: 54,
    studentCode: "000042",
    variantCode: "204",
    // 8/12 right -> 2
    part1: ["C", "C", "C", "C", "C", "C", "C", "C", "A", "A", "A", "A"],
    // Q1=4(1), Q2=3(0.5) -> 1.5
    part2: [
      ["D", "S", "D", "S"],
      ["S", "S", "D", "S"],
    ],
    // 3/4 right -> 1.5
    part3: ["-2", "1,50", "0,25", "8"],
    // Essay 2.75
    essayPoints100: 275,
  });
  await scanConfirmAndAssertScore(page, png, "dinh-ky-54.png", ["000042", "204", "2", "1.5", "1.5", "2.75", "7.75"]);
});

test("Chấm điểm thật mẫu 56 (quy thang 10 làm tròn nửa lên): 110 thô -> 1.38", async ({ page }) => {
  await openPaperExamSection(page);
  await createExamWithTemplate(page, "Đúng Sai 56 chấm thật", 56);
  await enterAndSaveKey(page, "306", {
    part1: [],
    part2: Array.from({ length: 8 }, () => ["D", "D", "D", "D"] as TrueFalse[]),
    part3: [],
  });
  const png = await renderFilledSheetPng(page, {
    templateId: 56,
    studentCode: "009999",
    variantCode: "306",
    part1: [],
    // Q1=4(100), Q2=1(10), Q3..Q8=0 -> raw 110 -> floor((110*1000+400)/800) = 138 -> 1.38
    part2: [
      ["D", "D", "D", "D"],
      ["D", "S", "S", "S"],
      ["S", "S", "S", "S"],
      ["S", "S", "S", "S"],
      ["S", "S", "S", "S"],
      ["S", "S", "S", "S"],
      ["S", "S", "S", "S"],
      ["S", "S", "S", "S"],
    ],
    part3: [],
  });
  await scanConfirmAndAssertScore(page, png, "dung-sai-56.png", ["009999", "306", "0", "1.38", "0", "0", "1.38"]);
});
