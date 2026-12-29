import { expect, test, type Page } from "@playwright/test";
import { bankCount, openQuestion } from "./bank-view";

// Hồi quy Kho đề đợt 2: bộ lọc không còn câu nào thì về "tất cả"; nút câu hỏi đủ cao trên điện thoại.

const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation").getByRole("button", { name }).first().click();

async function importCsv(page: Page, lines: string[]) {
  await nav(page, /^Kho đề/);
  await nav(page, /^Tải đề lên/);
  await page.locator("#file-upload").setInputFiles({
    name: "loc.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(["question,A,B,answer,topic,chapter,level", ...lines].join("\r\n"), "utf8"),
  });
  await expect(page.getByText(/Đã (nhập|gộp) \d+ câu/)).toBeVisible();
  await nav(page, /^Kho câu hỏi/);
}

// Mỗi nhóm "lẻ" (chủ đề Lẻ, chưa gán chương, mức Vận dụng) chỉ có đúng một câu: câu cuối.
const ROWS = [
  "Câu một hỏi về sông?,một,hai,A,Chung,Địa lí,Nhận biết",
  "Câu hai hỏi về núi?,một,hai,A,Chung,Địa lí,Nhận biết",
  "Câu ba hỏi về biển?,một,hai,A,Chung,Lịch sử,Thông hiểu",
  "Câu lẻ hỏi về lịch?,một,hai,A,Lẻ,,Vận dụng",
];

async function deleteFirstVisible(page: Page) {
  const row = page.locator(".ve-q-row").first();
  await openQuestion(row);
  await row.getByRole("button", { name: /^Xóa câu / }).click();
  await page.locator(".ant-popover").getByRole("button", { name: "Xóa câu" }).click();
}

const GROUPS = [
  { name: "chương", label: "Lọc theo chương", value: "__none__" },
  { name: "mức độ", label: "Lọc theo mức độ", value: "van_dung" },
  { name: "chủ đề", label: "Lọc theo chủ đề", value: "Lẻ" },
];

for (const group of GROUPS) {
  test(`xóa câu cuối của ${group.name} đang lọc thì về tất cả và hiện đủ câu`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await importCsv(page, ROWS);
    const select = page.getByLabel(group.label);
    await select.selectOption(group.value);
    await expect(page.locator(".ve-q-row")).toHaveCount(1);

    await deleteFirstVisible(page);

    await expect(select).toHaveValue("all");
    await expect(page.locator(".ve-q-row")).toHaveCount(3);
    await expect(bankCount(page, "3 câu")).toBeVisible();
    await expect(page.getByText(/đang hiện/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Xóa lọc" })).toHaveCount(0);
    const side = page.getByTestId("bank-sidebar-filters");
    await expect(side.getByRole("button", { name: /^Tất cả chương/ })).toHaveAttribute("aria-pressed", "true");
    await expect(side.getByRole("button", { name: /^Tất cả mức độ/ })).toHaveAttribute("aria-pressed", "true");

    // Nhóm xuất hiện lại thì bộ lọc cũ không tự bật lại.
    await importCsv(page, ["Câu mới hỏi về mưa?,một,hai,A,Lẻ,,Vận dụng"]);
    await expect(select).toHaveValue("all");
    await expect(page.locator(".ve-q-row")).toHaveCount(4);
  });
}

test("xóa một câu nhưng nhóm đang lọc vẫn còn câu thì giữ bộ lọc", async ({ page }) => {
  await page.goto("/");
  await importCsv(page, ROWS);
  const select = page.getByLabel("Lọc theo chương");
  await select.selectOption("Địa lí");
  await expect(page.locator(".ve-q-row")).toHaveCount(2);
  await deleteFirstVisible(page);
  await expect(page.locator(".ve-q-row")).toHaveCount(1);
  await expect(select).toHaveValue("Địa lí");
});

for (const width of [360, 390]) {
  test(`${width}px: nút Khóa thứ tự, Cho đảo, Xóa cao ít nhất 44px`, async ({ page }) => {
    // Nhập ở màn rộng (điện thoại không có mục "Tải đề lên" này), rồi thu về bề rộng cần đo.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await importCsv(page, ROWS);
    await page.setViewportSize({ width, height: 844 });
    const row = page.locator(".ve-q-row").first();
    await openQuestion(row);
    const size = async (name: string | RegExp) => {
      const box = await row.getByRole("button", { name }).boundingBox();
      expect(box, String(name)).not.toBeNull();
      expect(box!.height, `${String(name)} cao`).toBeGreaterThanOrEqual(44);
      expect(box!.width, `${String(name)} rộng`).toBeGreaterThanOrEqual(44);
    };
    await size("Khóa thứ tự");
    await size(/^Xóa câu /);
    await row.getByRole("button", { name: "Khóa thứ tự" }).click();
    await size("Cho đảo");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });
}
