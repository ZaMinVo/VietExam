import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { keyFromJoinUrl } from "../../../packages/core/src/crypto";

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

async function routeRelay(context: BrowserContext, relayBase: string, closeRequests: string[]): Promise<void> {
  await context.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
    const req = route.request();
    const url = req.url();
    if (/\/v1\/sessions\/[^/]+\/live(\?.*)?$/.test(url)) {
      await route.abort();
      return;
    }
    if (req.method() === "POST" && /\/v1\/sessions\/[^/]+\/close$/.test(url)) {
      closeRequests.push(url);
    }
    const target = url.replace(WEB_ORIGIN, relayBase);
    const resp = await route.fetch({ url: target });
    await route.fulfill({ response: resp });
  });
}

async function openPaperTab(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("phone-scan-panel")).toBeVisible();
}

async function startPhoneSession(page: Page): Promise<{ joinLink: string; sessionId: string }> {
  await page.getByTestId("phone-scan-relay-input").fill(WEB_ORIGIN);
  await page.getByTestId("phone-scan-start-btn").click();
  const linkInput = page.getByTestId("phone-scan-link-input");
  await expect(linkInput).toBeVisible();
  const joinLink = await linkInput.inputValue();
  const parsed = new URL(joinLink);
  const sessionId = decodeURIComponent(parsed.pathname.replace(/^\/c\//, ""));
  expect(keyFromJoinUrl(joinLink)).toBeTruthy();
  return { joinLink, sessionId };
}

async function makeTinyJpeg(page: Page, color = "#0f4c6b"): Promise<Buffer> {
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

async function readActiveScanSession(page: Page): Promise<unknown> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const val = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction("meta", "readonly");
      const r = tx.objectStore("meta").get("__omrActiveScanSession__");
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return val;
  });
}

async function triggerClearClassData(page: Page): Promise<void> {
  const clearBtn = page.getByRole("button", { name: "Xóa dữ liệu lớp" });
  await expect(clearBtn).toBeVisible();
  await clearBtn.click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
}

test("Xóa dữ liệu lớp (1 tab): gửi đúng 1 lệnh /close lên relay và xóa khóa phiên trên máy", async ({
  context,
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
  const closeRequests: string[] = [];
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    await routeRelay(context, relayBase, closeRequests);

    await page.goto("/");
    await openPaperTab(page);
    const { joinLink, sessionId } = await startPhoneSession(page);

    // Gửi 1 ảnh để đảm bảo có dữ liệu lớp và nút "Xóa dữ liệu lớp" hiển thị.
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await routeRelay(phoneCtx, relayBase, closeRequests);
    const phonePage = await phoneCtx.newPage();
    await phonePage.goto(joinLink.replace(relayBase, WEB_ORIGIN));
    await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();
    const img = await makeTinyJpeg(phonePage);
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "one-tab.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });
    await page.getByTestId("phone-scan-pull-btn").click();
    await expect(page.getByText("one-tab.jpg")).toBeVisible({ timeout: 15_000 });

    await triggerClearClassData(page);
    await expect(page.getByTestId("phone-scan-link-input")).toBeHidden();

    // Relay phải nhận đúng 1 lệnh POST /v1/sessions/:id/close.
    await expect.poll(() => closeRequests.length, { timeout: 5_000 }).toBe(1);
    expect(closeRequests[0]).toContain(`/v1/sessions/${encodeURIComponent(sessionId)}/close`);
    expect(await readActiveScanSession(page)).toBeNull();

    // Phiên trên relay đã đóng: điện thoại gửi thêm ảnh sẽ bị relay từ chối (HTTP 4xx).
    const rejectedUpload = phonePage.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url().includes(`/v1/sessions/${encodeURIComponent(sessionId)}/attempts/`),
      { timeout: 10_000 },
    );
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "after-close.jpg",
      mimeType: "image/jpeg",
      buffer: await makeTinyJpeg(phonePage, "#883322"),
    });
    const uploadRes = await rejectedUpload;
    expect(uploadRes.status()).toBeGreaterThanOrEqual(400);
    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});

test("Xóa dữ liệu lớp (2 tab): gửi /close, tab kia bỏ phiên và không ghi lại khóa phiên vào IndexedDB", async ({
  context,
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
  const closeRequests: string[] = [];
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    await routeRelay(context, relayBase, closeRequests);

    // Tab A tạo phiên nhận ảnh và nhận 1 phiếu từ điện thoại.
    await page.goto("/");
    await openPaperTab(page);
    const { joinLink, sessionId } = await startPhoneSession(page);

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await routeRelay(phoneCtx, relayBase, closeRequests);
    const phonePage = await phoneCtx.newPage();
    await phonePage.goto(joinLink.replace(relayBase, WEB_ORIGIN));
    await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();
    const img = await makeTinyJpeg(phonePage);
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "two-tab.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });
    await page.getByTestId("phone-scan-pull-btn").click();
    await expect(page.getByText("two-tab.jpg")).toBeVisible({ timeout: 15_000 });

    // Tab B mở cùng ứng dụng, sau đó bấm "Xóa dữ liệu lớp".
    const pageB = await context.newPage();
    await pageB.goto("/");
    await openPaperTab(pageB);
    await expect(pageB.getByTestId("phone-scan-link-input")).toHaveValue(joinLink);

    await triggerClearClassData(pageB);
    await expect(pageB.getByTestId("phone-scan-link-input")).toBeHidden();

    // Relay phải nhận đúng 1 lệnh /close.
    await expect.poll(() => closeRequests.length, { timeout: 5_000 }).toBe(1);
    expect(closeRequests[0]).toContain(`/v1/sessions/${encodeURIComponent(sessionId)}/close`);

    // Tab A (đang giữ phiên) phải nhận BroadcastChannel, bỏ phiên và không ghi lại khóa phiên.
    await expect(page.getByTestId("phone-scan-link-input")).toBeHidden({ timeout: 5_000 });
    await page.waitForTimeout(500);
    expect(await readActiveScanSession(page)).toBeNull();
    expect(await readActiveScanSession(pageB)).toBeNull();

    // Phiên trên relay đã đóng: điện thoại gửi thêm ảnh sẽ bị relay từ chối (HTTP 4xx).
    const rejectedUpload = phonePage.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url().includes(`/v1/sessions/${encodeURIComponent(sessionId)}/attempts/`),
      { timeout: 10_000 },
    );
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "after-close-2.jpg",
      mimeType: "image/jpeg",
      buffer: await makeTinyJpeg(phonePage, "#883322"),
    });
    const uploadRes = await rejectedUpload;
    expect(uploadRes.status()).toBeGreaterThanOrEqual(400);
    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});
