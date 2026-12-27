import { expect, test, type Locator } from "@playwright/test";

type Box = { x: number; y: number; width: number; height: number };

function overlapsHorizontally(a: Box, b: Box, tolerance = 1): boolean {
  return a.x < b.x + b.width - tolerance && b.x < a.x + a.width - tolerance;
}

async function getBoxes(locators: Locator[]): Promise<Box[]> {
  const result: Box[] = [];
  for (const loc of locators) {
    if ((await loc.count()) > 0 && (await loc.first().isVisible())) {
      const box = await loc.first().boundingBox();
      if (box) result.push(box);
    }
  }
  return result;
}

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

  for (const width of [768, 1024, 1280, 1440]) {
    test(`sau khi nạp đề mẫu ở ${width}px: logo, 4 bước, cảnh báo và trạng thái không giao nhau, không lố màn`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");

      await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
      await expect(page.getByRole("button", { name: /cảnh báo/i }).first()).toBeVisible();

      const header = page.locator("header.ve-header");
      const brand = header.locator(".ve-brand");
      const warnBtn = header.locator("button.ve-status-inline.is-warning");
      const onlineStatus = header.locator("span.ve-status-inline[role='status']");
      const stepsNav = page.getByTestId("workflow-steps");
      const stepButtons = stepsNav.locator("button.ve-step-btn");

      await expect(stepButtons).toHaveCount(4);
      await expect(warnBtn).toBeVisible();
      await expect(onlineStatus).toBeVisible();

      // Mọi thành phần trong header không giao nhau theo chiều ngang và nằm trong viewport
      const headerItems: { name: string; loc: Locator }[] = [
        { name: "logo", loc: brand },
        { name: "cảnh báo", loc: warnBtn },
        { name: "trạng thái mạng", loc: onlineStatus },
      ];
      const inHeader = (await header.getByTestId("workflow-steps").count()) > 0;
      if (width >= 1024) {
        expect(inHeader).toBe(true);
      }
      if (inHeader) {
        for (let i = 0; i < 4; i++) {
          headerItems.push({ name: `bước ${i + 1}`, loc: stepButtons.nth(i) });
        }
      }

      const namedBoxes: { name: string; box: Box }[] = [];
      for (const item of headerItems) {
        const boxes = await getBoxes([item.loc]);
        expect(boxes.length, `${item.name} phải hiển thị`).toBe(1);
        const box = boxes[0]!;
        expect(box.x, `${item.name} không lố trái`).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width, `${item.name} không lố phải`).toBeLessThanOrEqual(width + 1);
        namedBoxes.push({ name: item.name, box });
      }

      for (let i = 0; i < namedBoxes.length; i++) {
        for (let j = i + 1; j < namedBoxes.length; j++) {
          const a = namedBoxes[i]!;
          const b = namedBoxes[j]!;
          expect(
            overlapsHorizontally(a.box, b.box),
            `${a.name} và ${b.name} bị chồng nhau ở ${width}px`,
          ).toBe(false);
        }
      }

      // Ở màn hẹp (768) nếu thanh bước xuống dưới header thì 4 bước cũng không lố màn và không đè nhau
      if (!inHeader) {
        const headerBox = await header.boundingBox();
        const stepsBox = await stepsNav.boundingBox();
        expect(stepsBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height - 1);
        const stripBoxes: Box[] = [];
        for (let i = 0; i < 4; i++) {
          const b = await stepButtons.nth(i).boundingBox();
          expect(b).not.toBeNull();
          expect(b!.x).toBeGreaterThanOrEqual(-1);
          expect(b!.x + b!.width).toBeLessThanOrEqual(width + 1);
          stripBoxes.push(b!);
        }
        for (let i = 0; i < stripBoxes.length; i++) {
          for (let j = i + 1; j < stripBoxes.length; j++) {
            expect(
              overlapsHorizontally(stripBoxes[i]!, stripBoxes[j]!),
              `bước ${i + 1} và bước ${j + 1} bị chồng nhau dưới header ở ${width}px`,
            ).toBe(false);
          }
        }
      } else {
        // Tên bước trong header không bao giờ bị cắt chữ
        const clippedTitles = await header.locator(".ve-step-title").evaluateAll((els) =>
          els
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.textContent?.trim() ?? ""),
        );
        expect(clippedTitles, `Tên bước bị cắt ở ${width}px`).toEqual([]);
      }

      // Dòng cảnh báo rút gọn nhưng giữ toàn văn ở title/aria-label
      const warnTitle = await warnBtn.getAttribute("title");
      expect(warnTitle).toMatch(/Còn \d+ cảnh báo khi tải đề/);

      // Không tràn ngang
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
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
