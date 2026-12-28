import { expect, test, type Page } from "@playwright/test";

// Cấu hình trộn đổi từ bên ngoài màn Tạo đề: số hiện ở lựa chọn phải đúng là số được trộn.
const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name }).click();

const choose = (page: Page, label: string) =>
  page.getByRole("radiogroup", { name: "Cần mấy mã đề?" }).getByText(label, { exact: true }).click();

async function sample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
  await nav(page, /^Tạo đề/);
}

async function backup(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Tải tệp sao lưu (.vietexam)" }).click();
  const path = (await (await download).path())!;
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  return path;
}

async function restoreReplace(page: Page, path: string) {
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await page.locator("#backup-file-upload").setInputFiles(path);
  await page.getByRole("dialog").getByText("Thay thế toàn bộ kho, câu hỏi, ảnh và đề").click();
  await page.getByRole("button", { name: "Khôi phục (Thay thế)" }).click();
  await page.getByRole("button", { name: "Thay thế ngay" }).click();
  await expect(page.getByRole("dialog").getByText(/Đã thay thế kho/)).toBeVisible();
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

async function restoreMerge(page: Page, path: string) {
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await page.locator("#backup-file-upload").setInputFiles(path);
  await page.getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await expect(page.getByRole("dialog").getByText(/Đã gộp dữ liệu/)).toBeVisible();
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

for (const [saved, current] of [["4", "2"], ["2", "4"]] as const) {
  test(`khôi phục bản sao lưu ${saved} mã khi đang chọn ${current}: lựa chọn khớp số được trộn`, async ({ page }) => {
    await sample(page);
    await choose(page, "4");
    await choose(page, saved);
    const path = await backup(page);
    await choose(page, current);
    await restoreReplace(page, path);

    const checked = page.locator('input[name="mix-variant-mode"]:checked');
    const shown = await checked.getAttribute("value");
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(`Đã tạo và lưu ${shown} mã đề`)).toBeVisible();
  });
}

test("khôi phục bản sao lưu 4 mã khi ô Số khác đang ghi 7: số trên ô khớp số được trộn", async ({ page }) => {
  await sample(page);
  await choose(page, "4");
  const path = await backup(page);
  await choose(page, "Số khác");
  await page.locator("#mix-variant-count").fill("7");
  await restoreReplace(page, path);

  const shown =
    (await page.locator("#mix-variant-count").count()) > 0
      ? await page.locator("#mix-variant-count").inputValue()
      : await page.locator('input[name="mix-variant-mode"]:checked').getAttribute("value");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(`Đã tạo và lưu ${shown} mã đề`)).toBeVisible();
});

test("khôi phục Thay thế bản sao lưu Số khác (5 mã) khi đang chọn 2: ô hiện 5 và trộn ra 5", async ({ page }) => {
  await sample(page);
  await choose(page, "Số khác");
  await page.locator("#mix-variant-count").fill("5");
  const path = await backup(page);
  await choose(page, "2");
  await restoreReplace(page, path);

  await expect(page.locator('input[name="mix-variant-mode"]:checked')).toHaveValue("other");
  await expect(page.locator("#mix-variant-count")).toHaveValue("5");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đã tạo và lưu 5 mã đề")).toBeVisible();
});

test("khôi phục Gộp bản sao lưu 4 mã khi kho đang lưu 2 mã: giữ cấu hình cũ và khớp số được trộn", async ({ page }) => {
  await sample(page);
  await choose(page, "4");
  const path = await backup(page);
  await choose(page, "2");
  await page.waitForTimeout(300);
  await restoreMerge(page, path);

  await expect(page.locator('input[name="mix-variant-mode"]:checked')).toHaveValue("2");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đã tạo và lưu 2 mã đề")).toBeVisible();
});

test("khôi phục Gộp khi đang chọn Số khác với giá trị chưa lưu (99): ô quay về đúng cấu hình đã lưu", async ({ page }) => {
  await sample(page);
  await choose(page, "4");
  const path = await backup(page);
  await choose(page, "Số khác");
  await page.locator("#mix-variant-count").fill("99");
  await restoreMerge(page, path);

  await expect(page.locator('input[name="mix-variant-mode"]:checked')).toHaveValue("4");
  await expect(page.locator("#mix-variant-count")).toHaveCount(0);
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đã tạo và lưu 4 mã đề")).toBeVisible();
});

test("tải lại trang và đổi kho: lựa chọn khớp cấu hình của đúng kho", async ({ page }) => {
  await sample(page);
  await choose(page, "4");
  await page.waitForTimeout(500);
  await page.reload();
  await nav(page, /^Tạo đề/);
  await expect(page.locator('input[name="mix-variant-mode"]:checked')).toHaveValue("4");

  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Môn học").fill("Kho B");
  await dialog.getByLabel("Lớp / Khối").fill("11");
  await dialog.getByLabel("Năm học").fill("2026");
  await dialog.getByRole("button", { name: "Tạo kho" }).click();
  await expect(dialog).toBeHidden();
  await nav(page, /^Kho đề|^Nhập/);
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Kho chung" }).click();
  await nav(page, /^Tạo đề/);
  await expect(page.locator('input[name="mix-variant-mode"]:checked')).toHaveValue("4");
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Kho B" }).click();
  await nav(page, /^Kho đề|^Nhập/);
  await page.getByRole("navigation", { name: "Mục chính" }).waitFor();
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Kho chung" }).click();
  await nav(page, /^Tạo đề/);
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đã tạo và lưu 4 mã đề")).toBeVisible();
});
