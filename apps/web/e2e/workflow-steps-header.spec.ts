import { expect, test } from "@playwright/test";

test.describe("Thanh 4 bước trên header", () => {
  test("desktop 1280x800: 4 bước nằm trong header ngang logo, tab con nằm ngay dưới header", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    const header = page.locator("header.ve-header");
    const brand = header.locator(".ve-brand");
    const stepsNav = page.getByTestId("workflow-steps");
    const statusArea = header.locator(".ve-header-status");
    const subNav = page.getByRole("navigation", { name: /^Mục con của / });

    await expect(header).toBeVisible();
    await expect(stepsNav).toBeVisible();
    await expect(header.getByTestId("workflow-steps")).toBeVisible();
    await expect(subNav).toBeVisible();

    const headerBox = await header.boundingBox();
    const brandBox = await brand.boundingBox();
    const stepsBox = await stepsNav.boundingBox();
    const statusBox = await statusArea.boundingBox();
    const subNavBox = await subNav.boundingBox();

    expect(headerBox).not.toBeNull();
    expect(brandBox).not.toBeNull();
    expect(stepsBox).not.toBeNull();
    expect(statusBox).not.toBeNull();
    expect(subNavBox).not.toBeNull();

    // Header gọn ~64px
    expect(headerBox!.height).toBeLessThanOrEqual(66);

    // Thanh 4 bước nằm trọn trong header, giữa logo và vùng trạng thái
    expect(stepsBox!.y).toBeGreaterThanOrEqual(headerBox!.y - 1);
    expect(stepsBox!.y + stepsBox!.height).toBeLessThanOrEqual(headerBox!.y + headerBox!.height + 1);
    expect(stepsBox!.x).toBeGreaterThanOrEqual(brandBox!.x + brandBox!.width - 1);
    expect(stepsBox!.x + stepsBox!.width).toBeLessThanOrEqual(statusBox!.x + 1);

    // Ngang hàng với logo (tâm dọc lệch ít)
    const brandCenterY = brandBox!.y + brandBox!.height / 2;
    const stepsCenterY = stepsBox!.y + stepsBox!.height / 2;
    expect(Math.abs(stepsCenterY - brandCenterY)).toBeLessThanOrEqual(10);

    // Tab con nằm ngay dưới header, không còn chen trong header
    expect(await header.locator(".ve-top-nav").count()).toBe(0);
    expect(subNavBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height - 1);

    // Không tràn ngang
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // Đủ 4 nút và Tab/Enter hoạt động
    const stepButtons = stepsNav.locator("button.ve-step-btn");
    await expect(stepButtons).toHaveCount(4);
    await expect(stepButtons.nth(0)).toHaveAttribute("aria-current", "page");
    await stepButtons.nth(1).focus();
    await page.keyboard.press("Enter");
    await expect(stepButtons.nth(1)).toHaveAttribute("aria-current", "page");
  });

  for (const width of [1024, 1440]) {
    test(`desktop ${width}px: 4 bước nằm trong header, không tràn, không xuống dòng`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");

      const header = page.locator("header.ve-header");
      const stepsNav = header.getByTestId("workflow-steps");
      await expect(stepsNav).toBeVisible();

      const headerBox = await header.boundingBox();
      const stepsBox = await stepsNav.boundingBox();
      expect(headerBox).not.toBeNull();
      expect(stepsBox).not.toBeNull();
      expect(headerBox!.height).toBeLessThanOrEqual(66);
      expect(stepsBox!.y).toBeGreaterThanOrEqual(headerBox!.y - 1);
      expect(stepsBox!.y + stepsBox!.height).toBeLessThanOrEqual(
        headerBox!.y + headerBox!.height + 1,
      );

      // 4 nút bước nằm cùng một hàng (cùng centerY)
      const stepButtons = stepsNav.locator("button.ve-step-btn");
      await expect(stepButtons).toHaveCount(4);
      const boxes = await Promise.all([0, 1, 2, 3].map((i) => stepButtons.nth(i).boundingBox()));
      const firstCenter = boxes[0]!.y + boxes[0]!.height / 2;
      for (const box of boxes) {
        expect(box).not.toBeNull();
        expect(Math.abs(box!.y + box!.height / 2 - firstCenter)).toBeLessThanOrEqual(4);
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }

  test("mobile 390x844: giữ nguyên bố cục cũ (4 bước ở dưới header)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const header = page.locator("header.ve-header");
    const stepsNav = page.getByTestId("workflow-steps");

    await expect(header).toBeVisible();
    await expect(stepsNav).toBeVisible();
    await expect(header.getByTestId("workflow-steps")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Mở menu điều hướng" })).toBeVisible();
    await expect(page.locator(".ve-subnav-bar")).toHaveCount(0);

    const headerBox = await header.boundingBox();
    const stepsBox = await stepsNav.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(stepsBox).not.toBeNull();
    expect(stepsBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height - 1);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
