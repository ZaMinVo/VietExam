import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Mở một câu trong Kho đề. Trước đợt 2 câu luôn mở sẵn nên không bấm gì.
 * Từ đợt 2 (câu thu gọn) bấm nút .ve-q-toggle để mở; nút xóa phải hiện ra sau đó.
 */
export async function openQuestion(row: Locator) {
  await expect(row).toBeVisible();
  const remove = row.getByRole("button", { name: /^Xóa câu / });
  if (!(await remove.isVisible())) await row.locator(".ve-q-toggle").click();
  await expect(remove).toBeVisible();
}

/** Số câu ở thanh công cụ Kho đề, tách khỏi số đếm theo chương/mức ở cột trái. */
export const bankCount = (page: Page, text: string) =>
  page.locator(".ve-bank-count").getByText(text, { exact: true });
