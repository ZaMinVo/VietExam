import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { encryptBody, importKey, keyFromJoinUrl } from "../../../packages/core/src/crypto";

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

async function createScanSession(page: Page, relayBase: string): Promise<{ joinLink: string; sessionId: string; keyStr: string }> {
  await page.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
    const target = route.request().url().replace(WEB_ORIGIN, relayBase);
    const resp = await route.fetch({ url: target });
    await route.fulfill({ response: resp });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("phone-scan-panel")).toBeVisible();
  await page.getByTestId("phone-scan-relay-input").fill(WEB_ORIGIN);
  await page.getByTestId("phone-scan-start-btn").click();
  const linkInput = page.getByTestId("phone-scan-link-input");
  await expect(linkInput).toBeVisible();
  const joinLink = await linkInput.inputValue();
  const parsed = new URL(joinLink);
  const sessionId = decodeURIComponent(parsed.pathname.replace(/^\/c\//, ""));
  const keyStr = keyFromJoinUrl(joinLink)!;
  return { joinLink, sessionId, keyStr };
}

test("r10 #1 + #6: phiên scan sống qua đổi tab/tải lại, Đóng phiên xóa khóa, Xóa dữ liệu lớp đóng phiên scan", async ({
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

    // Đổi sang tab Trộn đề (rời tab Chấm phiếu).
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Tạo đề/ }).click();

    // Điện thoại gửi 1 ảnh trong lúc giáo viên đang ở tab Trộn đề.
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await phoneCtx.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
      const target = route.request().url().replace(WEB_ORIGIN, relayBase);
      const resp = await route.fetch({ url: target });
      await route.fulfill({ response: resp });
    });
    const phonePage = await phoneCtx.newPage();
    await phonePage.goto(joinLink.replace(relayBase, WEB_ORIGIN));
    await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();
    const img = await makeTinyJpeg(phonePage);
    await phonePage.getByTestId("scanner-file-input").setInputFiles({ name: "tab-switch.jpg", mimeType: "image/jpeg", buffer: img });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });

    // Đợi kéo nền khi giáo viên đang ở tab khác, rồi tải lại trang giáo viên.
    await page.waitForTimeout(800);
    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();

    // Phiên vẫn còn sau reload (khóa+token lưu trong IndexedDB).
    await expect(page.getByTestId("phone-scan-link-input")).toBeVisible();
    await expect(page.getByTestId("phone-scan-link-input")).toHaveValue(joinLink);
    // Ảnh gửi trong lúc rời tab phải có trong danh sách.
    await expect(page.getByText("tab-switch.jpg")).toBeVisible({ timeout: 15_000 });

    // Xóa dữ liệu lớp phải đóng & xóa luôn phiên scan trong IndexedDB.
    await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
    await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
    await expect(page.getByTestId("phone-scan-link-input")).toBeHidden();

    const activeAfterClear = await page.evaluate(async () => {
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
    expect(activeAfterClear).toBeNull();

    // Tạo phiên mới và bấm "Đóng phiên" → xóa khóa khỏi IndexedDB.
    await page.getByTestId("phone-scan-start-btn").click();
    await expect(page.getByTestId("phone-scan-link-input")).toBeVisible();
    await page.getByTestId("phone-scan-close-btn").click();
    await expect(page.getByTestId("phone-scan-link-input")).toBeHidden();

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});

test("r10 #2, #4, #5: chọn 6 ảnh mạng chậm gửi đủ 6/6, 507 tự thử lại, tải lại /c vẫn gửi được", async ({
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

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let putCount = 0;
    await phoneCtx.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
      const req = route.request();
      const target = req.url().replace(WEB_ORIGIN, relayBase);
      if (req.method() === "PUT") {
        putCount += 1;
        // #4: 2 lần đầu trả 507 (đầy bộ nhớ tạm), các lần sau trễ 200ms rồi trả 200.
        if (putCount <= 2) {
          await route.fulfill({
            status: 507,
            contentType: "application/json",
            body: JSON.stringify({ error: "storage_full" }),
          });
          return;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      const resp = await route.fetch({ url: target });
      await route.fulfill({ response: resp });
    });

    const phonePage = await phoneCtx.newPage();
    await phonePage.goto(joinLink.replace(relayBase, WEB_ORIGIN));
    await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();
    expect(phonePage.url()).not.toContain("#k=");

    // #5: Tải lại /c sau khi #k= đã bị xóa khỏi thanh địa chỉ → vẫn hợp lệ!
    await phonePage.reload();
    await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();
    await expect(phonePage.getByTestId("scanner-file-input")).toBeAttached();

    // #2: Chọn 6 ảnh cùng lúc trong khi mạng chậm + gặp 2 lần 507 → phải tự gửi đủ 6/6, không kẹt!
    const img = await makeTinyJpeg(phonePage, "#0f4c6b");
    await phonePage.getByTestId("scanner-file-input").setInputFiles(
      [1, 2, 3, 4, 5, 6].map((n) => ({
        name: `batch-${n}.jpg`,
        mimeType: "image/jpeg",
        buffer: img,
      })),
    );
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("6 đã gửi", { timeout: 25_000 });
    await expect(phonePage.getByTestId("scanner-pending-count")).toBeHidden();

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});

test("r10 #3: ảnh giải mã đúng khóa nhưng hỏng dữ liệu ảnh → hiện phiếu lỗi, không báo sai 'không giải mã được'", async ({
  page,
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
    const { sessionId, keyStr } = await createScanSession(page, relayBase);
    const key = await importKey(keyStr);

    // Gửi bản mã HỢP LỆ (đúng khóa) nhưng nội dung imageBase64 không phải ảnh JPEG hợp lệ → decode lỗi.
    const attemptId = randomUUID();
    const ct = await encryptBody(
      key,
      {
        v: 1,
        fileName: "anh-hong-doc.jpg",
        capturedAt: new Date().toISOString(),
        mime: "image/jpeg",
        imageBase64: "AAAA",
        width: 1,
        height: 1,
      },
      { field: "attempt", sessionId, attemptId, seq: 1 },
    );
    const res = await fetch(`${relayBase}/v1/sessions/${sessionId}/attempts/${attemptId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seq: 1, submitted: true, ciphertext: ct }),
    });
    expect(res.status).toBe(200);

    await page.getByTestId("phone-scan-pull-btn").click();
    // Phải hiện trong danh sách phiếu lỗi (để giáo viên biết) và KHÔNG báo sai "không giải mã được".
    await expect(page.getByText("anh-hong-doc.jpg")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("omr-item-error")).toBeVisible();
    await expect(page.getByTestId("phone-scan-rejected-alert")).toBeHidden();
  } finally {
    await relay.close();
  }
});
