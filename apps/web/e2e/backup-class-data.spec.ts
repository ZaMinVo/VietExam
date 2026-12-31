// Change add-class-data-to-backup: cảnh báo khi xuất, xem trước, khôi phục khi còn thẻ khác hoặc lượt ghi chờ. Dữ liệu giả.
import { expect, test, type Page } from "@playwright/test";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmQiwAAAABJRU5ErkJggg==";
const PNG = Buffer.from(Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0)));

const scan = (name: string) => ({
  id: name,
  fileName: `${name}.png`,
  source: "file",
  status: "needs_review",
  elapsedMs: 1,
  thumbnailUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
  sheet: null,
  confirmed: null,
  errorCode: null,
  errorMessage: null,
});

const BACKUP_JSON = JSON.stringify({
    format: "vietexam-backup",
    version: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    banks: [
      {
        id: "default",
        subject: "Kho",
        grade: "chung",
        school_year: "2026",
        name: "Kho chung",
        created_at: "2026-01-01T00:00:00.000Z",
        archived: false,
      },
    ],
    questions: [],
    exams: [],
    media: {},
    meta: [],
    warnings: [],
    sessions: [],
    attempts: [],
    class_data: [{ bank_id: "default", scans: [scan("tu-tep")], roster: "111, 222" }],
});

/** Nén trong trình duyệt, đúng như app làm. */
const gzip = async (page: Page, text: string) =>
  Buffer.from(
    Uint8Array.from(
      await page.evaluate(async (json) => {
        const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
        return [...new Uint8Array(await new Response(stream).arrayBuffer())];
      }, text),
    ),
  );

async function openScanTab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("phone-scan-panel")).toBeVisible();
}

async function restore(page: Page) {
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const buffer = await gzip(page, BACKUP_JSON);
  await page.locator("#backup-file-upload").setInputFiles({ name: "gia.vietexam", mimeType: "application/gzip", buffer });
  const preview = page.getByTestId("backup-preview");
  await expect(preview).toContainText("Phiếu giấy đã quét: 1");
  await expect(preview).toContainText("Danh sách lớp: 1");
  await page.getByRole("dialog").getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await expect(page.getByRole("dialog").getByText(/Đã gộp dữ liệu/)).toBeVisible();
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
}

const storedNames = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("vietexam-teacher-db");
      request.onsuccess = () => resolve(request.result);
    });
    const row = await new Promise<{ value: { fileName: string }[] } | undefined>((resolve) => {
      const request = db.transaction("meta").objectStore("meta").get("default/omrScans");
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return (row?.value ?? []).map((s) => s.fileName).sort();
  });

const upload = (page: Page, name: string) =>
  page.getByTestId("omr-file-input").setInputFiles({ name, mimeType: "image/png", buffer: PNG });

test("cảnh báo nằm cạnh nút xuất khi chọn kèm kết quả và còn đó sau khi bấm xuất", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const warning = page.getByTestId("backup-student-data-warning");
  await expect(warning).toHaveCount(0);
  await page.getByRole("checkbox", { name: /Kèm kết quả/ }).check();
  await expect(warning).toContainText("danh sách lớp");
  await expect(warning).toContainText("không được mã hóa");
  const button = page.getByRole("button", { name: "Tải tệp sao lưu (.vietexam)" });
  const modal = page.locator(".ant-modal");
  // Chờ hiệu ứng mở hộp thoại (ant-zoom-appear) kết thúc trước khi đo vị trí.
  await expect(modal).toHaveCSS("opacity", "1");
  await expect(modal).toHaveCSS("transform", "none");
  await expect(modal).not.toHaveClass(/ant-zoom/);
  const gap = await page.evaluate(() => {
    const w = document.querySelector('[data-testid="backup-student-data-warning"]');
    const b = [...document.querySelectorAll(".ant-modal button")].find((el) =>
      el.textContent?.includes("Tải tệp sao lưu (.vietexam)"),
    );
    if (!w || !b) return null;
    const warningBox = w.getBoundingClientRect();
    const buttonBox = b.getBoundingClientRect();
    return buttonBox.y - (warningBox.y + warningBox.height);
  });
  expect(gap).not.toBeNull();
  expect(gap!).toBeLessThan(24);
  const download = page.waitForEvent("download");
  await button.click();
  await download;
  await expect(warning).toBeVisible();
});

test("khôi phục xong thấy ngay ở thẻ này; thẻ cũ không đè được và tự nạp lại", async ({ context }) => {
  const a = await context.newPage();
  await openScanTab(a);
  const b = await context.newPage();
  await openScanTab(b);

  await restore(a);
  await expect(a.getByText("tu-tep.png")).toBeVisible();
  await expect(a.getByLabel("Danh sách SBD để đối chiếu")).toHaveValue("111, 222");

  await upload(b, "the-cu.png");
  await expect(b.getByTestId("class-data-notice")).toContainText("chưa được lưu");
  await expect(b.getByText("tu-tep.png")).toBeVisible();
  await expect(b.getByLabel("Danh sách SBD để đối chiếu")).toHaveValue("111, 222");
  expect(await storedNames(a)).toEqual(["tu-tep.png"]);

  // Sau khi nạp lại, thẻ cũ lưu bình thường và không mất phiếu vừa khôi phục.
  await upload(b, "nhap-lai.png");
  await expect.poll(() => storedNames(a)).toEqual(["nhap-lai.png", "tu-tep.png"]);
});

test("lượt ghi còn chờ lúc khôi phục không bị mất và không đè phiếu trong tệp", async ({ page }) => {
  await openScanTab(page);
  // Khôi phục ngay sau khi nhận phiếu, không chờ phiếu hiện ra.
  await upload(page, "dang-cho.png");
  await restore(page);
  await expect.poll(() => storedNames(page)).toEqual(["dang-cho.png", "tu-tep.png"]);
  await expect(page.getByText("tu-tep.png")).toBeVisible();
  await expect(page.getByText("dang-cho.png")).toBeVisible();
});

test("phiếu nhận trong lúc đang khôi phục được chờ rồi ghi thêm, không đè phiếu trong tệp", async ({ page }) => {
  await openScanTab(page);
  // Giữ một giao dịch ghi trên store meta để khôi phục đứng chờ cho tới khi thả.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("vietexam-teacher-db");
      request.onsuccess = () => resolve(request.result);
    });
    const store = db.transaction("meta", "readwrite").objectStore("meta");
    const held = window as unknown as { releaseLock?: boolean };
    const spin = () => {
      const request = store.get("x");
      request.onsuccess = () => (held.releaseLock ? db.close() : spin());
    };
    spin();
  });
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  const buffer = await gzip(page, BACKUP_JSON);
  await page.locator("#backup-file-upload").setInputFiles({ name: "gia.vietexam", mimeType: "application/gzip", buffer });
  await page.getByRole("dialog").getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  // Chờ có chủ đích: chưa có dấu hiệu nào trên màn hình khi khôi phục và lượt ghi còn đứng sau khóa.
  await page.waitForTimeout(500);
  await upload(page, "trong-luc.png");
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    (window as unknown as { releaseLock?: boolean }).releaseLock = true;
  });
  await expect(page.getByRole("dialog").getByText(/Đã gộp dữ liệu/)).toBeVisible();
  await expect.poll(() => storedNames(page)).toEqual(["trong-luc.png", "tu-tep.png"]);
});
