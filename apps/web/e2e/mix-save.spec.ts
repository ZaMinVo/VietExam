import { expect, test } from "@playwright/test";

test.describe("MixView: lưu đề an toàn trước khi báo thành công", () => {
  test("tải lại trang ngay khi thấy câu báo 'Đã tạo và lưu' thì đề vẫn còn", async ({ page }) => {
    // Giả lập IndexedDB lưu chậm: giữ transaction 'exams' mở bằng nhiều lượt put/get thật,
    // để nếu UI không await props.onSaveExam thì reload ngay sẽ làm mất đề.
    await page.addInitScript(() => {
      const origTx = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (
        this: IDBDatabase,
        storeNames: string | Iterable<string>,
        mode?: IDBTransactionMode,
        options?: IDBTransactionOptions,
      ) {
        const tx = origTx.call(this, storeNames, mode, options);
        const names = typeof storeNames === "string" ? [storeNames] : Array.from(storeNames);
        if (mode === "readwrite" && names.includes("exams")) {
          const origObjectStore = tx.objectStore.bind(tx);
          tx.objectStore = (name: string) => {
            const store = origObjectStore(name);
            if (name === "exams") {
              const origPut = store.put.bind(store);
              store.put = (val: unknown, key?: IDBValidKey) => {
                // Ghi thêm một lượt getAll lặp nhẹ để kéo dài transaction trước oncomplete
                for (let i = 0; i < 60; i++) {
                  store.getAllKeys();
                }
                return origPut(val, key);
              };
            }
            return store;
          };
        }
        return tx;
      };
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

    await page.getByRole("button", { name: /Trộn đề:/ }).click();
    await page.locator("#mix-seed").fill("mix-save-reload-2026");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();

    await expect(page.getByText(/Đã tạo và lưu.*mix-save-reload-2026/)).toBeVisible();
    await page.reload();

    await page.getByRole("button", { name: /Trộn đề:/ }).click();
    await page.getByRole("button", { name: "Đề đã tạo trong kho (1)" }).click();
    await expect(page.getByText("mix-save-reload-2026")).toBeVisible();
  });

  test("giả lập lỗi IndexedDB khi lưu đề thì hiện lỗi và không báo 'Đã tạo và lưu'", async ({ page }) => {
    await page.addInitScript(() => {
      const origPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (this.name === "exams") {
          throw new Error("QuotaExceededError giả lập");
        }
        return origPut.call(this, value, key);
      };
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

    await page.getByRole("button", { name: /Trộn đề:/ }).click();
    await page.locator("#mix-seed").fill("mix-save-error-2026");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toContainText(/lưu.*thất bại|QuotaExceededError giả lập/i);
    await expect(alert).not.toContainText("..");
    await expect(page.getByText(/Đã tạo và lưu/)).toBeHidden();
  });

  test("lỗi lưu đề có dấu chấm ở cuối không sinh hai dấu chấm liền nhau", async ({ page }) => {
    await page.addInitScript(() => {
      const origPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (this.name === "exams") {
          throw new Error("Không tìm thấy kho câu hỏi.");
        }
        return origPut.call(this, value, key);
      };
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

    await page.getByRole("button", { name: /Trộn đề:/ }).click();
    await page.locator("#mix-seed").fill("mix-save-dot-2026");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Không tìm thấy kho câu hỏi. Vui lòng thử lại.");
    await expect(alert).not.toContainText("..");
  });
});
