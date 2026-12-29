import { expect, test, type Page } from "@playwright/test";
import { bankCount, openQuestion } from "./bank-view";

// Khung atlat đợt 2: lọc ở Kho đề, câu thu gọn, đổi kho, câu gần trùng, kho lớn.

const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation").getByRole("button", { name }).first().click();

type Row = [stem: string, chapter: string, level: string];

async function importRows(page: Page, file: string, rows: Row[], message: RegExp = /Đã nhập \d+ câu/) {
  const lines = ["question,A,B,answer,chapter,level", ...rows.map(([s, c, l]) => `"${s}",một,hai,A,"${c}",${l}`)];
  await nav(page, /^Kho đề/);
  await nav(page, /^Tải đề lên/);
  await page
    .locator("#file-upload")
    .setInputFiles({ name: file, mimeType: "text/csv", buffer: Buffer.from(lines.join("\r\n"), "utf8") });
  await expect(page.getByText(message)).toBeVisible();
  await nav(page, /^Kho câu hỏi/);
}

async function createBank(page: Page, subject: string) {
  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  await page.locator("#bank-subject").fill(subject);
  await page.locator("#bank-grade").fill("10");
  await page.locator("#bank-year").fill("2026–2027");
  await page.getByRole("dialog").getByRole("button", { name: "Tạo kho", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

async function selectBank(page: Page, name: string) {
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: name }).click();
}

// 3 + 2 câu có chương, 1 câu chưa gán; mức độ: 2 NB, 2 TH, 1 VD, 1 chưa gán.
const TAGGED: Row[] = [
  ["Thủ đô của Việt Nam là gì?", "Địa lí", "Nhận biết"],
  ["Sông nào chảy qua Huế?", "Địa lí", "Thông hiểu"],
  ["Đỉnh núi cao nhất nước ta tên gì?", "Địa lí", "Nhận biết"],
  ["Chiến thắng Bạch Đằng diễn ra năm nào?", "Lịch sử", "Thông hiểu"],
  ["Ai viết Bình Ngô đại cáo?", "Lịch sử", "Vận dụng"],
  ["Một tuần lễ có mấy ngày?", "", ""],
];

const stems = (page: Page) => page.locator(".ve-q-row .ve-q-stem-preview").allTextContents();
const strip = (page: Page) => page.getByTestId("chapter-color-strip");
const side = (page: Page) => page.getByTestId("bank-sidebar-filters");

test("dải màu, cột trái và ô lọc cho cùng kết quả; tổng các nhóm bằng số câu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await importRows(page, "tag.csv", TAGGED);
  await expect(bankCount(page, "6 câu")).toBeVisible();

  const chapterSelect = page.getByLabel("Lọc theo chương");
  const expected = { "Địa lí": 3, "Lịch sử": 2, __none__: 1 } as const;
  for (const [key, count] of Object.entries(expected)) {
    const sideItem = side(page).locator(`[data-sidebar-chapter="${key}"]`);
    const seg = strip(page).locator(`[data-chapter-key="${key}"]`);
    await expect(sideItem.locator(".ve-side-item-count")).toHaveText(String(count));

    const results: string[][] = [];
    for (const apply of [() => seg.click(), () => sideItem.click(), () => chapterSelect.selectOption(key)]) {
      await chapterSelect.selectOption("all");
      await expect(page.locator(".ve-q-row")).toHaveCount(6);
      await apply();
      await expect(page.locator(".ve-q-row")).toHaveCount(count);
      await expect(chapterSelect).toHaveValue(key);
      await expect(seg).toHaveAttribute("aria-pressed", "true");
      await expect(sideItem).toHaveAttribute("aria-pressed", "true");
      results.push(await stems(page));
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  }
  await chapterSelect.selectOption("all");

  const levelSelect = page.getByLabel("Lọc theo mức độ");
  const levels = { nhan_biet: 2, thong_hieu: 2, van_dung: 1, __none__: 1 } as const;
  for (const [key, count] of Object.entries(levels)) {
    const sideItem = side(page).locator(`[data-sidebar-level="${key}"]`);
    await expect(sideItem.locator(".ve-side-item-count")).toHaveText(String(count));
    await levelSelect.selectOption("all");
    await sideItem.click();
    await expect(levelSelect).toHaveValue(key);
    await expect(page.locator(".ve-q-row")).toHaveCount(count);
    const bySide = await stems(page);
    await levelSelect.selectOption("all");
    await levelSelect.selectOption(key);
    expect(await stems(page)).toEqual(bySide);
  }

  // Kết hợp chương + mức, rồi Xóa lọc trả mọi nơi về "tất cả".
  await levelSelect.selectOption("nhan_biet");
  await strip(page).locator('[data-chapter-key="Địa lí"]').click();
  await expect(page.locator(".ve-q-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Xóa lọc" }).click();
  await expect(page.locator(".ve-q-row")).toHaveCount(6);
  await expect(chapterSelect).toHaveValue("all");
  await expect(levelSelect).toHaveValue("all");
});

test("kho chưa có chương: không có dải màu, cột trái nói rõ, vẫn lọc được mức độ", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
  await nav(page, /^Kho câu hỏi/);
  await expect(page.locator(".ve-q-row")).toHaveCount(10);
  await expect(strip(page)).toHaveCount(0);
  await expect(page.locator(".ve-q-chapter-dot")).toHaveCount(0);
  await expect(side(page).locator("[data-sidebar-chapter]")).toHaveCount(0);
  await expect(side(page)).toContainText("Kho này chưa có câu nào được gán chương.");
  await expect(side(page).locator('[data-sidebar-level="__none__"] .ve-side-item-count')).toHaveText("10");
});

