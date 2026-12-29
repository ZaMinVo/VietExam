import { expect, test, type Page } from "@playwright/test";
import { openQuestion } from "./bank-view";

const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name }).click();

async function sample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
}

// Gõ từng phím như người dùng (fill() điền cả chuỗi một lần nên không lộ lỗi).
for (const typed of ["12", "20", "2", "4", "7"]) {
  test(`Số khác: gõ từng phím "${typed}" thì ô còn đó và giữ đúng chữ đã gõ`, async ({ page }) => {
    await sample(page);
    await nav(page, /^Tạo đề/);
    await page.getByText("Số khác", { exact: true }).click();
    const input = page.locator("#mix-variant-count");
    await input.press("ControlOrMeta+a");
    await input.press("Backspace");
    await page.keyboard.type(typed, { delay: 50 });
    await expect(input).toHaveValue(typed);
  });
}

test("390: bấm trộn lần hai với cùng lỗi thì câu lỗi vẫn hiện trong khung nhìn", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await sample(page);
  await nav(page, /^Tạo đề/);
  await page.getByRole("button", { name: "Bỏ chọn tất cả" }).click();
  const mix = page.getByRole("button", { name: "Trộn đề thử" });
  for (let i = 0; i < 2; i++) {
    await mix.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - 760));
    await mix.click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Chưa chọn câu nào.");
    await expect(alert, `lần bấm ${i + 1}`).toBeInViewport({ ratio: 1 });
  }
});

test("1280: xóa câu lỗi lần hai thì câu lỗi vẫn hiện trong khung nhìn", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await sample(page);
  await nav(page, /^Kho đề/);
  await page.evaluate(() => {
    IDBObjectStore.prototype.delete = () => {
      throw new DOMException("gia lap", "UnknownError");
    };
  });
  for (let i = 0; i < 2; i++) {
    await openQuestion(page.locator(".ve-q-row").last());
    await page.locator(".ve-q-row").last().getByRole("button", { name: /Xóa câu/ }).click();
    await page.locator(".ant-popover:visible").getByRole("button", { name: "Xóa câu" }).click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Chưa xóa được câu hỏi.");
    await expect(alert, `lần xóa ${i + 1}`).toBeInViewport({ ratio: 1 });
  }
});

test("Mở lại đề 2 mã khi đang chọn Số khác: trộn ra đúng 2", async ({ page }) => {
  await sample(page);
  await nav(page, /^Tạo đề/);
  await page.getByRole("button", { name: /ma trận/i }).first().click();
  await page.locator(".ant-collapse input.ant-input-number-input").first().fill("2");
  await page.getByRole("button", { name: /Rút câu theo ma trận/ }).click();
  await page.getByText("2", { exact: true }).first().click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đã tạo và lưu 2 mã đề")).toBeVisible();
  await page.getByText("Số khác", { exact: true }).click();
  await page.locator("#mix-variant-count").fill("21");
  await page.getByRole("button", { name: /Đề đã tạo trong kho/ }).click();
  await page.getByRole("button", { name: "Mở lại" }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đã tạo và lưu 2 mã đề")).toBeVisible();
});

for (const [start, typed] of [["4", "20"], ["2", "4"], ["4", "12"]] as const) {
  test(`Đang chọn ${start}, chuyển Số khác rồi gõ "${typed}"`, async ({ page }) => {
    await sample(page);
    await nav(page, /^Tạo đề/);
    await page.getByText(start, { exact: true }).first().click();
    await page.getByText("Số khác", { exact: true }).click();
    const input = page.locator("#mix-variant-count");
    await input.press("ControlOrMeta+a");
    await input.press("Backspace");
    await page.keyboard.type(typed, { delay: 50 });
    await expect(input).toHaveValue(typed);
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(`Đã tạo và lưu ${typed} mã đề`)).toBeVisible();
  });
}
