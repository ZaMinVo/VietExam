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
    await page.getByText("Số khác", { exact: true }).click();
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

  test("trộn đề → Thay cả kho bằng bộ câu khác → nhập CSV bài giấy vẫn chấm theo mã đề mặc định 101 được 10 điểm", async ({ page }) => {
    await page.goto("/");

    // 1. Nhập dữ liệu mẫu và trộn 1 mã đề (seed giay-1).
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập \d+ câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await page.getByText("Số khác", { exact: true }).click();
    await page.locator("#mix-variant-count").fill("1");
    await page.locator("#mix-seed").fill("giay-1");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu.*giay-1/)).toBeVisible();

    // 2. Kho đề → Tải đề lên → Thay cả kho bằng 10 câu khác (đáp án đều A).
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Kho đề/ }).click();
    await page.getByRole("navigation", { name: "Mục con của Kho đề" }).getByRole("button", { name: "Tải đề lên" }).click();
    await page.getByLabel("Thay cả kho").check();

    const bankRows = ["question,A,B,C,D,answer"];
    for (let i = 1; i <= 10; i++) {
      bankRows.push(`Câu mới ${i} khác hoàn toàn,Đúng ${i},Sai B${i},Sai C${i},Sai D${i},A`);
    }
    await page.locator("#file-upload").setInputFiles(paperCsv("kho-moi-10-cau.csv", bankRows));
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

    // 3. Thi giấy → Báo cáo bài giấy → nhập CSV mã 101 toàn A → phải được 10 điểm và báo "Chưa trộn đề".
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
    await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
    await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();
    await expect(page.locator(".filter-note").first()).toContainText("Chưa trộn đề");

    const cols = Array.from({ length: 10 }, (_, i) => String(i + 1));
    await page.locator("#paper-csv-input").setInputFiles(
      paperCsv("bai-giay-kho-moi.csv", [
        ["student_code", "variant_code", ...cols].join(","),
        ["HS-NEW", "101", ...Array(10).fill("A")].join(","),
      ]),
    );
    await expect(page.getByTestId("report-output")).toBeVisible();
    const score = await page
      .getByTestId("report-attempts-table")
      .locator("tbody tr", { hasText: "HS-NEW" })
      .locator("td")
      .nth(2)
      .innerText();
    expect(score).toBe("10");
  });

  test("2 đề đã lưu: tải lại trang rồi nhập CSV có mã đề chỉ thuộc đề cũ hơn vẫn chấm đúng đề cũ", async ({ page }) => {
    await page.goto("/");

    // 1. Nhập dữ liệu mẫu, trộn đề 1 gồm 2 mã đề (101, 102) với seed giay-cu.
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập \d+ câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await page.getByText("2", { exact: true }).click();
    await page.locator("#mix-seed").fill("giay-cu");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu.*giay-cu/)).toBeVisible();

    // 2. Trộn đề 2 (mới hơn) chỉ gồm 1 mã đề (101) với seed giay-moi.
    await page.getByText("Số khác", { exact: true }).click();
    await page.locator("#mix-variant-count").fill("1");
    await page.locator("#mix-seed").fill("giay-moi");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu.*giay-moi/)).toBeVisible();

    // Đọc đáp án mã đề 102 của đề cũ (giay-cu) từ IndexedDB.
    const answers102 = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const exams = await new Promise<
          Array<{ title: string; answer_key?: { variants?: Record<string, string[]> } }>
        >((resolve, reject) => {
          const tx = db.transaction("exams", "readonly");
          const req = tx.objectStore("exams").getAll();
          req.onsuccess = () =>
            resolve(
              req.result as Array<{ title: string; answer_key?: { variants?: Record<string, string[]> } }>,
            );
          req.onerror = () => reject(req.error);
        });
        return exams.find((e) => e.title.includes("giay-cu"))?.answer_key?.variants?.["102"] ?? [];
      } finally {
        db.close();
      }
    });
    expect(answers102.length).toBeGreaterThan(0);

    // 3. Tải lại trang → nhập CSV có mã đề 102 đúng hết → phải tự chọn đề cũ (giay-cu) và chấm 10 điểm.
    await page.reload();
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
    await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
    await expect(page.getByRole("heading", { name: "Báo cáo phân tích" })).toBeVisible();

    const cols = answers102.map((_, i) => String(i + 1));
    await page.locator("#paper-csv-input").setInputFiles(
      paperCsv("bai-giay-ma-102.csv", [
        ["student_code", "variant_code", ...cols].join(","),
        ["HS-102", "102", ...answers102].join(","),
      ]),
    );
    await expect(page.getByTestId("report-output")).toBeVisible();
    const score = await page
      .getByTestId("report-attempts-table")
      .locator("tbody tr", { hasText: "HS-102" })
      .locator("td")
      .nth(2)
      .innerText();
    expect(score).toBe(String(answers102.length));
    await expect(page.locator(".filter-note").first()).toContainText("giay-cu");
  });
});
