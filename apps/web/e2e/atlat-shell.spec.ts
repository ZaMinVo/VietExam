import { expect, test, type Page } from "@playwright/test";

// Khung atlat đợt 1: thanh trên, cột trái 276px, khối gập 768–991px.
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function loadSample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByRole("button", { name: /cảnh báo/i }).first()).toBeVisible();
}

const step = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: new RegExp(`^${name}:`) });

test("6 bề rộng: thanh trên ≤66px, không tràn ngang, đủ 4 mục, cột trái 276px từ 992px", async ({ page }) => {
  await loadSample(page);
  for (const width of [360, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const name of ["Tạo đề", "Thi online", "Thi giấy", "Kho đề"]) {
      await step(page, name).click();
      expect((await page.locator("header.ve-header").boundingBox())!.height, `${width} ${name}`).toBeLessThanOrEqual(66);
      expect(await overflowX(page), `${width} ${name}`).toBeLessThanOrEqual(1);
    }
    if (width >= 992) expect((await page.locator("aside.ve-sidebar").boundingBox())!.width).toBe(276);
  }
});

test("đổi cỡ màn qua mốc 992 và 768 không mất đề vừa trộn và mã trộn đang gõ", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await loadSample(page);
  await step(page, "Tạo đề").click();
  await page.locator("#mix-seed").fill("giu-nguyen");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  const done = page.getByText(/Đã tạo và lưu \d+ mã đề/);
  await expect(done).toBeVisible();
  await page.locator("#mix-seed").fill("dang-go-do");
  for (const width of [900, 390, 800, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(done, `${width}`).toBeVisible();
    await expect(page.locator("#mix-seed"), `${width}`).toHaveValue("dang-go-do");
  }
});

test("768–991px: mở khối gập bằng bàn phím thì chọn, tạo và sao lưu kho được", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await loadSample(page);
  await expect(page.getByRole("navigation", { name: /^Mục con của / })).toBeVisible();
  const bar = page.locator(".ve-bank-bar");
  await expect(bar).toBeHidden();
  await page.locator(".ve-sidebar-collapse-summary").focus();
  await page.keyboard.press("Enter");
  await expect(bar.getByRole("combobox", { name: "Chọn kho theo môn" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "+ Tạo kho" })).toBeVisible();
  await bar.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

for (const width of [900, 1280]) {
  test(`bản in ở ${width}px không có thanh trên và cột trái`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await loadSample(page);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("header.ve-header")).toBeHidden();
    await expect(page.locator(".ve-sidebar")).toBeHidden();
    await expect(page.locator(".ve-main-content")).toBeVisible();
  });
}
