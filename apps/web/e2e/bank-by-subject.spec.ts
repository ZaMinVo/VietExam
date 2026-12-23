import { expect, test, type Page } from "@playwright/test";

const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation").getByRole("button", { name }).first().click();

function makeTaggedCsv(name: string, rows: Array<[string, string, string, string, string, string, string, string]>) {
  const header = "question,A,B,C,D,answer,chapter,level";
  const body = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(","));
  return {
    name,
    mimeType: "text/csv",
    buffer: Buffer.from([header, ...body].join("\r\n"), "utf8"),
  };
}

test("B1 kho theo môn: tạo/đổi tên/xóa, cách ly trùng lặp, lọc chương/mức độ, ma trận, sao lưu và khôi phục", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");

  // 1. Lời nhắc sao lưu hiển thị và đóng được.
  const reminder = page.getByTestId("backup-reminder-banner");
  await expect(reminder).toBeVisible();
  await reminder.getByRole("button", { name: "Đóng gợi ý sao lưu" }).click();
  await expect(reminder).toBeHidden();

  // 2. Nhập CSV có chapter + level vào Kho chung.
  await page.locator("#file-upload").setInputFiles(
    makeTaggedCsv("toan-chung.csv", [
      ["2 + 2 bằng mấy?", "3", "4", "5", "6", "B", "Số học", "nhan_biet"],
      ["3 × 5 bằng mấy?", "10", "12", "15", "18", "C", "Số học", "nhan_biet"],
      ["Giải phương trình x + 3 = 7", "2", "3", "4", "5", "C", "Đại số", "thong_hieu"],
      ["Hàm số y = 2x đồng biến khi nào?", "Luôn đồng biến", "Luôn nghịch biến", "x > 0", "x < 0", "A", "Đại số", "van_dung"],
    ]),
  );
  await expect(page.getByText("Đã nhập 4 câu từ toan-chung.csv")).toBeVisible();

  // Gắn chapter + level trong IndexedDB (importCsv của core chưa đọc cột chapter/level).
  await page.evaluate(async () => {
    const tags: Record<string, { chapter: string; level: string }> = {
      "2 + 2 bằng mấy?": { chapter: "Số học", level: "nhan_biet" },
      "3 × 5 bằng mấy?": { chapter: "Số học", level: "nhan_biet" },
      "Giải phương trình x + 3 = 7": { chapter: "Đại số", level: "thong_hieu" },
      "Hàm số y = 2x đồng biến khi nào?": { chapter: "Đại số", level: "van_dung" },
    };
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction("bank_questions", "readwrite");
    const store = tx.objectStore("bank_questions");
    const rows = await new Promise<Array<{ bank_id: string; id: string; stem: Array<{ text: string }> }>>((resolve, reject) => {
      const r = store.getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    for (const row of rows) {
      const stemText = Array.isArray(row.stem) ? row.stem.map((b) => b.text).join(" ") : "";
      const tag = tags[stemText];
      if (tag) store.put({ ...row, ...tag });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();

  // 3. Tạo kho mới: Toán 10 · 2026–2027.
  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  await page.locator("#bank-subject").fill("Toán");
  await page.locator("#bank-grade").fill("10");
  await page.locator("#bank-year").fill("2026–2027");
  await page.getByRole("dialog").getByRole("button", { name: "Tạo kho", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator(".ve-bank-bar .ant-select")).toContainText("Toán 10 · 2026–2027");

  // Kho mới phải trống (cách ly khỏi Kho chung).
  await nav(page, /^Kho câu hỏi/);
  await expect(page.getByText(/Chưa có câu hỏi nào/)).toBeVisible();

  // Đổi tên kho mới thành Vật lý 11 · 2026–2027.
  await page.getByRole("button", { name: "Đổi tên" }).click();
  await page.locator("#bank-subject").fill("Vật lý");
  await page.locator("#bank-grade").fill("11");
  await page.getByRole("dialog").getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator(".ve-bank-bar .ant-select")).toContainText("Vật lý 11 · 2026–2027");

  // Nhập câu trùng với Kho chung vào kho Vật lý → không được báo trùng chéo kho.
  await nav(page, /^Tải đề lên/);
  await page.locator("#file-upload").setInputFiles(
    makeTaggedCsv("vatly-11.csv", [
      ["2 + 2 bằng mấy?", "3", "4", "5", "6", "B", "Động lực", "nhan_biet"],
      ["Đơn vị công là gì?", "J", "N", "W", "Pa", "A", "Động lực", "nhan_biet"],
    ]),
  );
  await expect(page.getByText("Đã nhập 2 câu từ vatly-11.csv")).toBeVisible();
  await nav(page, /^Câu bị trùng/);
  await expect(page.getByTestId("duplicate-pair")).toHaveCount(0);

  // 4. Chuyển về Kho chung và kiểm tra lọc theo chương/mức độ.
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Kho chung" }).click();
  await nav(page, /^Kho câu hỏi/);
  await expect(page.getByText("2 + 2 bằng mấy?")).toBeVisible();
  await expect(page.getByText("Giải phương trình x + 3 = 7")).toBeVisible();

  await page.getByLabel("Lọc theo chương").selectOption("Đại số");
  await expect(page.getByText("Giải phương trình x + 3 = 7")).toBeVisible();
  await expect(page.getByText("2 + 2 bằng mấy?")).toBeHidden();
  await page.getByLabel("Lọc theo chương").selectOption("all");

  // 5. Tạo đề theo ma trận ở tab Trộn đề.
  await nav(page, /^Trộn đề/);
  await page.getByRole("button", { name: /Tạo đề theo ma trận/ }).click();
  const matrix = page.getByTestId("blueprint-panel");
  await expect(matrix).toBeVisible();

  // Yêu cầu quá số câu → báo thiếu bằng chữ tự nhiên.
  await matrix.getByLabel("Số học - Nhận biết").fill("5");
  await matrix.getByRole("button", { name: "Rút câu theo ma trận" }).click();
  await expect(matrix.getByText(/Chưa đủ câu hỏi theo ma trận yêu cầu/)).toBeVisible();
  await expect(matrix.getByText(/cần 5 câu, hiện chỉ có 2 câu \(thiếu 3 câu\)/)).toBeVisible();

  // Yêu cầu hợp lệ → rút câu + trộn và lưu đề vào kho.
  await matrix.getByLabel("Số học - Nhận biết").fill("2");
  await matrix.getByLabel("Đại số - Thông hiểu").fill("1");
  await matrix.getByRole("button", { name: "Rút câu theo ma trận" }).click();
  await expect(matrix.getByText(/Đã rút ngẫu nhiên 3 câu theo ma trận/)).toBeVisible();

  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đề đã tạo trong kho (1)")).toBeVisible();

  // Tải lại trang vẫn còn đề đã tạo.
  await page.reload();
  await nav(page, /^Trộn đề/);
  await expect(page.getByText("Đề đã tạo trong kho (1)")).toBeVisible();

  // 6. Sao lưu mặc định (không kèm kết quả), xóa kho Vật lý (có xác nhận), rồi khôi phục (gộp).
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const checkbox = page.getByRole("checkbox", { name: /Kèm kết quả bài làm của học sinh/ });
  await expect(checkbox).not.toBeChecked();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Tải tệp sao lưu (.vietexam)" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.vietexam$/);
  const backupPath = await download.path();
  expect(backupPath).toBeTruthy();
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  // Xóa kho Vật lý với xác nhận Popconfirm.
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Vật lý 11 · 2026–2027" }).click();
  await page.getByRole("button", { name: "Xóa kho này" }).click();
  await page.locator(".ant-popconfirm").getByRole("button", { name: "Xóa kho" }).click();
  await expect(page.locator(".ant-popconfirm")).toBeHidden();
  await expect(page.locator(".ve-bank-bar .ant-select")).toContainText("Kho chung");

  // Khôi phục lại từ tệp sao lưu vừa tải (chế độ Gộp).
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await page.locator("#backup-file-upload").setInputFiles(backupPath!);
  await expect(page.getByTestId("backup-preview")).toBeVisible();
  await expect(page.getByTestId("backup-preview")).toContainText("Số kho môn: 2");
  await page.getByRole("dialog").getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await expect(page.getByRole("dialog").getByText(/Đã gộp dữ liệu từ bản sao lưu vào máy/)).toBeVisible();
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  // Kho Vật lý 11 · 2026–2027 đã quay lại.
  await page.locator(".ve-bank-bar .ant-select").click();
  await expect(page.locator(".ant-select-item-option", { hasText: "Vật lý 11 · 2026–2027" })).toBeVisible();

  expect(errors).toEqual([]);
});
