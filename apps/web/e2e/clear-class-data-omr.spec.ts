import { expect, test } from "@playwright/test";

const DEFAULT_BANK_ID = "default";

test("S1: Xóa dữ liệu lớp xóa ảnh phiếu + danh sách lớp ở mọi kho, giữ câu hỏi/đề; Hủy không mất gì", async ({
  page,
}) => {
  await page.goto("/");

  // 1. Nhập đề mẫu vào Kho chung và tạo 1 đề trộn đã lưu.
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Trộn đề/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đề đã tạo trong kho (1)")).toBeVisible();

  // 2. Tạo kho thứ 2 và nhập câu hỏi để kiểm tra xóa đa kho.
  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  await page.locator("#bank-subject").fill("Toán");
  await page.locator("#bank-grade").fill("10");
  await page.locator("#bank-year").fill("2026–2027");
  await page.getByRole("dialog").getByRole("button", { name: "Tạo kho", exact: true }).click();
  await expect(page.getByText("Toán 10 · 2026–2027")).toBeVisible();
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Tải đề lên/ }).click();
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

  // 3. Ghi dữ liệu omrScans + omrRoster cho CẢ HAI kho trong IndexedDB (không có phiên thi trực tiếp).
  const bank2Id = await page.evaluate(async (defaultId) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const banks = await new Promise<Array<{ id: string }>>((resolve, reject) => {
      const tx = db.transaction("banks", "readonly");
      const r = tx.objectStore("banks").getAll();
      r.onsuccess = () => resolve(r.result as Array<{ id: string }>);
      r.onerror = () => reject(r.error);
    });
    const other = banks.find((b) => b.id !== defaultId)?.id;
    if (!other) throw new Error("Missing second bank");

    const sampleScan = [
      {
        id: "scan-test-1",
        fileName: "phieu-01.png",
        source: "file",
        status: "needs_review",
        elapsedMs: 120,
        thumbnailUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        sheet: null,
        confirmed: null,
        errorCode: null,
        errorMessage: null,
      },
    ];
    const tx = db.transaction("meta", "readwrite");
    const store = tx.objectStore("meta");
    store.put({ key: `${defaultId}/omrScans`, value: sampleScan });
    store.put({ key: `${defaultId}/omrRoster`, value: "000123\n000124" });
    store.put({ key: `${other}/omrScans`, value: [{ ...sampleScan[0], id: "scan-test-2", fileName: "phieu-02.png" }] });
    store.put({ key: `${other}/omrRoster`, value: "000201\n000202" });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return other;
  }, DEFAULT_BANK_ID);

  await page.reload();

  // 4. Không có phiên thi trực tiếp, nhưng vẫn phải thấy nút "Xóa dữ liệu lớp" (ở tab Cho thi hoặc Chấm phiếu).
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
  const clearBtn = page.getByRole("button", { name: "Xóa dữ liệu lớp" });
  await expect(clearBtn).toBeVisible();

  // 5. Bấm "Xóa dữ liệu lớp" rồi bấm "Hủy" → không mất dữ liệu nào.
  await clearBtn.click();
  const dialog = page.getByTestId("clear-class-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("ảnh phiếu");
  await expect(dialog).toContainText("danh sách lớp");
  await dialog.getByRole("button", { name: "Hủy" }).click();
  await expect(dialog).toBeHidden();

  const afterCancel = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction("meta", "readonly");
      const r = tx.objectStore("meta").getAllKeys();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return keys.map(String);
  });
  expect(afterCancel).toContain(`${DEFAULT_BANK_ID}/omrScans`);
  expect(afterCancel).toContain(`${DEFAULT_BANK_ID}/omrRoster`);
  expect(afterCancel).toContain(`${bank2Id}/omrScans`);
  expect(afterCancel).toContain(`${bank2Id}/omrRoster`);

  // 6. Bấm "Xóa dữ liệu lớp" rồi xác nhận → xóa sạch omrScans/omrRoster ở MỌI kho, giữ câu hỏi và đề.
  await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
  await expect(page.getByText(/Đã xóa/)).toBeVisible();

  await page.reload();
  const afterClear = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction("meta", "readonly");
      const r = tx.objectStore("meta").getAllKeys();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const qCount = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction("bank_questions", "readonly");
      const r = tx.objectStore("bank_questions").count();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const examCount = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction("exams", "readonly");
      const r = tx.objectStore("exams").count();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return {
      omrKeys: keys.map(String).filter((k) => k.endsWith("/omrScans") || k.endsWith("/omrRoster")),
      qCount,
      examCount,
    };
  });
  expect(afterClear.omrKeys).toEqual([]);
  expect(afterClear.qCount).toBe(20);
  expect(afterClear.examCount).toBe(1);
});
