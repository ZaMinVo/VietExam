import { expect, test } from "@playwright/test";

function paperCsv(name: string, rows: string[]) {
  return {
    name,
    mimeType: "text/csv",
    buffer: Buffer.from(rows.join("\n"), "utf8"),
  };
}

test.describe("ReportView: nhập CSV bài giấy sau khi tải lại trang (L1)", () => {
  test("trộn đề → tải lại trang → nhập CSV đúng hết vẫn chấm theo đề đã lưu được 10 điểm", async ({ page }) => {
    await page.goto("/");

    // 1. Nhập dữ liệu mẫu và trộn 1 mã đề (seed giay-1).
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập \d+ câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await page.locator("#mix-variant-count").fill("1");
    await page.locator("#mix-seed").fill("giay-1");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu.*giay-1/)).toBeVisible();

    // Đọc đáp án thật của mã đề 101 đã lưu trong IndexedDB để tạo CSV đúng hết.
    const answers = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const exams = await new Promise<Array<{ answer_key?: { variants?: Record<string, string[]> } }>>(
          (resolve, reject) => {
            const tx = db.transaction("exams", "readonly");
            const req = tx.objectStore("exams").getAll();
            req.onsuccess = () => resolve(req.result as Array<{ answer_key?: { variants?: Record<string, string[]> } }>);
            req.onerror = () => reject(req.error);
          },
        );
        return exams[0]?.answer_key?.variants?.["101"] ?? [];
      } finally {
        db.close();
      }
    });
    expect(answers.length).toBeGreaterThan(0);

    const cols = answers.map((_, i) => String(i + 1));
    const csvFile = paperCsv("bai-giay-dung-het.csv", [
      ["student_code", "variant_code", ...cols].join(","),
      ["HS-01", "101", ...answers].join(","),
    ]);

    // 2. Nhập CSV ngay sau khi trộn → đúng hết = số câu (10 điểm).
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
    await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
    await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();

    await page.locator("#paper-csv-input").setInputFiles(csvFile);
    await expect(page.getByTestId("report-output")).toBeVisible();
    const scoreBefore = await page
      .getByTestId("report-attempts-table")
      .locator("tbody tr", { hasText: "HS-01" })
      .locator("td")
      .nth(2)
      .innerText();
    expect(scoreBefore).toBe(String(answers.length));

    // 3. Tải lại trang → nhập lại đúng tệp CSV đó → phải vẫn chấm theo đề đã lưu và được 10 điểm.
    await page.reload();
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
    await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
    await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();

    await page.locator("#paper-csv-input").setInputFiles(csvFile);
    await expect(page.getByTestId("report-output")).toBeVisible();
    const scoreAfter = await page
      .getByTestId("report-attempts-table")
      .locator("tbody tr", { hasText: "HS-01" })
      .locator("td")
      .nth(2)
      .innerText();
    expect(scoreAfter).toBe(String(answers.length));
    await expect(page.locator(".filter-note").first()).not.toContainText("mã đề mặc định 101");
  });

  test("chưa trộn đề thì nhập CSV bài giấy vẫn dùng mã đề mặc định 101", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập \d+ câu/)).toBeVisible();
    await page.reload();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
    await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
    await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();
    await expect(page.locator(".filter-note").first()).toContainText(
      "Chưa trộn đề: đang đối chiếu với 1 mã đề mặc định 101",
    );

    const answers = await page.evaluate(async () => {
      const labels = "ABCDEF";
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const questions = await new Promise<Array<{ options: Array<{ id: string }>; correct: string[] }>>(
          (resolve, reject) => {
            const tx = db.transaction("bank_questions", "readonly");
            const req = tx.objectStore("bank_questions").getAll();
            req.onsuccess = () =>
              resolve(req.result as Array<{ options: Array<{ id: string }>; correct: string[] }>);
            req.onerror = () => reject(req.error);
          },
        );
        return questions.map((q) => {
          const idx = q.options.findIndex((o) => o.id === q.correct[0]);
          return idx >= 0 ? labels[idx]! : "A";
        });
      } finally {
        db.close();
      }
    });
    expect(answers.length).toBeGreaterThan(0);

    const cols = answers.map((_, i) => String(i + 1));
    await page.locator("#paper-csv-input").setInputFiles(
      paperCsv("bai-giay-mac-dinh-101.csv", [
        ["student_code", "variant_code", ...cols].join(","),
        ["HS-101", "101", ...answers].join(","),
      ]),
    );

    await expect(page.getByTestId("report-output")).toBeVisible();
    const score = await page
      .getByTestId("report-attempts-table")
      .locator("tbody tr", { hasText: "HS-101" })
      .locator("td")
      .nth(2)
      .innerText();
    expect(score).toBe(String(answers.length));
  });
});
