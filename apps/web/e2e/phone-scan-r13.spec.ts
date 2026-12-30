import { expect, test, type Page } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

async function makeTinyJpeg(page: Page, color = "#224466"): Promise<Buffer> {
  const bytes = await page.evaluate((fill) => {
    const c = document.createElement("canvas");
    c.width = 160;
    c.height = 160;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 160, 160);
    const b64 = c.toDataURL("image/jpeg", 0.7).split(",")[1]!;
    const bin = atob(b64);
    const out: number[] = [];
    for (let i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
    return out;
  }, color);
  return Buffer.from(new Uint8Array(bytes));
}

async function createScanSession(page: Page, relayBase: string): Promise<{ joinLink: string }> {
  // Chuyển join_url_base về đúng origin của relay tạm trong test để giữ kết nối SSE trực tiếp (không bị route.fetch đệm).
  await page.route(`${relayBase}/v1/sessions`, async (route) => {
    const resp = await route.fetch();
    const json = (await resp.json()) as Record<string, unknown>;
    json.join_url_base = `${relayBase}/c`;
    await route.fulfill({ response: resp, json });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("phone-scan-panel")).toBeVisible();
  await page.getByTestId("phone-scan-relay-input").fill(relayBase);
  await page.getByTestId("phone-scan-start-btn").click();
  const linkInput = page.getByTestId("phone-scan-link-input");
  await expect(linkInput).toBeVisible();
  return { joinLink: await linkInput.inputValue() };
}

async function readOmrMeta(page: Page): Promise<{
  scanNames: string[];
  allBankScans: Record<string, string[]>;
  hasActiveSession: boolean;
  cursor: string | null;
}> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const all = await new Promise<Array<{ key: string; value: unknown }>>((resolve, reject) => {
      const r = db.transaction("meta", "readonly").objectStore("meta").getAll();
      r.onsuccess = () => resolve(r.result as Array<{ key: string; value: unknown }>);
      r.onerror = () => reject(r.error);
    });
    db.close();
    const allBankScans: Record<string, string[]> = {};
    const scanNames: string[] = [];
    for (const entry of all) {
      if (typeof entry.key === "string" && entry.key.endsWith("/omrScans") && Array.isArray(entry.value)) {
        const names = (entry.value as Array<{ fileName?: string }>).map((s) => String(s.fileName ?? ""));
        allBankScans[entry.key] = names;
        scanNames.push(...names);
      }
    }
    const active = all.find((e) => e.key === "__omrActiveScanSession__")?.value as
      | { cursor?: string }
      | undefined;
    return {
      scanNames,
      allBankScans,
      hasActiveSession: Boolean(active),
      cursor: active ? String(active.cursor ?? "") : null,
    };
  });
}

async function openPhone(browser: import("@playwright/test").Browser, joinLink: string, relayBase: string) {
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await phoneCtx.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
    const target = route.request().url().replace(WEB_ORIGIN, relayBase);
    const resp = await route.fetch({ url: target });
    await route.fulfill({ response: resp });
  });
  const phonePage = await phoneCtx.newPage();
  await phonePage.goto(joinLink.replace(relayBase, WEB_ORIGIN));
  await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();
  return { phoneCtx, phonePage };
}

