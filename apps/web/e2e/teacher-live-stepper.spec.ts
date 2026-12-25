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
        await page.getByLabel("Địa chỉ relay").fill(relayBase);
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
});
