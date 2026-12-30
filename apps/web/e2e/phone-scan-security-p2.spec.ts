import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { encryptBody, importKey, keyFromJoinUrl } from "../../../packages/core/src/crypto";

function bytesToBase64(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes));
}

function makeMinimalJpegHeaderBytes(width: number, height: number): number[] {
  return [
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0,
    0x00, 0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ];
}

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

test("P2 điểm 4: từ chối join_url_base khác origin với relayBase", async ({ page }) => {
  await page.route("http://127.0.0.1:49999/v1/sessions", async (route) => {
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        session_id: "fake-sess-id",
        teacher_token: "fake-token",
        join_url_base: "https://khac.example/c",
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("phone-scan-relay-input").fill("http://127.0.0.1:49999");
  await page.getByTestId("phone-scan-start-btn").click();

  await expect(page.getByText(/khác địa chỉ đã nhập/)).toBeVisible();
  await expect(page.getByTestId("phone-scan-link-input")).toBeHidden();
});

test("P2 điểm 5: từ chối PNG giả JPEG và JPEG > 4000 px trước khi giải nén, vẫn ack và hiện lỗi", async ({ page }) => {
  const relay = await startRelay({
    database: ":memory:",
    port: 0,
    host: "127.0.0.1",
    publicWebUrl: WEB_ORIGIN,
    allowedOrigins: [WEB_ORIGIN],
  });
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    await page.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
      const target = route.request().url().replace(WEB_ORIGIN, relayBase);
      const resp = await route.fetch({ url: target });
      await route.fulfill({ response: resp });
    });
    await page.goto("/");
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();
    await page.getByTestId("phone-scan-relay-input").fill(WEB_ORIGIN);
    await page.getByTestId("phone-scan-start-btn").click();
    const joinLink = await page.getByTestId("phone-scan-link-input").inputValue();
    const sessionId = decodeURIComponent(new URL(joinLink).pathname.replace(/^\/c\//, ""));
    const key = await importKey(keyFromJoinUrl(joinLink)!);

    // 1) PNG bytes giả mạo nhãn JPEG.
    const pngId = randomUUID();
    const pngFake = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const ct1 = await encryptBody(
      key,
      {
        v: 1,
        fileName: "png-gia-jpeg.jpg",
        capturedAt: new Date().toISOString(),
        mime: "image/jpeg",
        imageBase64: bytesToBase64(pngFake),
        width: 100,
        height: 100,
      },
      { field: "attempt", sessionId, attemptId: pngId, seq: 1 },
    );
    await fetch(`${relayBase}/v1/sessions/${sessionId}/attempts/${pngId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seq: 1, submitted: true, ciphertext: ct1 }),
    });

    // 2) JPEG header 12000×12000 px (vượt ngưỡng 4000 px).
    const bigId = randomUUID();
    const bigJpeg = makeMinimalJpegHeaderBytes(12000, 12000);
    const ct2 = await encryptBody(
      key,
      {
        v: 1,
        fileName: "bom-pixel-12000.jpg",
        capturedAt: new Date().toISOString(),
        mime: "image/jpeg",
        imageBase64: bytesToBase64(bigJpeg),
        width: 12000,
        height: 12000,
      },
      { field: "attempt", sessionId, attemptId: bigId, seq: 1 },
    );
    await fetch(`${relayBase}/v1/sessions/${sessionId}/attempts/${bigId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seq: 1, submitted: true, ciphertext: ct2 }),
    });

    await page.getByTestId("phone-scan-pull-btn").click();
    const pngRow = page.locator("li", { hasText: "png-gia-jpeg.jpg" });
    const bigRow = page.locator("li", { hasText: "bom-pixel-12000.jpg" });
    await expect(pngRow).toBeVisible({ timeout: 10_000 });
    await expect(bigRow).toBeVisible({ timeout: 10_000 });
    await expect(pngRow).toHaveAttribute("data-testid", "omr-item-error");
    await expect(bigRow).toHaveAttribute("data-testid", "omr-item-error");
    await expect(pngRow).toContainText(/JPEG/);
    await expect(bigRow).toContainText(/12000×12000 px/);

    // Đã ack cả 2 bản trên relay (không kéo lại mãi).
    const secondPull = page.waitForResponse(
      (res) => res.request().method() === "GET" && res.url().includes(`/v1/sessions/${encodeURIComponent(sessionId)}/attempts`),
    );
    await page.getByTestId("phone-scan-pull-btn").click();
    const secondRes = await secondPull;
    expect(secondRes.ok()).toBe(true);
    const secondBody = (await secondRes.json()) as { items: unknown[] };
    expect(secondBody.items).toHaveLength(0);
    await expect(page.getByText("png-gia-jpeg.jpg")).toHaveCount(1);
    await expect(page.getByText("bom-pixel-12000.jpg")).toHaveCount(1);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await relay.close();
  }
});

test("P2 điểm 6: đóng lỗi 500 giữ token để thử lại; nạp phiên quá expiresAt thì xóa khỏi IndexedDB", async ({ page }) => {
  const relay = await startRelay({
    database: ":memory:",
    port: 0,
    host: "127.0.0.1",
    publicWebUrl: WEB_ORIGIN,
    allowedOrigins: [WEB_ORIGIN],
  });
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    await page.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
      const target = route.request().url().replace(WEB_ORIGIN, relayBase);
      const resp = await route.fetch({ url: target });
      await route.fulfill({ response: resp });
    });
    await page.goto("/");
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();
    await page.getByTestId("phone-scan-relay-input").fill(WEB_ORIGIN);
    await page.getByTestId("phone-scan-start-btn").click();
    await expect(page.getByTestId("phone-scan-link-input")).toBeVisible();

    // Giả lập relay trả 500 khi đóng phiên → phải giữ phiên & token trên máy.
    let failClose = true;
    await page.route(`${WEB_ORIGIN}/v1/sessions/*/close`, async (route) => {
      if (failClose) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
        return;
      }
      const target = route.request().url().replace(WEB_ORIGIN, relayBase);
      const resp = await route.fetch({ url: target });
      await route.fulfill({ response: resp });
    });

    await page.getByTestId("phone-scan-close-btn").click();
    await expect(page.getByText(/Khóa phiên vẫn được giữ trên máy để bạn thử lại/)).toBeVisible();
    await expect(page.getByTestId("phone-scan-link-input")).toBeVisible();

    // Relay hết lỗi → thử lại đóng thành công, xóa khóa khỏi IndexedDB.
    failClose = false;
    await page.getByTestId("phone-scan-close-btn").click();
    await expect(page.getByTestId("phone-scan-link-input")).toBeHidden();

    // Nạp phiên đã quá expiresAt vào IndexedDB → reload phải tự xóa và không khôi phục.
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction("meta", "readwrite");
      tx.objectStore("meta").put({
        key: "__omrActiveScanSession__",
        value: {
          sessionId: "expired-sess",
          teacherToken: "expired-token",
          keyString: "expired-key",
          relayBase: "http://127.0.0.1:12345",
          joinLink: "http://127.0.0.1:12345/c/expired-sess#k=expired-key",
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
          status: "open",
          bankId: "default",
          cursor: "",
          receivedCount: 0,
          rejectedCount: 0,
        },
      });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });

    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();
    await expect(page.getByTestId("phone-scan-link-input")).toBeHidden();

    const storedAfterReload = await page.evaluate(async () => {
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
    expect(storedAfterReload).toBeNull();
  } finally {
    await relay.close();
  }
});
