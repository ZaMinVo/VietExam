import { expect, test } from "@playwright/test";

const SCREENSHOT_DIR = process.env.VIETEXAM_SCREENSHOT_DIR ?? "";

test.describe("Luồng giáo viên VietExam (offline-first)", () => {
  test("mở trang → nhập dữ liệu mẫu → thấy cảnh báo → kho IndexedDB → cấu hình trộn → offline vẫn chạy", async ({
    page,
    context,
    baseURL,
  }) => {
    const externalRequests: string[] = [];
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.origin !== new URL(baseURL!).origin && url.protocol.startsWith("http")) {
        externalRequests.push(req.url());
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    // Đợi service worker sẵn sàng nếu có.
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Nhập tệp đề thi" })).toBeVisible();

    // 1. Nhập dữ liệu mẫu
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/01-import-desktop.png`, fullPage: true });
    }

    // 2. Xem danh sách cảnh báo
    await page.getByRole("button", { name: /^Cảnh báo/ }).click();
    await expect(page.getByRole("heading", { name: "Danh sách cảnh báo" })).toBeVisible();
    await expect(page.locator('tbody tr[data-code="MISSING_ANSWER"]')).toContainText("Thiếu đáp án");
    await expect(page.locator('tbody tr[data-code="UNSUPPORTED_TYPE"]')).toContainText("Loại câu chưa hỗ trợ");
    await expect(page.locator('tbody tr[data-code="BAD_ROW"]')).toContainText("Dòng sai định dạng");
    await expect(page.locator('tbody tr[data-code="UNKNOWN_FORMAT"]')).toContainText("Định dạng tệp không hợp lệ");
    await expect(page.locator('tbody tr[data-locator="row 8"]')).toContainText("Dòng 8");

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/02-warnings-desktop.png`, fullPage: true });
    }

    // 3. Xem kho câu hỏi, tìm kiếm phân biệt dấu và xác nhận IndexedDB giữ dữ liệu
    await page.getByRole("button", { name: /^Kho câu hỏi/ }).click();
    await expect(page.getByRole("heading", { name: "Kho câu hỏi" })).toBeVisible();
    await expect(page.getByText("Hiển thị 10 / 10 câu")).toBeVisible();

    const searchInput = page.getByLabel("Tìm kiếm (BM25)");
    await searchInput.fill("sóng");
    await expect(page.getByText(/Bước sóng λ/)).toBeVisible();
    await searchInput.fill("song");
    await expect(page.getByText("Không tìm thấy câu hỏi phù hợp")).toBeVisible();
    await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
    await expect(page.getByText("Hiển thị 10 / 10 câu")).toBeVisible();

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/03-bank-desktop.png`, fullPage: true });
    }

    // 3b. Duyệt câu gần trùng (SimHash)
    await page.getByRole("button", { name: /^Trùng lặp/ }).click();
    await expect(page.getByRole("heading", { name: "Duyệt câu gần trùng" })).toBeVisible();
    await expect(page.getByTestId("duplicate-pair").first()).toBeVisible();
    await expect(page.getByTestId("duplicate-pair").first().locator('[data-distance="0"]')).toContainText("Giống hệt (0)");

    // 4. Cấu hình trộn đề và kiểm tra kết quả tất định
    await page.getByRole("button", { name: "Cấu hình trộn đề" }).first().click();
    await expect(page.getByRole("heading", { name: "Cấu hình trộn đề" })).toBeVisible();

    await page.getByLabel("Số mã đề").fill("2");
    await page.getByLabel("Seed tất định").fill("kiem-thu-e2e-2026");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();

    const mixResult = page.getByTestId("mix-result");
    await expect(mixResult).toBeVisible();
    await expect(mixResult.getByText("Mã đề 101")).toBeVisible();
    await expect(mixResult.getByText("Mã đề 102")).toBeVisible();
    const firstMixText = await mixResult.textContent();

    // Chạy lại cùng seed → kết quả giống hệt
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(mixResult).toHaveText(firstMixText ?? "");

    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/04-mix-desktop.png`, fullPage: true });
    }

    // 5. Chụp màn hình nhỏ (390×844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    await page.getByRole("button", { name: /^Kho câu hỏi/ }).click();
    await expect(page.getByText("Hiển thị 10 / 10 câu")).toBeVisible();
    if (SCREENSHOT_DIR) {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/05-bank-mobile.png`, fullPage: true });
    }

    // 6. Tắt mạng và tải lại: app vẫn chạy offline từ SW + IndexedDB
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
        });
      }
    });
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Nhập tệp đề thi" })).toBeVisible();
    await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    await page.getByRole("button", { name: /^Kho câu hỏi/ }).click();
    await expect(page.getByText("Hiển thị 10 / 10 câu")).toBeVisible();

    await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    await page.getByRole("navigation").getByRole("button", { name: "Cấu hình trộn đề" }).click();
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByTestId("mix-result").getByText("Mã đề 101")).toBeVisible();

    await context.setOffline(false);

    // Đảm bảo không có bất kỳ request nào gọi ra ngoài origin.
    expect(externalRequests).toEqual([]);
  });
});
