import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("màn báo cáo: nhập CSV bài giấy (dữ liệu ít), không cờ/NaN/gian lận, xuất CSV và HTML an toàn", async ({ page }) => {
  await page.goto("/");

  // 1. Nhập đề mẫu để có kho câu hỏi (11 câu hợp lệ).
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập \d+ câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

  // 2. Chuyển sang tab Báo cáo.
  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
  await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
  await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();

  // Đọc số câu hợp lệ từ mô tả mặc định ("gồm N câu").
  const noteText = await page.locator(".filter-note").first().innerText();
  const countMatch = noteText.match(/(\d+)\s+câu/);
  const totalQuestions = Number(countMatch?.[1] ?? 10);

  // 3. Tạo CSV bài giấy gồm 5 học sinh (dữ liệu ít < 20) + 1 dòng sai mã đề để kiểm tra cảnh báo.
  const cols = Array.from({ length: totalQuestions }, (_, i) => String(i + 1));
  const answersA = Array.from({ length: totalQuestions }, () => "A").join(",");
  const answersB = Array.from({ length: totalQuestions }, (_, i) => (i % 2 === 0 ? "A" : "B")).join(",");
  const csvContent = [
    ["student_code", "variant_code", ...cols].join(","),
    `HS-01,101,${answersA}`,
    `HS-02,101,${answersB}`,
    `HS-03,101,${answersA}`,
    `HS-04,101,${answersB}`,
    `HS-05,101,${answersA}`,
    `HS-BAD,999,${answersA}`,
  ].join("\n");

  await page.locator("#paper-csv-input").setInputFiles({
    name: "bai-giay-5hs.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csvContent, "utf8"),
  });

  // 4. Kiểm tra cảnh báo theo dòng (row 7 sai mã đề) và ghi chú bài giấy không có thời gian.
  await expect(page.getByTestId("paper-warnings-card")).toBeVisible();
  await expect(page.getByTestId("paper-warnings-card")).toContainText("row 7");
  await expect(page.getByTestId("no-timing-note")).toContainText("không có dữ liệu thời gian");

  // 5. Kiểm tra bảng câu hỏi và bảng học sinh: đủ 5 HS, dữ liệu ít không gắn cờ, không NaN, không "gian lận".
  await expect(page.getByTestId("report-items-table").locator("tbody tr")).toHaveCount(totalQuestions);
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(5);
  await expect(page.getByTestId("report-attempts-table")).toContainText("HS-01");
  await expect(page.getByTestId("report-attempts-table")).not.toContainText("HS-BAD");

  const mainText = await page.locator("#main-content").innerText();
  expect(mainText).not.toContain("NaN");
  expect(mainText.toLowerCase()).not.toContain("gian lận");
  // Dữ liệu < 20 HS → mọi câu phải hiện "không đủ dữ liệu" ở p và không có cờ.
  expect(mainText).toContain("không đủ dữ liệu");

  // 6. Xuất CSV theo câu.
  const [itemsDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất CSV (theo câu)" }).click(),
  ]);
  expect(itemsDownload.suggestedFilename()).toBe("vietexam-bao-cao-theo-cau.csv");
  const itemsCsv = await readFile((await itemsDownload.path())!, "utf8");
  expect(itemsCsv.charCodeAt(0)).toBe(0xfeff);
  expect(itemsCsv).not.toContain("NaN");
  expect(itemsCsv.toLowerCase()).not.toContain("gian lận");

  // 7. Xuất CSV theo học sinh.
  const [attemptsDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất CSV (theo học sinh)" }).click(),
  ]);
  expect(attemptsDownload.suggestedFilename()).toBe("vietexam-bao-cao-theo-hoc-sinh.csv");
  const attemptsCsv = await readFile((await attemptsDownload.path())!, "utf8");
  expect(attemptsCsv).toContain("student_code");
  expect(attemptsCsv).not.toContain("attempt_id");
  expect(attemptsCsv).toContain("không có dữ liệu thời gian");
  expect(attemptsCsv).not.toContain("NaN");

  // 8. Xuất HTML tự chứa.
  const [htmlDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Xuất HTML" }).click(),
  ]);
  expect(htmlDownload.suggestedFilename()).toBe("vietexam-bao-cao.html");
  const htmlText = await readFile((await htmlDownload.path())!, "utf8");
  expect(htmlText).toContain("<!doctype html>");
  expect(htmlText).not.toContain("NaN");
  expect(htmlText.toLowerCase()).not.toContain("gian lận");
  expect(htmlText.toLowerCase()).toContain("cần xem lại");
  expect(htmlText.toLowerCase()).toContain("không có dữ liệu thời gian");

  // 9. Kiểm tra không tràn ngang toàn trang trên màn hình nhỏ.
  await page.setViewportSize({ width: 390, height: 844 });
  const hasPageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(hasPageOverflow).toBe(false);
});

const paperCsv = (name: string, rows: string[]) => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(rows.join("\n"), "utf8"),
});

test("báo cáo: tệp bài giấy bị từ chối phải nói rõ là không tạo được, không bảo chọn tệp lần nữa", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập \d+ câu/)).toBeVisible();
  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
  await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
  await page.locator("#paper-csv-input").setInputFiles(paperCsv("thieu-cot.csv", ["student_code,variant_code,1,2", "HS-01,101,A,A"]));

  await expect(page.getByTestId("paper-warnings-card")).toContainText("Dòng đầu phải có các cột");
  const empty = page.getByTestId("report-empty");
  await expect(empty).toContainText("Không tạo được báo cáo từ thieu-cot.csv");
  await expect(empty).not.toContainText("Hãy chọn tệp CSV");
});

test("báo cáo bài giấy còn nguyên sau khi đổi tab và sau khi trộn đề mới (giữ ảnh chụp đáp án lúc nhập)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập \d+ câu/)).toBeVisible();
  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
  await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
  const count = Number((await page.locator(".filter-note").first().innerText()).match(/(\d+)\s+câu/)![1]);
  const cols = Array.from({ length: count }, (_, i) => String(i + 1));
  await page.locator("#paper-csv-input").setInputFiles(
    paperCsv("lop.csv", [["student_code", "variant_code", ...cols].join(","), ["HS-01", "101", ...cols.map(() => "A")].join(",")]),
  );
  await expect(page.getByTestId("report-output")).toBeVisible();
  const scoreBefore = await page.getByTestId("report-attempts-table").locator("tbody tr", { hasText: "HS-01" }).locator("td").nth(2).innerText();

  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Kho đề/ }).click();
  await expect(page.getByRole("heading", { name: "Kho câu hỏi" })).toBeVisible();
  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
  await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
  await expect(page.getByTestId("report-attempts-table")).toContainText("HS-01");
  await expect(page.getByTestId("paper-warnings-card")).toBeVisible();

  // ADR 0008: bài giấy mang theo ảnh chụp đáp án lúc nhập, nên trộn đề mới không làm mất báo cáo hay đổi điểm.
  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByTestId("mix-result")).toBeVisible();
  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
  await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
  await expect(page.getByTestId("report-output")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table")).toContainText("HS-01");
  const scoreAfter = await page.getByTestId("report-attempts-table").locator("tbody tr", { hasText: "HS-01" }).locator("td").nth(2).innerText();
  expect(scoreAfter).toBe(scoreBefore);
});