test("câu mặc định đóng; mở mới thấy phương án, đáp án, nút; đóng lại được bằng bàn phím", async ({ page }) => {
  await page.goto("/");
  await importRows(page, "tag.csv", TAGGED);
  const rows = page.locator(".ve-q-row");
  await expect(rows).toHaveCount(6);
  await expect(page.locator('.ve-q-toggle[aria-expanded="false"]')).toHaveCount(6);
  await expect(page.locator(".ve-q-options")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Xóa câu / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Khóa thứ tự" })).toHaveCount(0);

  const first = rows.first();
  const toggle = first.locator(".ve-q-toggle");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(first.locator(".ve-q-opt")).toHaveCount(2);
  await expect(first.locator(".ve-q-opt.is-correct")).toContainText("đáp án đúng");
  await first.getByRole("button", { name: "Khóa thứ tự" }).click();
  await expect(first.getByRole("button", { name: "Cho đảo" })).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(first.getByRole("button", { name: /^Xóa câu / })).toBeVisible();
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("đổi kho: không hiện số, chương, câu mở hay ô báo trùng của kho trước", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await importRows(page, "tag.csv", [...TAGGED, ["Một tuần lễ có mấy ngày", "", ""]]);
  await expect(page.getByTestId("bank-dup-banner")).toContainText("1 cặp");
  await openQuestion(page.locator(".ve-q-row").first());
  await page.getByLabel("Lọc theo chương").selectOption("Địa lí");
  await page.getByLabel("Tìm câu hỏi").fill("sông");

  await createBank(page, "Toán");
  await expect(page.getByText("Kho câu hỏi đang trống")).toBeVisible();
  await expect(page.locator(".ve-bank-count, .ve-q-row")).toHaveCount(0);
  await expect(strip(page)).toHaveCount(0);
  await expect(side(page)).toHaveCount(0);
  await expect(page.getByTestId("bank-dup-banner")).toHaveCount(0);

  await importRows(page, "toan.csv", [["Hai cộng hai bằng mấy?", "Số học", "Nhận biết"]]);
  await expect(bankCount(page, "1 câu")).toBeVisible();
  await expect(side(page).locator("[data-sidebar-chapter]")).toHaveCount(1);
  await expect(page.getByTestId("bank-dup-banner")).toHaveCount(0);

  await selectBank(page, "Kho chung");
  await expect(bankCount(page, "7 câu")).toBeVisible();
  await expect(page.getByLabel("Lọc theo chương")).toHaveValue("all");
  await expect(page.getByLabel("Tìm câu hỏi")).toHaveValue("");
  await expect(page.locator('.ve-q-toggle[aria-expanded="true"]')).toHaveCount(0);
  await expect(side(page)).not.toContainText("Số học");
  await expect(page.getByTestId("bank-dup-banner")).toContainText("1 cặp");
});

test("quyết định câu trùng đã lưu còn nguyên sau khi xóa câu khác, đổi tab và tải lại", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
  await nav(page, /^Kho câu hỏi/);
  const banner = page.getByTestId("bank-dup-banner");
  await expect(banner).toContainText("1 cặp");

  await banner.getByRole("button", { name: "Xem câu bị trùng" }).click();
  const pair = page.getByTestId("duplicate-pair");
  await pair.getByRole("button", { name: "Giữ cả hai" }).click();
  await expect(pair.getByRole("button", { name: "Giữ cả hai" })).toBeDisabled();
  await nav(page, /^Kho câu hỏi/);
  await expect(page.locator(".ve-q-row")).toHaveCount(10);
  await expect(banner).toHaveCount(0);

  // Câu đầu không thuộc cặp trùng.
  const first = page.locator(".ve-q-row").first();
  await openQuestion(first);
  await first.getByRole("button", { name: /^Xóa câu / }).click();
  await page.locator(".ant-popover").getByRole("button", { name: "Xóa câu" }).click();
  await expect(bankCount(page, "9 câu")).toBeVisible();
  await expect(banner).toHaveCount(0);

  await page.reload();
  await nav(page, /^Kho đề/);
  await expect(bankCount(page, "9 câu")).toBeVisible();
  await nav(page, /^Câu bị trùng/);
  await expect(page.getByText("Tìm thấy 1 cặp nghi trùng.")).toBeVisible();
  await expect(pair.getByRole("button", { name: "Giữ cả hai" })).toBeDisabled();
  await nav(page, /^Kho câu hỏi/);
  await expect(banner).toHaveCount(0);
});

test("xóa một câu của cặp trùng chưa duyệt thì ô báo trùng mất", async ({ page }) => {
  await page.goto("/");
  await importRows(page, "trung.csv", [
    ["Một tuần lễ có mấy ngày?", "", ""],
    ["Một tuần lễ có mấy ngày", "", ""],
  ]);
  const banner = page.getByTestId("bank-dup-banner");
  await expect(banner).toContainText("1 cặp");
  const first = page.locator(".ve-q-row").first();
  await openQuestion(first);
  await first.getByRole("button", { name: /^Xóa câu / }).click();
  await page.locator(".ant-popover").getByRole("button", { name: "Xóa câu" }).click();
  await expect(bankCount(page, "1 câu")).toBeVisible();
  await expect(banner).toHaveCount(0);
});

for (const width of [390, 900]) {
  test(`${width}px: đổi được bộ lọc chương và mức độ`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await importRows(page, "tag.csv", TAGGED);
    await page.setViewportSize({ width, height: 844 });
    await page.getByLabel("Lọc theo chương").selectOption("Lịch sử");
    await expect(page.locator(".ve-q-row")).toHaveCount(2);
    await page.getByLabel("Lọc theo mức độ").selectOption("van_dung");
    await expect(page.locator(".ve-q-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Xóa lọc" }).click();
    await expect(page.locator(".ve-q-row")).toHaveCount(6);
    await strip(page).locator('[data-chapter-key="Lịch sử"]').click();
    await expect(page.locator(".ve-q-row")).toHaveCount(2);
  });
}

