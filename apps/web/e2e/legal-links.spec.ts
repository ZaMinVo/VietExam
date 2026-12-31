import { expect, test } from "@playwright/test";

test.describe("Liên kết quyền riêng tư và điều khoản trên khổ điện thoại", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const route of [
    { name: "trang học sinh", path: "/s/test-session", footerId: "student-legal-footer" },
    { name: "trang quét điện thoại", path: "/c/test-session", footerId: "scanner-legal-footer" },
  ]) {
    test(`${route.name}: hiển thị liên kết, mở thẻ mới, không rời trang đang mở`, async ({ page, context }) => {
      await page.goto(route.path);
      const footer = page.getByTestId(route.footerId);
      await expect(footer).toBeVisible();
      await expect(footer).toContainText("VietExam · ");
      await expect(footer).not.toContainText("Dữ liệu lưu trên máy bạn");

      const privacyLink = footer.getByRole("link", { name: /Chính sách quyền riêng tư/ });
      const termsLink = footer.getByRole("link", { name: /Điều khoản sử dụng/ });

      await expect(privacyLink).toHaveAttribute("href", "/privacy.html");
      await expect(privacyLink).toHaveAttribute("target", "_blank");
      await expect(privacyLink).toHaveAttribute("rel", "noopener noreferrer");

      await expect(termsLink).toHaveAttribute("href", "/terms.html");
      await expect(termsLink).toHaveAttribute("target", "_blank");
      await expect(termsLink).toHaveAttribute("rel", "noopener noreferrer");

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const originalUrl = page.url();

      const [privacyPage] = await Promise.all([context.waitForEvent("page"), privacyLink.click()]);
      await privacyPage.waitForLoadState("domcontentloaded");
      await expect(privacyPage).toHaveURL(/\/privacy\.html$/);
      await expect(privacyPage.getByRole("heading", { name: /Chính sách quyền riêng tư/ })).toBeVisible();
      expect(page.url()).toBe(originalUrl);
      await privacyPage.close();

      const [termsPage] = await Promise.all([context.waitForEvent("page"), termsLink.click()]);
      await termsPage.waitForLoadState("domcontentloaded");
      await expect(termsPage).toHaveURL(/\/terms\.html$/);
      await expect(termsPage.getByRole("heading", { name: /Điều khoản sử dụng/ })).toBeVisible();
      expect(page.url()).toBe(originalUrl);
      await termsPage.close();
    });
  }
});
