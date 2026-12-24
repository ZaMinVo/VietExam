import { expect, test, type Page } from "@playwright/test";

const DEFAULT_BANK_ID = "default";

async function readDbCounts(page: Page): Promise<{ scans: number; q: number; exams: number; omrKeys: string[] }> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const all = <T,>(storeName: string) =>
      new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const r = tx.objectStore(storeName).getAll();
        r.onsuccess = () => resolve(r.result as T[]);
        r.onerror = () => reject(r.error);
      });
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction("meta", "readonly");
      const r = tx.objectStore("meta").getAllKeys();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const meta = await all<{ key: string; value: unknown }>("meta");
    const scans = meta
      .filter((m) => m.key.endsWith("/omrScans") && Array.isArray(m.value))
      .reduce((n, m) => n + (m.value as unknown[]).length, 0);
    const q = (await all("bank_questions")).length;
    const exams = (await all("exams")).length;
    db.close();
    return {
      scans,
      q,
      exams,
      omrKeys: keys.map(String).filter((k) => k.endsWith("/omrScans") || k.endsWith("/omrRoster")),
    };
  });
}

async function generateSheetPng(page: Page): Promise<Buffer> {
  await page.getByTestId("omr-open-print-btn").click();
  const preview = page.getByTestId("omr-sheet-preview");
  await expect(preview).toBeVisible();
  const svgMarkup = await preview.innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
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

async function setupWithMixedExamAndScanTab(page: Page): Promise<Buffer> {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Trộn đề/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đề đã tạo trong kho (1)")).toBeVisible();
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();
  return generateSheetPng(page);
}

async function settleScans(page: Page): Promise<number> {
  let last = -1;
  for (let i = 0; i < 10; i++) {
    const n = (await readDbCounts(page)).scans;
    if (n === last) return n;
    last = n;
    await page.waitForTimeout(2500);
  }
  return (await readDbCounts(page)).scans;
}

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
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Toán 10 · 2026–2027", { exact: true })).toBeVisible();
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

test("S1 (A): Xóa dữ liệu lớp ngay khi đang đọc 16 ảnh tại tab Chấm phiếu không để lại phiếu ma và hiện thông báo ngay", async ({
  page,
}) => {
  const sheetPng = await setupWithMixedExamAndScanTab(page);
  const files = Array.from({ length: 16 }, (_, i) => ({
    name: `phieu-${String(i + 1).padStart(2, "0")}.png`,
    mimeType: "image/png",
    buffer: sheetPng,
  }));

  await page.getByTestId("omr-file-input").setInputFiles(files);
  const clearBtn = page.getByRole("button", { name: "Xóa dữ liệu lớp" });
  await expect(clearBtn).toBeVisible();
  await clearBtn.click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

  await expect(page.getByText(/Đã xóa ảnh phiếu/)).toBeVisible();
  await expect.poll(async () => (await readDbCounts(page)).scans).toBe(0);

  await settleScans(page);
  const afterSettle = await readDbCounts(page);
  expect(afterSettle.scans).toBe(0);
  expect(afterSettle.q).toBe(10);
  expect(afterSettle.exams).toBe(1);
  expect(await page.locator('[data-testid^="omr-item-"]').count()).toBe(0);

  await page.reload();
  await page.waitForTimeout(500);
  const afterReload = await readDbCounts(page);
  expect(afterReload.scans).toBe(0);
  expect(afterReload.q).toBe(10);
  expect(afterReload.exams).toBe(1);
});

test("S1 (B): Đang đọc 16 ảnh rồi chuyển sang Cho thi để xóa cũng không để lại phiếu ma", async ({ page }) => {
  const sheetPng = await setupWithMixedExamAndScanTab(page);
  const files = Array.from({ length: 16 }, (_, i) => ({
    name: `phieu-${String(i + 1).padStart(2, "0")}.png`,
    mimeType: "image/png",
    buffer: sheetPng,
  }));

  await page.getByTestId("omr-file-input").setInputFiles(files);
  await expect(page.getByRole("button", { name: "Xóa dữ liệu lớp" })).toBeVisible();

  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
  await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

  await expect.poll(async () => (await readDbCounts(page)).scans).toBe(0);
  await settleScans(page);
  const afterSettle = await readDbCounts(page);
  expect(afterSettle.scans).toBe(0);
  expect(afterSettle.q).toBe(10);
  expect(afterSettle.exams).toBe(1);

  await page.reload();
  await page.waitForTimeout(500);
  const afterReload = await readDbCounts(page);
  expect(afterReload.scans).toBe(0);
  expect(afterReload.q).toBe(10);
  expect(afterReload.exams).toBe(1);
});

test("S1 (C): Thông báo Đã xóa hiện ngay sau khi xóa và không hiện lại khi quét phiếu mới", async ({ page }) => {
  const sheetPng = await setupWithMixedExamAndScanTab(page);
  const files = Array.from({ length: 2 }, (_, i) => ({
    name: `phieu-${String(i + 1).padStart(2, "0")}.png`,
    mimeType: "image/png",
    buffer: sheetPng,
  }));

  await page.getByTestId("omr-file-input").setInputFiles(files);
  await expect.poll(async () => (await readDbCounts(page)).scans).toBe(2);

  await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

  await expect(page.getByText(/Đã xóa ảnh phiếu/)).toBeVisible();
  await expect.poll(async () => (await readDbCounts(page)).scans).toBe(0);

  await page.getByTestId("omr-file-input").setInputFiles([
    { name: "phieu-moi.png", mimeType: "image/png", buffer: sheetPng },
  ]);
  await expect.poll(async () => (await readDbCounts(page)).scans).toBe(1);
  await expect(page.getByText(/Đã xóa ảnh phiếu/)).toHaveCount(0);
});

test("S1 (D): Lỗi IndexedDB khi xóa dữ liệu lớp phải báo lỗi rõ, không báo Đã xóa và giữ trạng thái khớp DB", async ({
  page,
}) => {
  const sheetPng = await setupWithMixedExamAndScanTab(page);
  const files = Array.from({ length: 3 }, (_, i) => ({
    name: `phieu-${String(i + 1).padStart(2, "0")}.png`,
    mimeType: "image/png",
    buffer: sheetPng,
  }));

  await page.getByTestId("omr-file-input").setInputFiles(files);
  await expect.poll(async () => (await readDbCounts(page)).scans).toBe(3);
  await expect(page.locator('[data-testid^="omr-item-"]')).toHaveCount(3);

  await page.evaluate(() => {
    IDBObjectStore.prototype.delete = function () {
      throw new DOMException("gia lap loi xoa", "UnknownError");
    };
  });

  // 1. Thử xóa từ tab Chấm phiếu khi IndexedDB lỗi.
  await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

  await expect(page.getByTestId("class-data-error")).toBeVisible();
  await expect(page.getByTestId("class-data-error")).toContainText(/Không thể xóa dữ liệu lớp/);
  await expect(page.getByText(/Đã xóa ảnh phiếu|Đã xóa toàn bộ/)).toHaveCount(0);
  await expect(page.locator('[data-testid^="omr-item-"]')).toHaveCount(3);
  await expect(page.getByTestId("class-data-card")).toContainText("3 ảnh phiếu");
  expect((await readDbCounts(page)).scans).toBe(3);

  // 2. Thử xóa từ tab Cho thi khi IndexedDB lỗi.
  await page.getByRole("navigation", { name: "Quy trình làm việc" }).getByRole("button", { name: /^Cho thi/ }).click();
  await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

  await expect(page.getByRole("alert").filter({ hasText: /Không thể xóa dữ liệu lớp/ })).toBeVisible();
  await expect(page.getByText(/Đã xóa ảnh phiếu|Đã xóa toàn bộ/)).toHaveCount(0);
  await expect(page.getByTestId("class-data-card")).toContainText("3 ảnh phiếu");
  expect((await readDbCounts(page)).scans).toBe(3);
});
