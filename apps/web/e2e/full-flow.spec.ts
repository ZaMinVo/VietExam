// Plan 1.7: nhập (CSV, .docx) → duyệt trùng → tìm → trộn → tải file, toàn bộ khi đã tắt mạng sau lần tải trang.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { strToU8, zipSync } from "fflate";

interface Sample {
  stem: string;
  options: [string, string, string, string];
  correct: 0 | 1 | 2 | 3;
}

// Tự soạn. Câu cuối là bản đảo phương án của câu đầu.
const SAMPLES: Sample[] = [
  { stem: "Đơn vị đo cường độ dòng điện trong hệ đo lường quốc tế là gì?", options: ["Ampe", "Vôn", "Oát", "Ôm"], correct: 0 },
  { stem: "Khí nào sau đây chiếm tỉ lệ thể tích lớn nhất trong không khí khô?", options: ["Oxi", "Nitơ", "Agon", "Hiđro"], correct: 1 },
  { stem: "Vị vua nào đã quyết định dời đô từ Hoa Lư về thành Đại La?", options: ["Lê Đại Hành", "Trần Thái Tông", "Lý Thái Tổ", "Lý Thánh Tông"], correct: 2 },
  { stem: "Đơn vị đo cường độ dòng điện trong hệ đo lường quốc tế là gì?", options: ["Ôm", "Oát", "Vôn", "Ampe"], correct: 3 },
];
const KEPT = SAMPLES.slice(0, 3);
const LETTERS = ["A", "B", "C", "D"] as const;

function csvFile() {
  const rows = SAMPLES.map((s) => [s.stem, ...s.options, LETTERS[s.correct]].map((c) => `"${c}"`).join(","));
  return { name: "full-flow.csv", mimeType: "text/csv", buffer: Buffer.from(["question,A,B,C,D,answer", ...rows].join("\r\n"), "utf8") };
}

function docxFile() {
  const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
  const body = SAMPLES.map(
    (s, i) =>
      p(`Câu ${i + 1}. ${s.stem}`) +
      s.options
        .map((o, j) =>
          j === s.correct
            ? `<w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>${LETTERS[j]}</w:t></w:r><w:r><w:t xml:space="preserve">. ${o}</w:t></w:r></w:p>`
            : p(`${LETTERS[j]}. ${o}`),
        )
        .join(""),
  ).join("");
  const zipped = zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    ),
  });
  return {
    name: "full-flow.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(zipped),
  };
}

/** RFC 4180 tối giản cho tệp mà mọi ô đều được bọc nháy. */
const parseCsv = (text: string): string[][] =>
  text
    .trimEnd()
    .split("\r\n")
    .map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"')));

const nav = (page: Page, name: RegExp) => page.getByRole("navigation").getByRole("button", { name }).click();

