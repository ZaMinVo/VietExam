import { expect, test, type Page } from "@playwright/test";

async function openPaperExamSection(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();
  await page.getByText("Phiếu THPT & định kỳ (thử nghiệm)").click();
  await expect(page.getByTestId("paper-exam-section")).toBeVisible();
  await expect(page.getByTestId("paper-exam-experimental-alert")).toContainText("thử nghiệm");
}

async function generateTemplateSheetPng(page: Page, templateId: number): Promise<Buffer> {
  await page.getByTestId("omr-open-print-btn").click();
  const dialog = page.getByRole("dialog", { name: "In phiếu trả lời A4" });
  await expect(dialog).toBeVisible();
  await dialog.locator("#ve-omr-template-select").click();
  await page.locator(".ant-select-item-option").filter({ hasText: `Mẫu ${templateId} (` }).click();
  const preview = dialog.getByTestId("omr-sheet-preview");
  await expect(preview).toHaveAttribute("data-template-id", String(templateId));
  const svgMarkup = await preview.innerHTML();
  await dialog.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(dialog).toBeHidden();

  const base64 = await page.evaluate(async (svg) => {
    const width = 1050;
    const height = 1485;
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
      ctx.drawImage(img, 0, 0, width, height);
    } finally {
      URL.revokeObjectURL(url);
    }
    const dataUrl = canvas.toDataURL("image/png");
    const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
    const bytes = new Array<number>(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }, svgMarkup);
  return Buffer.from(new Uint8Array(base64));
}

async function createTemplate51ExamAndFillVariant101(page: Page, skipPart2Q2c = false): Promise<void> {
  await page.getByTestId("paper-exam-create-btn").click();
  const createDialog = page.getByRole("dialog", { name: "Tạo đề phiếu giấy (thử nghiệm)" });
  await createDialog.getByTestId("paper-exam-title-input").fill("Kiểm tra Toán GK1");
  // Mẫu 51 là mặc định
  await createDialog.getByRole("button", { name: "Tạo đề" }).click();
  await expect(createDialog).toBeHidden();

  // Thêm mã đề 101
  await page.getByTestId("paper-variant-input").fill("101");
  await page.getByTestId("paper-variant-add-btn").click();
  await expect(page.getByText("Đáp án mã đề 101", { exact: true })).toBeVisible();

  // Phần I: 12 câu chọn A
  for (let i = 1; i <= 12; i++) {
    const group = page.locator("div").filter({ has: page.locator(`> span:text-is("Câu ${i}:")`) }).first();
    await group.getByText("A", { exact: true }).click();
  }

  // Phần II: 4 câu × 4 ý (Đ)
  for (let q = 1; q <= 4; q++) {
    const row = page.locator("div").filter({ has: page.locator(`> span:text-is("Câu ${q}:")`) }).filter({ hasText: "a)" }).first();
    const labels = ["a", "b", "c", "d"];
    for (const lbl of labels) {
      if (skipPart2Q2c && q === 2 && lbl === "c") continue;
      const cell = row.locator("div").filter({ has: page.locator(`> span:text-is("${lbl})")`) }).first();
      await cell.getByText("Đ", { exact: true }).click();
    }
  }

  // Phần III: 6 câu nhập số hợp lệ vừa 4 cột
  const shortAnswers = ["-1,5", "2024", "0,5", "12", "3,25", "7"];
  for (let i = 1; i <= 6; i++) {
    await page.getByTestId(`key-p3-${i}`).fill(shortAnswers[i - 1]!);
  }
}

test("Scenario: Chọn mẫu Toán (mẫu 51 có 9 ô viết tay và nhãn thử nghiệm)", async ({ page }) => {
  await openPaperExamSection(page);

  await page.getByTestId("omr-open-print-btn").click();
  const dialog = page.getByRole("dialog", { name: "In phiếu trả lời A4" });
  await expect(dialog).toBeVisible();
  await dialog.locator("#ve-omr-template-select").click();
  await page.locator(".ant-select-item-option").filter({ hasText: "Mẫu 51 (" }).click();

  const preview = dialog.getByTestId("omr-sheet-preview");
  await expect(preview).toHaveAttribute("data-template-id", "51");
  await expect(dialog.getByTestId("omr-template-summary")).toContainText("Thử nghiệm");
  await expect(dialog.getByTestId("omr-template-summary")).toContainText("ô viết tay");

  // Đảm bảo có đúng 9 ô viết tay (6 SBD + 3 mã đề)
  const writeBoxCount = await preview.locator('rect[data-box="write"]').count();
  expect(writeBoxCount).toBe(9);
});

test("Scenario: Thiếu một ý, đáp án ngắn không vừa 4 cột (10000), và trùng mã đề", async ({ page }) => {
  await openPaperExamSection(page);
  await createTemplate51ExamAndFillVariant101(page, true);

  // Bấm lưu khi thiếu Phần II câu 2 ý c
  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-key-errors")).toBeVisible();
  await expect(page.getByTestId("paper-key-errors")).toContainText("Phần II câu 2 ý c");

  // Nhập "10000" vào Phần III câu 1 -> phải báo không vừa 4 cột
  await page.getByTestId("key-p3-1").fill("10000");
  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-key-errors")).toContainText("Phần III câu 1");
  await expect(page.getByTestId("paper-key-errors")).toContainText("10000");
  await expect(page.getByTestId("paper-key-errors")).toContainText("4 cột");

  // Điền đủ ý c câu 2 và sửa câu 1 thành "-1,5" -> lưu thành công
  const row2 = page.locator("div").filter({ has: page.locator('> span:text-is("Câu 2:")') }).filter({ hasText: "a)" }).first();
  const cellC = row2.locator("div").filter({ has: page.locator('> span:text-is("c)")') }).first();
  await cellC.getByText("Đ", { exact: true }).click();
  await page.getByTestId("key-p3-1").fill("-1,5");
  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã lưu đáp án mã đề 101");

  // Scenario: Trùng mã đề
  await page.getByTestId("paper-variant-input").fill("101");
  await page.getByTestId("paper-variant-add-btn").click();
  await expect(page.getByTestId("paper-variant-error")).toContainText("Mã đề 101 đã có");
});