test("r13 #1: mở lại tab khi đang ở kho khác vẫn giữ đủ phiếu cũ khi điện thoại gửi thêm", async ({
  context,
  browser,
}) => {
  const relay = await startRelay({
    database: ":memory:",
    port: 0,
    host: "127.0.0.1",
    publicWebUrl: WEB_ORIGIN,
    allowedOrigins: [WEB_ORIGIN],
  });
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const page = await context.newPage();
    const { joinLink } = await createScanSession(page, relayBase);
    const { phoneCtx, phonePage } = await openPhone(browser, joinLink, relayBase);

    const img = await makeTinyJpeg(phonePage, "#114477");
    await phonePage.getByTestId("scanner-file-input").setInputFiles([
      { name: "photo-1.jpg", mimeType: "image/jpeg", buffer: img },
      { name: "photo-2.jpg", mimeType: "image/jpeg", buffer: img },
    ]);
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("2 đã gửi", { timeout: 15_000 });
    await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(2);

    // Tạo và chuyển sang kho khác.
    await page.getByRole("button", { name: "+ Tạo kho" }).click();
    await page.locator("#bank-subject").fill("Toán");
    await page.locator("#bank-grade").fill("10");
    await page.locator("#bank-year").fill("2026–2027");
    await page.getByRole("dialog").getByRole("button", { name: "Tạo kho", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    // Đóng tab giáo viên, điện thoại gửi phiếu thứ 3.
    await page.close();
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "photo-3.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("3 đã gửi", { timeout: 15_000 });

    // Mở lại tab giáo viên (vẫn đang mở kho Toán 10).
    const reopened = await context.newPage();
    await reopened.goto("/");
    await expect
      .poll(async () => (await readOmrMeta(reopened)).scanNames.length, { timeout: 15_000 })
      .toBe(3);
    const meta = await readOmrMeta(reopened);
    expect(meta.scanNames.sort()).toEqual(["photo-1.jpg", "photo-2.jpg", "photo-3.jpg"]);

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});

test("r13 #1b: sau khi khôi phục sao lưu (xóa bộ đệm), phiếu điện thoại mới không ghi đè phiếu cũ", async ({
  page,
  browser,
}) => {
  const relay = await startRelay({
    database: ":memory:",
    port: 0,
    host: "127.0.0.1",
    publicWebUrl: WEB_ORIGIN,
    allowedOrigins: [WEB_ORIGIN],
  });
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const { joinLink } = await createScanSession(page, relayBase);
    const { phoneCtx, phonePage } = await openPhone(browser, joinLink, relayBase);

    const img = await makeTinyJpeg(phonePage, "#225533");
    await phonePage.getByTestId("scanner-file-input").setInputFiles([
      { name: "restore-1.jpg", mimeType: "image/jpeg", buffer: img },
      { name: "restore-2.jpg", mimeType: "image/jpeg", buffer: img },
    ]);
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("2 đã gửi", { timeout: 15_000 });
    await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(2);

    // Mở hộp Sao lưu và tải tệp sao lưu rồi khôi phục lại để kích hoạt handleRestored().
    await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Tải tệp sao lưu (.vietexam)" }).click();
    const download = await downloadPromise;
    const backupPath = await download.path();
    expect(backupPath).toBeTruthy();

    // Tạo kho thứ 2 và chuyển sang đó trước khi khôi phục sao lưu (kích hoạt handleRestored() xóa omrCacheRef).
    await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.getByRole("button", { name: "+ Tạo kho" }).click();
    await page.locator("#bank-subject").fill("Văn");
    await page.locator("#bank-grade").fill("11");
    await page.locator("#bank-year").fill("2026–2027");
    await page.getByRole("dialog").getByRole("button", { name: "Tạo kho", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    // Khôi phục tệp sao lưu (xóa omrCacheRef toàn bộ).
    await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
    await page.locator("#backup-file-upload").setInputFiles(backupPath!);
    await expect(page.getByTestId("backup-preview")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Khôi phục (Gộp)" }).click();
    await expect(page.getByText(/Đã gộp dữ liệu/)).toBeVisible({ timeout: 15_000 });
    await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();

    // Điện thoại gửi phiếu thứ 3 → vẫn phải còn đủ 3 phiếu ở Kho chung.
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "restore-3.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("3 đã gửi", { timeout: 15_000 });
    await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(3);
    expect((await readOmrMeta(page)).scanNames.sort()).toEqual([
      "restore-1.jpg",
      "restore-2.jpg",
      "restore-3.jpg",
    ]);

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});

for (const recoverBy of ["pull", "reload"] as const) {
  test(`r13 #2: ghi IndexedDB lỗi thì không tiến cursor; khôi phục bằng ${recoverBy} kéo lại đủ 1 phiếu không trùng`, async ({
    page,
    browser,
  }) => {
    const relay = await startRelay({
      database: ":memory:",
      port: 0,
      host: "127.0.0.1",
      publicWebUrl: WEB_ORIGIN,
      allowedOrigins: [WEB_ORIGIN],
    });
    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;
      const { joinLink } = await createScanSession(page, relayBase);
      const { phoneCtx, phonePage } = await openPhone(browser, joinLink, relayBase);

      // Giả lập IndexedDB đầy/lỗi khi ghi omrScans.
      await page.evaluate(() => {
        const origPut = IDBObjectStore.prototype.put;
        (window as unknown as { __restorePut: () => void }).__restorePut = () => {
          IDBObjectStore.prototype.put = origPut;
        };
        IDBObjectStore.prototype.put = function (
          this: IDBObjectStore,
          value: unknown,
          key?: IDBValidKey,
        ) {
          if (String((value as { key?: unknown } | null)?.key ?? "").endsWith("/omrScans")) {
            throw new DOMException("quota exceeded", "QuotaExceededError");
          }
          return origPut.call(this, value, key);
        };
      });

      const img = await makeTinyJpeg(phonePage, "#663311");
      await phonePage.getByTestId("scanner-file-input").setInputFiles({
        name: `retry-${recoverBy}.jpg`,
        mimeType: "image/jpeg",
        buffer: img,
      });
      await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });
      await expect(page.getByTestId("phone-scan-panel")).toContainText("Chưa lưu được", { timeout: 15_000 });

      const metaBroken = await readOmrMeta(page);
      expect(metaBroken.scanNames).toEqual([]);
      expect(metaBroken.cursor ?? "").toBe("");

      // Gỡ lỗi IndexedDB và kéo lại / tải lại.
      await page.evaluate(() => (window as unknown as { __restorePut: () => void }).__restorePut());
      if (recoverBy === "pull") {
        await page.getByTestId("phone-scan-pull-btn").click();
      } else {
        await page.reload();
      }

      await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(1);
      expect((await readOmrMeta(page)).scanNames).toEqual([`retry-${recoverBy}.jpg`]);

      await phoneCtx.close();
    } finally {
      await relay.close();
    }
  });
}

test("r13 #3: relay treo ở /close thì Xóa dữ liệu lớp vẫn xóa ngay trên máy", async ({ page, browser }) => {
  const relay = await startRelay({
    database: ":memory:",
    port: 0,
    host: "127.0.0.1",
    publicWebUrl: WEB_ORIGIN,
    allowedOrigins: [WEB_ORIGIN],
  });
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const { joinLink } = await createScanSession(page, relayBase);
    const { phoneCtx, phonePage } = await openPhone(browser, joinLink, relayBase);

    const img = await makeTinyJpeg(phonePage, "#443366");
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "hang-close.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(1);

    // Chặn /close treo vô hạn (không trả lời).
    await page.route("**/close", () => {
      // Cố ý treo.
    });

    await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
    await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();

    // Phải xóa dữ liệu trên máy ngay, không báo thành công xanh khi /close treo, và hiện cảnh báo chờ đóng.
    await expect(page.getByTestId("scan-close-banner")).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId("class-data-notice")).toHaveCount(0);
    const afterClear = await readOmrMeta(page);
    expect(afterClear.scanNames).toEqual([]);
    expect(afterClear.hasActiveSession).toBe(false);

    await expect(page.getByTestId("scan-close-banner")).toContainText("chưa đóng được 1 phiên nhận ảnh", {
      timeout: 8_000,
    });

    await page.reload();
    await expect(page.getByTestId("scan-view").or(page.getByTestId("workflow-steps"))).toBeVisible();
    const afterReload = await readOmrMeta(page);
    expect(afterReload.scanNames).toEqual([]);
    expect(afterReload.hasActiveSession).toBe(false);
    await expect(page.getByTestId("scan-close-banner")).toContainText("chưa đóng được 1 phiên nhận ảnh", {
      timeout: 8_000,
    });

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});
