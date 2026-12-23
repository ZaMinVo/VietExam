import { _electron as electron, expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const electronPath = createRequire(import.meta.url)("electron") as string;
const appDir = fileURLToPath(new URL("..", import.meta.url));

// eslint-disable-next-line no-empty-pattern -- Playwright bắt buộc destructuring fixture ở tham số đầu.
test("mở ứng dụng và chạy luồng giáo viên cơ bản", async ({}, testInfo) => {
  const app = await electron.launch({
    executablePath: electronPath,
    // Hồ sơ riêng trong test-results: không đụng dữ liệu thật của người dùng.
    args: [appDir, `--user-data-dir=${testInfo.outputPath("profile")}`],
  });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") errors.push(message.text());
    });
    // Tải lại sau khi gắn bộ lắng nghe để không bỏ sót lỗi lúc khởi động.
    await page.reload();

    await expect(page.getByRole("heading", { name: "Tải đề lên" })).toBeVisible();
    expect(page.url()).toBe("app://vietexam/");
    expect(await page.evaluate(() => [typeof (globalThis as { require?: unknown }).require, window.isSecureContext]))
      .toEqual(["undefined", true]);

    await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
    await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
    await page.getByRole("button", { name: /^Kho câu hỏi/ }).click();
    await expect(page.getByText("10 câu", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Trộn đề/ }).first().click();
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByTestId("mix-result").getByText("Mã đề 101")).toBeVisible();

    // Vỏ desktop không dùng service worker (tệp đã nằm trong gói): đăng ký của web phải bị bỏ qua êm.
    expect(
      await page.evaluate(() =>
        navigator.serviceWorker.getRegistrations().then((list) => list.length, () => 0),
      ),
    ).toBe(0);

    await page.getByRole("link", { name: "Chính sách quyền riêng tư" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Chính sách quyền riêng tư");
    expect(page.url()).toBe("app://vietexam/privacy.html");

    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