for (const [format, makeFile] of [["CSV", csvFile], [".docx", docxFile]] as const) {
  test(`đủ luồng ${format} khi mất mạng: nhập → duyệt trùng → tìm → trộn → tải file`, async ({ page, context, baseURL }) => {
    const external: string[] = [];
    const errors: string[] = [];
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (url.protocol.startsWith("http") && url.origin !== new URL(baseURL!).origin) external.push(r.url());
    });
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
      }
    });
    await context.setOffline(true);

    await page.locator("#file-upload").setInputFiles(makeFile());
    await expect(page.getByText(`Đã nhập 4 câu từ full-flow.${format === "CSV" ? "csv" : "docx"}`)).toBeVisible();

    await nav(page, /^Câu bị trùng/);
    const pair = page.getByTestId("duplicate-pair");
    await expect(pair).toHaveCount(1);
    await expect(pair.locator('[data-distance="0"]')).toContainText("Giống hệt (0)");
    // Cặp được xếp theo id (băm nội dung) nên chọn bỏ đúng bản đảo phương án, dù nó nằm bên A hay B.
    const sideA = await pair.locator(".dup-side").first().locator("li").first().textContent();
    await pair.getByRole("button", { name: sideA?.startsWith("A. Ôm") ? "Bỏ câu A" : "Bỏ câu B" }).click();
    await expect(pair).toHaveCount(0);

    await nav(page, /^Kho câu hỏi/);
    await expect(page.getByText("3 câu", { exact: true })).toBeVisible();
    await page.getByLabel("Tìm câu hỏi").fill("dời đô");
    await expect(page.getByText("(đang hiện 1 câu)")).toBeVisible();
    await expect(page.getByText(KEPT[2]!.stem)).toBeVisible();

    await nav(page, /^Trộn đề/);
    await page.getByLabel("Số mã đề").fill("2");
    await page.getByLabel("Seed tất định").fill("full-flow");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    const result = page.getByTestId("mix-result");

    for (const [index, code] of ["101", "102"].entries()) {
      // Đáp án chỉ hiện trên màn hình: cột 5 của bảng theo thứ tự vị trí.
      const key = await result.locator("table").nth(index).locator("tbody tr td:nth-child(5)").allTextContents();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        result.getByRole("button", { name: `Xuất CSV mã ${code}` }).click(),
      ]);
      expect(download.suggestedFilename()).toBe(`vietexam-ma-de-${code}.csv`);
      const content = await readFile(await download.path(), "utf8");
      expect(content.startsWith("\uFEFF")).toBe(true);

      const [header, ...rows] = parseCsv(content.slice(1));
      expect(header).toEqual(["variant_code", "position", "question", "A", "B", "C", "D"]);
      expect(rows.map((r) => r[2]).sort()).toEqual(KEPT.map((s) => s.stem).sort());
      expect(key).toHaveLength(rows.length);
      rows.forEach((row, i) => {
        const sample = KEPT.find((s) => s.stem === row[2])!;
        expect(row.slice(0, 2)).toEqual([code, String(i + 1)]);
        expect(row.slice(3).sort()).toEqual([...sample.options].sort());
        // Đáp án trên màn hình phải trỏ đúng phương án trong tệp tải về.
        expect(row[3 + LETTERS.indexOf(key[i] as (typeof LETTERS)[number])]).toBe(sample.options[sample.correct]);
      });
    }

    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("sửa 5 lỗi luồng giáo viên: giữ cả hai bền, giữ kết quả trộn khi đổi tab, gộp/thay tệp 2, tải bảng đáp án & xuất .docx", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("#file-upload").setInputFiles(csvFile());
  await expect(page.getByText("Đã nhập 4 câu từ full-flow.csv")).toBeVisible();

  // 1. "Giữ cả hai" lưu bền qua đổi tab và tải lại trang
  await nav(page, /^Câu bị trùng/);
  const pair = page.getByTestId("duplicate-pair");
  await expect(pair).toHaveCount(1);
  await pair.getByRole("button", { name: "Giữ cả hai" }).click();
  await expect(pair.getByText("Giữ cả hai").first()).toBeVisible();
  await nav(page, /^Kho câu hỏi/);
  await nav(page, /^Câu bị trùng/);
  await expect(page.getByTestId("duplicate-pair").getByRole("button", { name: "Giữ cả hai" })).toBeDisabled();
  await page.reload();
  await nav(page, /^Câu bị trùng/);
  await expect(page.getByTestId("duplicate-pair").getByRole("button", { name: "Giữ cả hai" })).toBeDisabled();

  // 2. Đổi tab không làm mất kết quả trộn và bảng đáp án
  await nav(page, /^Trộn đề/);
  await page.getByLabel("Số mã đề").fill("2");
  await page.getByLabel("Seed tất định").fill("persist-mix-seed");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  const mixResult = page.getByTestId("mix-result");
  await expect(mixResult).toBeVisible();
  const mixText = await mixResult.textContent();
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Tải đề lên/ }).click();
  await expect(page.getByRole("heading", { name: "Kho câu hỏi" })).toBeVisible();
  await nav(page, /^Trộn đề/);
  await expect(page.getByTestId("mix-result")).toHaveText(mixText ?? "");

  // 4. Tải bảng đáp án (.docx)
  const [answerDownload] = await Promise.all([
    page.waitForEvent("download"),
    mixResult.getByRole("button", { name: "Tải bảng đáp án (.docx)" }).click(),
  ]);
  expect(answerDownload.suggestedFilename()).toMatch(/^vietexam-dap-an-.*\.docx$/);
  const answerBytes = await readFile(await answerDownload.path());
  expect(answerBytes.byteLength).toBeGreaterThan(100);

  // 5. Xuất đề .docx mã 101
  const [docxDownload] = await Promise.all([
    page.waitForEvent("download"),
    mixResult.getByRole("button", { name: "Xuất .docx mã 101" }).click(),
  ]);
  expect(docxDownload.suggestedFilename()).toBe("vietexam-ma-de-101.docx");
  const docxBytes = await readFile(await docxDownload.path());
  expect(docxBytes.byteLength).toBeGreaterThan(100);

  // 3. Nhập tệp thứ hai: mặc định "Gộp vào kho"
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Tải đề lên/ }).click();
  await page.getByRole("navigation", { name: "Mục của bước hiện tại" }).getByRole("button", { name: "Tải đề lên" }).click();
  await expect(page.getByRole("radio", { name: /Gộp vào kho/ })).toBeChecked();
  const extraCsv = {
    name: "extra.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      ["question,A,B,C,D,answer", '"Thủ đô của Việt Nam là thành phố nào?","Hà Nội","Huế","Đà Nẵng","Cần Thơ",A'].join(
        "\r\n",
      ),
      "utf8",
    ),
  };
  await page.locator("#file-upload").setInputFiles(extraCsv);
  await expect(page.getByText(/Đã gộp 1 câu mới từ extra\.csv/)).toBeVisible();
  await nav(page, /^Kho câu hỏi/);
  await expect(page.getByText("5 câu", { exact: true })).toBeVisible();
});
