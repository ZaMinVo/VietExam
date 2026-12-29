// Ba lỗi dữ liệu chặn release: xóa một kho, nhập lại CSV ở chế độ gộp, sửa tay sau khi rút ma trận.
import { expect, test, type Page } from "@playwright/test";
import { openQuestion } from "./bank-view";

const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation").getByRole("button", { name }).first().click();

/** Header chỉ hiện mục của bước đang mở: từ bước Trộn đề phải quay về bước 1 trước. */
async function openBankTab(page: Page) {
  await nav(page, /^Kho đề/);
  await nav(page, /^Kho câu hỏi/);
}

function csv(name: string, lines: string[]) {
  return { name, mimeType: "text/csv", buffer: Buffer.from(lines.join("\r\n"), "utf8") };
}

async function createBank(page: Page, subject: string) {
  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  await page.locator("#bank-subject").fill(subject);
  await page.locator("#bank-grade").fill("10");
  await page.locator("#bank-year").fill("2026–2027");
  await page.getByRole("dialog").getByRole("button", { name: "Tạo kho", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator(".ve-bank-bar .ant-select")).toContainText(subject);
}

async function selectBank(page: Page, name: string) {
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: name }).click();
  await expect(page.locator(".ve-bank-bar .ant-select")).toContainText(name);
}

async function importFile(page: Page, file: ReturnType<typeof csv>, message: RegExp) {
  await nav(page, /^Kho đề/);
  await nav(page, /^Tải đề lên/);
  await page.locator("#file-upload").setInputFiles(file);
  await expect(page.getByText(message)).toBeVisible();
}

/** Số bản ghi theo kho, đọc thẳng từ IndexedDB. */
async function countByBank(page: Page, store: "bank_questions" | "exams") {
  return page.evaluate(async (storeName) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const rows = await new Promise<Array<{ bank_id: string }>>((resolve, reject) => {
      const req = db.transaction(storeName).objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.map((r) => r.bank_id).sort();
  }, store);
}

test("'Xóa kho' chỉ xóa câu của kho đang chọn; kho khác và đề giữ nguyên", async ({ page }) => {
  await page.goto("/");

  for (const [subject, stem] of [
    ["Toán", "Một cộng một bằng mấy?"],
    ["Vật lý", "Đơn vị của lực là gì?"],
  ] as const) {
    await createBank(page, subject);
    await importFile(page, csv(`${subject}.csv`, ["question,A,B,answer", `${stem},x,y,A`]), /Đã nhập 1 câu/);
    await nav(page, /^Tạo đề/);
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByTestId("mix-result")).toBeVisible();
  }
  await expect.poll(() => countByBank(page, "exams")).toHaveLength(2);
  const exams = await countByBank(page, "exams");
  expect(await countByBank(page, "bank_questions")).toHaveLength(2);

  await selectBank(page, "Toán");
  await openBankTab(page);
  await page.getByRole("button", { name: "Xóa kho", exact: true }).click();
  await page.getByRole("button", { name: "Xác nhận xóa câu của kho này" }).click();
  await expect(page.getByText(/Chưa có câu hỏi nào/)).toBeVisible();

  await expect.poll(() => countByBank(page, "bank_questions")).toHaveLength(1);
  expect(await countByBank(page, "exams")).toEqual(exams);

  await page.reload();
  await expect(page.locator(".ve-bank-bar .ant-select")).toContainText("Toán");
  await selectBank(page, "Vật lý");
  await openBankTab(page);
  await expect(page.getByText("Đơn vị của lực là gì?")).toBeVisible();

  // Kho vừa làm trống vẫn nhập lại được.
  await selectBank(page, "Toán");
  await importFile(page, csv("lai.csv", ["question,A,B,answer", "Hai cộng hai?,3,4,B"]), /Đã nhập 1 câu/);
  await expect(page.getByText("Không tìm thấy kho câu hỏi")).toHaveCount(0);
});

test("nhập lại ở chế độ gộp giữ cờ giữ thứ tự, chương và mức độ của câu đã có", async ({ page }) => {
  await page.goto("/");
  const tagged = csv("goc.csv", ["question,A,B,answer,chapter,level", "Một cộng một?,1,2,B,Số học,Nhận biết"]);
  await importFile(page, tagged, /Đã nhập 1 câu/);
  await openBankTab(page);
  const row = page.locator(".ve-q-row");
  await openQuestion(row);
  await page.getByRole("button", { name: "Khóa thứ tự" }).click();
  const keep = page.getByRole("button", { name: "Cho đảo" });
  await expect(keep).toBeVisible();

  // Lần hai: tệp không còn cột chapter/level.
  await importFile(page, csv("lai.csv", ["question,A,B,answer", "Một cộng một?,1,2,B"]), /Đã gộp 0 câu mới/);
  await openBankTab(page);
  await openQuestion(row);
  await expect(keep).toBeVisible();
  await page.reload();
  await openBankTab(page);
  await openQuestion(row);
  await expect(keep).toBeVisible();
  await expect(page.getByLabel("Lọc theo chương").locator("option", { hasText: "Số học" })).toHaveCount(1);
});

test("tick thêm câu sau khi rút ma trận thì đề không còn gắn ma trận", async ({ page }) => {
  await page.goto("/");
  await importFile(
    page,
    csv("mt.csv", ["question,A,B,answer", "Câu một?,1,2,A", "Câu hai?,1,2,A", "Câu ba?,1,2,A"]),
    /Đã nhập 3 câu/,
  );
  await nav(page, /^Tạo đề/);
  await page.getByRole("button", { name: /Tạo đề theo ma trận/ }).click();
  const matrix = page.getByTestId("blueprint-panel");
  await matrix.getByLabel("Chưa gán chương - Chưa gán").fill("2");
  await matrix.getByRole("button", { name: "Rút câu theo ma trận" }).click();
  await expect(page.getByRole("heading", { name: "Chọn câu hỏi (2/3)" })).toBeVisible();
  await page.locator(".pick-item input:not(:checked)").check();
  await expect(page.getByRole("heading", { name: "Chọn câu hỏi (3/3)" })).toBeVisible();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();

  await page.getByRole("button", { name: /Đề đã tạo trong kho \(1\)/ }).click();
  const saved = page.getByTestId("saved-exams-list");
  await expect(saved).toContainText("Đề trộn");
  await expect(saved).not.toContainText("Đề ma trận");
});