test("Scenario: Sai mẫu, Quét lại cùng SBD, Sao lưu hiển thị số đề phiếu giấy, và Xóa dữ liệu lớp", async ({ page }) => {
  await openPaperExamSection(page);

  const sheet51Png = await generateTemplateSheetPng(page, 51);
  const sheet52Png = await generateTemplateSheetPng(page, 52);

  await createTemplate51ExamAndFillVariant101(page, false);
  await page.getByTestId("paper-key-save-btn").click();
  await expect(page.getByTestId("paper-exam-notice")).toContainText("Đã lưu đáp án mã đề 101");

  // Scenario: Sai mẫu (đề mẫu 51 nhưng quét mẫu 52)
  await page.getByTestId("paper-scan-file-input").setInputFiles({
    name: "mau-52.png",
    mimeType: "image/png",
    buffer: sheet52Png,
  });
  const wrongItem = page.getByTestId("paper-scan-item-mau-52.png");
  await expect(wrongItem).toBeVisible();
  await expect(wrongItem).toContainText("Sai mẫu phiếu");
  await expect(wrongItem).toContainText("mẫu 51");
  await expect(wrongItem).toContainText("mẫu 52");

  // Quét phiếu mẫu 51 lần 1, xác nhận SBD 001209 & mã đề 101
  await page.getByTestId("paper-scan-file-input").setInputFiles({
    name: "phieu-lan-1.png",
    mimeType: "image/png",
    buffer: sheet51Png,
  });
  await expect(page.getByTestId("paper-scan-review-btn-phieu-lan-1.png")).toBeVisible();
  await page.getByTestId("paper-scan-review-btn-phieu-lan-1.png").click();
  const reviewDialog = page.getByRole("dialog", { name: /Xác nhận phiếu: phieu-lan-1\.png/ });
  await reviewDialog.getByTestId("paper-review-sbd").fill("001209");
  await reviewDialog.locator("#paper-review-variant").click();
  await page.locator(".ant-select-item-option").filter({ hasText: "101" }).click();
  await reviewDialog.getByTestId("paper-review-confirm-btn").click();
  await expect(reviewDialog).toBeHidden();
  await expect(page.getByTestId("paper-exam-section")).toContainText("3. Bảng điểm (1 bài)");
  await expect(page.getByTestId("paper-exam-section")).toContainText("001209");

  // Scenario: Quét lại cùng SBD 001209 -> phải hỏi trước khi thay kết quả cũ
  await page.getByTestId("paper-scan-file-input").setInputFiles({
    name: "phieu-lan-2.png",
    mimeType: "image/png",
    buffer: sheet51Png,
  });
  await expect(page.getByTestId("paper-scan-review-btn-phieu-lan-2.png")).toBeVisible();
  await page.getByTestId("paper-scan-review-btn-phieu-lan-2.png").click();
  const reviewDialog2 = page.getByRole("dialog", { name: /Xác nhận phiếu: phieu-lan-2\.png/ });
  await reviewDialog2.getByTestId("paper-review-sbd").fill("001209");
  await reviewDialog2.locator("#paper-review-variant").click();
  await page.locator(".ant-select-item-option").filter({ hasText: "101" }).click();
  await reviewDialog2.getByTestId("paper-review-confirm-btn").click();

  const dupDialog = page.getByRole("dialog", { name: "SBD đã có kết quả" });
  await expect(dupDialog).toBeVisible();
  await dupDialog.getByTestId("paper-duplicate-replace-btn").click();
  await expect(dupDialog).toBeHidden();
  await expect(page.getByTestId("paper-exam-section")).toContainText("3. Bảng điểm (1 bài)");

  // Hộp "Xóa dữ liệu lớp" nói rõ xóa điểm thi giấy, giữ đề và đáp án
  await expect(page.getByTestId("class-data-card")).toContainText("điểm thi giấy");
  await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  const clearDialog = page.getByTestId("clear-class-dialog");
  await expect(clearDialog).toContainText("điểm thi giấy");
  await expect(clearDialog).toContainText("đề và đáp án đã lưu sẽ được giữ nguyên");
  await clearDialog.getByRole("button", { name: "Hủy" }).click();

  // Sao lưu & Khôi phục hiện số đề phiếu giấy (summary.paperExams)
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const backupDialog = page.getByRole("dialog", { name: "Sao lưu & Khôi phục dữ liệu" });
  await expect(backupDialog).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await backupDialog.getByRole("button", { name: "Tải tệp sao lưu (.vietexam)" }).click();
  const download = await downloadPromise;
  const savedPath = await download.path();
  expect(savedPath).toBeTruthy();

  await backupDialog.locator("#backup-file-upload").setInputFiles(savedPath!);
  await expect(backupDialog.getByTestId("backup-preview")).toContainText("Số đề phiếu giấy: 1");
});
