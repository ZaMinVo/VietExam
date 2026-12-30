// Thẻ cũ (mở từ trước khi thẻ khác "Xóa dữ liệu lớp") không được ghi lại dữ liệu đã xóa.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmQiwAAAABJRU5ErkJggg==";
const PNG = Buffer.from(Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0)));
const NOTICE = "Dữ liệu lớp đã được xóa ở thẻ khác";

async function openScanTab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("phone-scan-panel")).toBeVisible();
}

async function seed(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction("meta", "readwrite");
    const scan = (n: number) => ({
      id: `scan-seed-${n}`,
      fileName: `seed-${n}.png`,
      source: "file",
      status: "needs_review",
      elapsedMs: 1,
      thumbnailUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      sheet: null,
      confirmed: null,
      errorCode: null,
      errorMessage: null,
    });
    tx.objectStore("meta").put({ key: "default/omrScans", value: [scan(1), scan(2)] });
    tx.objectStore("meta").put({ key: "default/omrRoster", value: "111, 222" });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
}

async function dump(page: Page): Promise<{ scans: string[]; roster: string }> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const store = db.transaction("meta").objectStore("meta");
    const get = (key: string) =>
      new Promise<unknown>((resolve, reject) => {
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result?.value);
        req.onerror = () => reject(req.error);
      });
    const [scans, roster] = await Promise.all([get("default/omrScans"), get("default/omrRoster")]);
    db.close();
    return { scans: ((scans ?? []) as { fileName: string }[]).map((s) => s.fileName), roster: (roster ?? "") as string };
  });
}

/** Thẻ B giữ bản cũ trong bộ nhớ; thẻ A xóa dữ liệu lớp. */
async function setup(context: BrowserContext) {
  const a = await context.newPage();
  await openScanTab(a);
  await seed(a);
  const b = await context.newPage();
  await openScanTab(b);
  await expect(b.getByText("seed-1.png")).toBeVisible();
  await a.reload();
  await openScanTab(a);
  await a.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await a.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
  await expect.poll(() => dump(a)).toEqual({ scans: [], roster: "" });
  await expect(b.getByText("seed-1.png")).toBeVisible();
  return { a, b };
}

/** Sau khi thẻ cũ bị từ chối ghi: kho vẫn trống và bản cũ biến khỏi màn hình. */
async function expectDiscarded(a: Page, b: Page) {
  await b.waitForTimeout(1500);
  expect(await dump(a)).toEqual({ scans: [], roster: "" });
  const notice = b.getByTestId("class-data-notice");
  await expect(notice).toContainText(NOTICE);
  await expect(notice).toHaveClass(/\bbanner-warning\b/);
  await expect(notice).not.toHaveClass(/\bbanner-success\b/);
  await expect(notice).toBeInViewport();
  await expect(b.getByText("seed-1.png")).toHaveCount(0);
  await expect(b.getByText("seed-2.png")).toHaveCount(0);
  await expect(b.getByLabel("Danh sách SBD để đối chiếu")).toHaveValue("");
}

async function upload(page: Page, name: string) {
  await page.getByTestId("omr-file-input").setInputFiles({ name, mimeType: "image/png", buffer: PNG });
}

test("thẻ cũ xóa một phiếu: phiếu còn lại không sống lại, nhập mới vẫn lưu", async ({ context }) => {
  const { a, b } = await setup(context);
  await b.getByRole("button", { name: /^Xóa$/ }).first().click();
  await expectDiscarded(a, b);
  await upload(b, "moi.png");
  await expect.poll(() => dump(a)).toEqual({ scans: ["moi.png"], roster: "" });
});

test("thẻ cũ tải thêm ảnh: phiếu cũ không sống lại, nhập mới vẫn lưu", async ({ context }) => {
  const { a, b } = await setup(context);
  await upload(b, "moi.png");
  await expectDiscarded(a, b);
  await upload(b, "moi-2.png");
  await expect.poll(() => dump(a)).toEqual({ scans: ["moi-2.png"], roster: "" });
});

test("thẻ cũ gõ ô SBD: danh sách cũ không sống lại, nhập mới vẫn lưu", async ({ context }) => {
  const { a, b } = await setup(context);
  const box = b.getByLabel("Danh sách SBD để đối chiếu");
  await box.press("End");
  await box.press("3");
  await expectDiscarded(a, b);
  await box.fill("444");
  await expect.poll(() => dump(a)).toEqual({ scans: [], roster: "444" });
});

test("thẻ cũ gõ nhiều phím vào ô SBD: cảnh báo vẫn còn cho đến khi bấm ×", async ({ context }) => {
  const { a, b } = await setup(context);
  const box = b.getByLabel("Danh sách SBD để đối chiếu");
  await box.press("End");
  await box.pressSequentially("333, 444", { delay: 150 });
  const notice = b.getByTestId("class-data-notice");
  await expect(notice).toContainText(NOTICE);
  await expect(notice).toHaveClass(/\bbanner-warning\b/);
  await expect(notice).not.toHaveClass(/\bbanner-success\b/);
  await expect(notice).toBeInViewport();
  // Lần lưu thành công sau đó không được xóa cảnh báo.
  await upload(b, "moi.png");
  await expect.poll(async () => (await dump(a)).scans).toEqual(["moi.png"]);
  await expect(notice).toBeVisible();
  await expect(notice).toHaveClass(/\bbanner-warning\b/);
  // Bấm × thì tắt được cảnh báo.
  await notice.getByRole("button", { name: "Đóng thông báo" }).click();
  await expect(notice).toHaveCount(0);
});
