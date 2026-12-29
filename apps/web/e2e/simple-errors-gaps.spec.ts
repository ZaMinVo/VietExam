import { expect, test, type Page } from "@playwright/test";
import { openQuestion } from "./bank-view";

const nav = (page: Page, name: RegExp) =>
  page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name }).click();

async function sample(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();
}

test("Số khác đã lưu khác 2 và 4: tải lại trang mở sẵn đúng số", async ({ page }) => {
  await sample(page);
  await nav(page, /^Tạo đề/);
  await page.getByText("Số khác", { exact: true }).click();
  await page.locator("#mix-variant-count").fill("7");
  // Chờ cấu hình ghi xong vào IndexedDB, tránh tải lại cắt ngang giao dịch.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const open = indexedDB.open("vietexam-teacher-db");
            open.onsuccess = () => {
              const db = open.result;
              const all = db.transaction("meta").objectStore("meta").getAll();
              all.onsuccess = () => {
                db.close();
                resolve(JSON.stringify(all.result).includes('"variant_count":7'));
              };
            };
          }),
      ),
    )
    .toBe(true);
  await page.reload();
  await nav(page, /^Tạo đề/);
  await expect(page.locator("#mix-variant-count")).toHaveValue("7");
});

test("Số khác: bấm Trộn đề thử khi nhập sai thì không trộn, lỗi thấy được ở 390", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await sample(page);
  await nav(page, /^Tạo đề/);
  await page.getByText("Số khác", { exact: true }).click();
  await page.locator("#mix-variant-count").fill("21");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByTestId("mix-result")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("Nhập số mã đề từ 1 đến 20.");
  await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
});

test("Mở lại đề đã lưu khi đang chọn Số khác: ô số phải theo đề vừa mở", async ({ page }) => {
  await sample(page);
  await nav(page, /^Tạo đề/);
  await page.getByRole("button", { name: /ma trận/i }).first().click();
  const panel = page.locator(".ant-collapse");
  await panel.locator("input.ant-input-number-input").first().fill("2");
  await page.getByRole("button", { name: /Rút câu theo ma trận/ }).click();
  await page.getByText("Số khác", { exact: true }).click();
  await page.locator("#mix-variant-count").fill("3");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText("Đã tạo và lưu 3 mã đề")).toBeVisible();
  await page.locator("#mix-variant-count").fill("6");
  await page.getByRole("button", { name: /Đề đã tạo trong kho/ }).click();
  await page.getByRole("button", { name: "Mở lại" }).click();
  await expect(page.locator("#mix-variant-count")).toHaveValue("3");
});

test("Xóa câu cuối danh sách bị lỗi: câu báo lỗi nằm trong khung nhìn", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await sample(page);
  await nav(page, /^Kho đề/);
  await page.evaluate(() => {
    IDBObjectStore.prototype.delete = () => {
      throw new DOMException("gia lap", "UnknownError");
    };
  });
  await openQuestion(page.locator(".ve-q-row").last());
  await page.locator(".ve-q-row").last().getByRole("button", { name: /Xóa câu/ }).click();
  await page.locator(".ant-popover").getByRole("button", { name: "Xóa câu" }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Chưa xóa được câu hỏi.");
  await expect(page.locator(".ve-q-row")).toHaveCount(10);
  await expect(alert).toBeInViewport({ ratio: 1 });
});

test("Phiên chụp phiếu mất mạng khi lấy ảnh: câu lỗi phải gọi đúng tên nút trên màn", async ({ page }) => {
  await page.route("**/v1/sessions", (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" },
      body: JSON.stringify({
        session_id: "A".repeat(22), teacher_token: "t".repeat(43),
        join_url_base: "http://127.0.0.1:49999/c", expires_at: new Date(Date.now() + 3600_000).toISOString(),
      }),
    }),
  );
  await page.route("**/v1/sessions/**", (route) => route.abort("failed"));
  await sample(page);
  await nav(page, /^Tạo đề/);
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByTestId("mix-result")).toBeVisible();
  await nav(page, /^Thi giấy/);
  await page.getByTestId("phone-scan-relay-input").fill("http://127.0.0.1:49999");
  await page.getByTestId("phone-scan-start-btn").click();
  await page.getByRole("button", { name: "Kéo ảnh ngay" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "Chưa nhận được" });
  await expect(alert).toBeVisible();
  const named = [...((await alert.textContent()) ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  for (const name of named) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
});

test("390: nút trộn nằm sát đáy màn, bấm ra lỗi thì câu lỗi vẫn thấy, không bị thanh dưới che", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await sample(page);
  await nav(page, /^Tạo đề/);
  await page.getByRole("button", { name: "Bỏ chọn tất cả" }).click();
  const mix = page.getByRole("button", { name: "Trộn đề thử" });
  // Đặt đáy nút ở y = 760, ngay trên thanh điều hướng dưới.
  await mix.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - 760));
  await mix.click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Chưa chọn câu nào.");
  await page.waitForTimeout(500);
  const seen = await alert.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: r.top, bottom: r.bottom, visible: r.top >= 0 && r.bottom <= window.innerHeight && !!top && el.contains(top) };
  });
  expect(seen.visible, JSON.stringify(seen)).toBe(true);
});