test("6 bề rộng: Kho đề nhiều chương tên dài, mở câu dài, không tràn ngang", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const long = "Dao động điều hòa và các đại lượng đặc trưng trong chương trình nâng cao";
  await importRows(page, "dai.csv", [
    [`${"Một câu hỏi rất dài ".repeat(20)}${"x".repeat(120)}?`, long, "Nhận biết"],
    ...Array.from({ length: 10 }, (_, i): Row => [`Câu số ${i} hỏi về điều gì ${"khác ".repeat(i)}?`, `${long} ${i}`, "Vận dụng"]),
  ]);
  await openQuestion(page.locator(".ve-q-row").first());
  for (const width of [360, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator(".ve-q-row").first()).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, `${width}`).toBeLessThanOrEqual(1);
  }
});

test("kho 1.000 câu: đếm đúng, lọc được, dò trùng không chặn quá 300 ms", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const words = ["sông", "núi", "điện", "sóng", "hạt", "quang", "nhiệt", "lực", "tốc", "khối"];
  const rows = Array.from({ length: 1000 }, (_, i): Row => {
    const w = String(i).padStart(3, "0").split("").map((d) => words[Number(d)]!);
    return [`Mã ${i}: ${w.join(" ")} liên hệ thế nào với ${w.reverse().join(" và ")} số ${i * 7919}?`, `Chương ${(i % 8) + 1}`, "Nhận biết"];
  });
  // Thân câu dài như đề thật: 4 phương án, mỗi phương án một mệnh đề.
  const long = "làm thay đổi trạng thái của hệ so với lúc ban đầu trong cùng điều kiện";
  const csv = [
    "question,A,B,C,D,answer,chapter,level",
    ...rows.map(([s, c, l], i) => `"${s}","Tăng và ${long} ${i}","Giảm và ${long}","Giữ nguyên, không ${long}","Chưa đủ dữ kiện để kết luận",A,"${c}",${l}`),
  ];
  await nav(page, /^Kho đề/);
  await nav(page, /^Tải đề lên/);
  await page
    .locator("#file-upload")
    .setInputFiles({ name: "lon.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\r\n"), "utf8") });
  await expect(page.getByText(/Đã nhập 1000 câu/)).toBeVisible();
  await nav(page, /^Kho câu hỏi/);
  await expect(bankCount(page, "1000 câu")).toBeVisible();
  await strip(page).locator('[data-chapter-key="Chương 3"]').click();
  await expect(page.getByText("(đang hiện 125 câu)")).toBeVisible();

  // Đo riêng lần dò: tác vụ dài nhất trên luồng chính sau khi bấm "Quét lại".
  await nav(page, /^Câu bị trùng/);
  const rescan = page.getByRole("button", { name: "Quét lại" });
  await expect(rescan).toBeEnabled();
  await page.evaluate(() => {
    const w = window as unknown as { longest: number };
    w.longest = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.longest = Math.max(w.longest, entry.duration);
    }).observe({ entryTypes: ["longtask"] });
  });
  const started = Date.now();
  await rescan.click();
  await expect(rescan).toBeEnabled();
  console.log(`dò trùng 1.000 câu: từ lúc bấm tới khi xong ${Date.now() - started} ms`);
  await page.waitForTimeout(200);
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest);
  console.log(`dò trùng 1.000 câu: tác vụ dài nhất ${longest.toFixed(0)} ms`);
  expect(longest).toBeLessThanOrEqual(300);
});
