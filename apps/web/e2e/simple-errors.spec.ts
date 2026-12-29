import { expect, test } from "@playwright/test";
import { openQuestion } from "./bank-view";

test.describe("đợt 1: lỗi tiếng Việt đúng chỗ, ít thông báo, chọn số mã đề", () => {
  test("màn bình thường chưa nhập gì: 0 banner, đúng 1 nút chính ở mỗi bước", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    // Kho đề (trống)
    await expect(page.getByTestId("backup-reminder-banner")).toHaveCount(0);
    await expect(page.locator("#main-content .banner")).toHaveCount(0);
    await expect(page.locator("#main-content button.btn-primary")).toHaveCount(1);
    await expect(page.locator("#main-content button.btn-primary")).toHaveText("Chọn tệp từ máy");

    // Nhập dữ liệu mẫu → tối đa 1 thông báo sau nhập
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
    await expect(page.locator("#main-content .banner")).toHaveCount(1);

    // Tạo đề (trước khi trộn)
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await expect(page.locator("#main-content .banner")).toHaveCount(0);
    await expect(page.locator("#main-content button.btn-primary")).toHaveCount(1);
    await expect(page.locator("#main-content button.btn-primary")).toHaveText("Trộn đề thử");

    // Thi online (chưa mở phiên)
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi online/ }).click();
    await expect(page.locator("#main-content .banner")).toHaveCount(0);
    await expect(page.locator("#main-content button.btn-primary")).toHaveCount(1);
  });

  test("L1 & L6: bỏ chọn hết câu rồi trộn → lỗi tiếng Việt nằm trong khung nhìn ở 1280", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await page.getByRole("button", { name: "Bỏ chọn tất cả" }).click();
    await page.getByRole("button", { name: "Trộn đề thử" }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Chưa chọn câu nào. Bấm "Chọn tất cả câu" rồi trộn lại.');
    await expect(alert).not.toContainText("the exam has no questions");

    const box = await alert.boundingBox();
    expect(box, "alert boundingBox at 1280x800").not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(800);
  });

  test("L1 & L6: bỏ chọn hết câu rồi trộn → lỗi tiếng Việt nằm trong khung nhìn ở 390", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await page.getByRole("button", { name: "Bỏ chọn tất cả" }).click();
    await page.getByRole("button", { name: "Trộn đề thử" }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Chưa chọn câu nào. Bấm "Chọn tất cả câu" rồi trộn lại.');
    await expect(alert).not.toContainText("the exam has no questions");

    const box = await alert.boundingBox();
    expect(box, "alert boundingBox at 390x844").not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  });

  test("Cần mấy mã đề?: 2, 4, Số khác (focus, Enter, giữ nguyên số sai)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await expect(page.getByText("Cần mấy mã đề?")).toBeVisible();
    await page.getByText("Số khác", { exact: true }).click();

    const input = page.locator("#mix-variant-count");
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("inputmode", "numeric");

    for (const bad of ["", "0", "21", "2.5"]) {
      await input.fill(bad);
      await input.press("Enter");
      await expect(input).toHaveValue(bad);
      await expect(page.getByRole("alert")).toContainText("Nhập số mã đề từ 1 đến 20.");
      await expect(page.getByTestId("mix-result")).toHaveCount(0);
    }

    await input.fill("6");
    await input.press("Enter");
    await expect(page.getByTestId("mix-result")).toBeVisible();
    await expect(page.getByText("Đã tạo và lưu 6 mã đề")).toBeVisible();
  });

  test("L4: hỏng lưu cấu hình trộn tại màn Tạo đề → lỗi hiện ngay ở màn Tạo đề", async ({ page }) => {
    await page.addInitScript(() => {
      const origPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (this.name === "meta" && JSON.stringify(value ?? "").includes("loi-luu-cau-hinh")) {
          throw new DOMException("Simulated storage error", "QuotaExceededError");
        }
        return origPut.call(this, value, key);
      };
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await page.locator("#mix-seed").fill("loi-luu-cau-hinh");

    const alert = page.getByTestId("global-error-banner");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Máy hết chỗ lưu");
  });

  test("L7: xóa câu trong kho hỏi lại; bấm Hủy thì câu còn nguyên", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Kho đề/ }).click();
    await expect(page.locator(".ve-q-row")).toHaveCount(10);

    await openQuestion(page.locator(".ve-q-row").first());
    await page.locator(".ve-q-row").first().getByRole("button", { name: /Xóa câu/ }).click();
    const pop = page.locator(".ant-popover");
    await expect(pop).toBeVisible();
    await expect(pop).toContainText("Xóa câu hỏi này?");
    await pop.getByRole("button", { name: "Hủy" }).click();
    await expect(page.locator(".ve-q-row")).toHaveCount(10);
  });

  test("L3: học sinh mở đề khi mất mạng → câu tiếng Việt gọn, không lỗi tiếng Anh, không lặp tiền tố", async ({ page }) => {
    const keyB64 = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc";
    await page.route("**/v1/sessions/**", (route) => route.abort("failed"));

    await page.goto(`/s/s1?relay=https%3A%2F%2Frelay.invalid#k=${keyB64}`);
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Chưa tải được đề. Kiểm tra mạng, trang sẽ tự thử lại.");
    await expect(alert).not.toContainText("Không tải được đề thi:");
    await expect(alert).not.toContainText(/Failed to fetch/i);
  });

  test("L3: điện thoại chụp phiếu mở phiên khi mất mạng → câu tiếng Việt gọn, không lỗi tiếng Anh", async ({ page }) => {
    const keyB64 = "CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk";
    await page.route("**/v1/sessions/**", (route) => route.abort("failed"));

    await page.goto(`/c/s1?relay=https%3A%2F%2Frelay.invalid#k=${keyB64}`);
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Chưa mở được phiên chụp phiếu. Kiểm tra mạng rồi thử lại.");
    await expect(alert).not.toContainText(/Failed to fetch/i);
  });

  test("E: lỗi lưu đề đang chấm ở Thi giấy → không bảo bấm trộn lại", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();
    await page.locator("#mix-seed").fill("de-1");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu .* mã đề với mã trộn "de-1"/)).toBeVisible();

    await page.locator("#mix-seed").fill("de-2");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu .* mã đề với mã trộn "de-2"/)).toBeVisible();

    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
    await page.evaluate(() => {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException("gia lap", "UnknownError");
      };
    });
    await page.getByTestId("omr-exam-select").locator(".ant-select-selector").or(page.getByTestId("omr-exam-select").getByRole("combobox")).first().click();
    await page.locator(".ant-select-item-option").filter({ hasText: "de-1" }).click();

    const alert = page.getByTestId("class-data-error");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Chưa lưu được đề đang chấm. Chọn lại đề một lần nữa.");
    await expect(alert).not.toContainText(/trộn lại/i);
  });
});
