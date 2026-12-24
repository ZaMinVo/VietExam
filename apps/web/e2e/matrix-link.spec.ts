// Gắn ma trận với bộ câu đã rút: giữ khi đổi tab, không theo sang kho khác; kho trống vẫn thấy đề đã tạo.
import { expect, test, type Page } from "@playwright/test";

const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation").getByRole("button", { name }).first().click();

async function importThree(page: Page, prefix: string) {
  await nav(page, /^Tải đề lên/);
  const lines = ["question,A,B,answer", ...[1, 2, 3].map((n) => `${prefix} câu ${n}?,1,2,A`)];
  await page
    .locator("#file-upload")
    .setInputFiles({ name: `${prefix}.csv`, mimeType: "text/csv", buffer: Buffer.from(lines.join("\r\n"), "utf8") });
  await expect(page.getByText(`Đã nhập 3 câu từ ${prefix}.csv`)).toBeVisible();
}

async function drawTwo(page: Page) {
  await nav(page, /^Trộn đề/);
  await page.getByRole("button", { name: /Tạo đề theo ma trận/ }).click();
  const matrix = page.getByTestId("blueprint-panel");
  await matrix.getByLabel("Chưa gán chương - Chưa gán").fill("2");
  await matrix.getByRole("button", { name: "Rút câu theo ma trận" }).click();
  await expect(page.getByRole("heading", { name: "Chọn câu hỏi (2/3)" })).toBeVisible();
}

async function savedExams(page: Page, count: number) {
  await page.getByRole("button", { name: new RegExp(`Đề đã tạo trong kho \\(${count}\\)`) }).click();
  return page.getByTestId("saved-exams-list");
}

async function createBank(page: Page, subject: string) {
  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  await page.locator("#bank-subject").fill(subject);
  await page.locator("#bank-grade").fill("10");
  await page.locator("#bank-year").fill("2026–2027");
  await page.getByRole("dialog").getByRole("button", { name: "Tạo kho", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

test("rời tab Trộn đề rồi quay lại, đề vẫn gắn ma trận", async ({ page }) => {
  await page.goto("/");
  await importThree(page, "Toán");
  await drawTwo(page);
  await nav(page, /^Tải đề lên/);
  await nav(page, /^Trộn đề/);
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(await savedExams(page, 1)).toContainText("Đề ma trận");
});

test("đổi kho ngay tại tab Trộn đề, ma trận kho trước không theo sang", async ({ page }) => {
  await page.goto("/");
  await importThree(page, "Chung");
  await createBank(page, "Toán");
  await importThree(page, "Toán");
  await drawTwo(page);

  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Kho chung" }).click();
  await expect(page.getByText("Chung câu 1?")).toBeVisible();
  // Số câu đã nhập trong ma trận của kho trước cũng không còn.
  await page.getByRole("button", { name: /Tạo đề theo ma trận/ }).click();
  await expect(page.getByTestId("blueprint-panel").getByLabel("Chưa gán chương - Chưa gán")).toHaveValue("0");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  const saved = await savedExams(page, 1);
  await expect(saved).toContainText("Đề trộn");
  await expect(saved).not.toContainText("Đề ma trận");
});

test("kho vừa xóa vẫn hiện danh sách đề đã tạo", async ({ page }) => {
  await page.goto("/");
  await importThree(page, "Toán");
  await nav(page, /^Trộn đề/);
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByTestId("mix-result")).toBeVisible();
  await nav(page, /^Tải đề lên/);
  await nav(page, /^Kho câu hỏi/);
  await page.getByRole("button", { name: "Xóa kho", exact: true }).click();
  await page.getByRole("button", { name: "Xác nhận xóa câu của kho này" }).click();

  await nav(page, /^Trộn đề/);
  await expect(page.getByText("Chưa có câu hỏi để trộn")).toBeVisible();
  const saved = await savedExams(page, 1);
  await expect(saved).toContainText("Đề trộn");
  await saved.getByRole("button", { name: "Mở lại" }).click();
  await expect(page.getByText(/Kho đang trống, hãy nhập lại câu hỏi/)).toBeVisible();
  await saved.getByRole("button", { name: "Xóa" }).click();
  await expect(page.getByTestId("saved-exams-list")).toHaveCount(0);
});
