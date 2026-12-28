import { expect, test } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

test.describe("Nhãn mục Thi online cập nhật ngay khi tạo/xóa phiên", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 360, height: 800 },
  ]) {
    test(`cập nhật ngay không cần tải lại (${viewport.width}px)`, async ({ page }) => {
      const relay = await startRelay({
        database: ":memory:",
        port: 0,
        host: "127.0.0.1",
        publicWebUrl: WEB_ORIGIN,
        allowedOrigins: [WEB_ORIGIN],
      });

      try {
        const relayBase = `http://127.0.0.1:${relay.port}`;
        await page.setViewportSize(viewport);
        await page.goto("/");

        const onlineBtn = page
          .getByRole("navigation", { name: "Mục chính" })
          .getByRole("button", { name: /^Thi online/ });
        await expect(onlineBtn).toHaveAttribute("aria-label", "Thi online: Chưa có ca thi");
        if (viewport.width >= 1280) {
          await expect(onlineBtn).toContainText("Chưa có ca thi");
        }

        await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
        await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

        await onlineBtn.click();
        await expect(page.getByRole("heading", { name: "Quiz trực tiếp qua QR" })).toBeVisible();

        await page.getByLabel("Tên bài kiểm tra").fill("Kiểm tra stepper 15 phút");
        await page.getByLabel("Địa chỉ máy chủ thi").fill(relayBase);
        await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();
        await expect(page.getByTestId("live-join-link")).toBeVisible();

        // Không tải lại trang: nhãn trên thanh 4 mục phải đổi ngay.
        await expect(onlineBtn).toHaveAttribute("aria-label", "Thi online: Đã mở 1 ca thi");
        if (viewport.width >= 1280) {
          await expect(onlineBtn).toContainText("Đã mở 1 ca thi");
          await expect(onlineBtn).not.toContainText("Chưa có ca thi");
        }

        // Không tràn ngang trên màn hình nhỏ.
        const hasOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(hasOverflow).toBe(false);

        // Xóa phiên → nhãn phải quay lại ngay mà không tải lại trang.
        await page.getByRole("button", { name: "Xóa phiên" }).click();
        await page.getByRole("button", { name: "Xác nhận xóa" }).click();
        await expect(onlineBtn).toHaveAttribute("aria-label", "Thi online: Chưa có ca thi");
        if (viewport.width >= 1280) {
          await expect(onlineBtn).toContainText("Chưa có ca thi");
        }
      } finally {
        await relay.close();
      }
    });
  }

  test("khôi phục bản sao lưu có phiên thi → nhãn Thi online đổi ngay không cần tải lại", async ({
    page,
    browser,
    baseURL,
  }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });

    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;
      await page.goto("/");
      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByText(/Đã nhập 10 câu từ de-mau-vat-ly-12\.csv/)).toBeVisible();

      const onlineBtn = page
        .getByRole("navigation", { name: "Mục chính" })
        .getByRole("button", { name: /^Thi online/ });
      await onlineBtn.click();
      await page.getByLabel("Tên bài kiểm tra").fill("Phiên sao lưu");
      await page.getByLabel("Địa chỉ máy chủ thi").fill(relayBase);
      await page.getByRole("button", { name: "Tạo phiên trực tiếp" }).click();
      await expect(page.getByTestId("live-join-link")).toBeVisible();

      // Sao lưu kèm kết quả/phiên thi qua hộp thoại Sao lưu / Khôi phục.
      await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
      await page.getByLabel("Kèm kết quả bài làm của học sinh (mặc định tắt)").check();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Tải tệp sao lưu (.vietexam)" }).click(),
      ]);
      const backupPath = await download.path();
      expect(backupPath).toBeTruthy();

      // Mở ngữ cảnh trình duyệt sạch (chưa có ca thi), khôi phục và kiểm nhãn đổi ngay không reload.
      const cleanCtx = await browser.newContext({ baseURL });
      const cleanPage = await cleanCtx.newPage();
      try {
        await cleanPage.setViewportSize({ width: 1280, height: 800 });
        await cleanPage.goto("/");
        const cleanOnlineBtn = cleanPage
          .getByRole("navigation", { name: "Mục chính" })
          .getByRole("button", { name: /^Thi online/ });
        await expect(cleanOnlineBtn).toHaveAttribute("aria-label", "Thi online: Chưa có ca thi");
        await expect(cleanOnlineBtn).toContainText("Chưa có ca thi");

        await cleanPage.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
        await cleanPage.locator("#backup-file-upload").setInputFiles(backupPath!);
        await expect(cleanPage.getByTestId("backup-preview")).toContainText("Phiên thi kèm theo: 1");
        await cleanPage.getByRole("dialog").getByRole("button", { name: "Khôi phục (Gộp)" }).click();
        await expect(cleanPage.getByRole("dialog")).toContainText("Đã gộp dữ liệu từ bản sao lưu vào máy.");

        // Không tải lại trang: nhãn trên thanh 4 mục phải đổi ngay.
        await expect(cleanOnlineBtn).toHaveAttribute("aria-label", "Thi online: Đã mở 1 ca thi");
        await expect(cleanOnlineBtn).toContainText("Đã mở 1 ca thi");
        await expect(cleanOnlineBtn).not.toContainText("Chưa có ca thi");
      } finally {
        await cleanCtx.close();
      }
    } finally {
      await relay.close();
    }
  });
});
