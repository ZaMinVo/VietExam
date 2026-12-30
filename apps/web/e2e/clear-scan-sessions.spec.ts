import { expect, test, type Page } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

async function startTestRelay() {
  return startRelay({
    database: ":memory:",
    port: 0,
    host: "127.0.0.1",
    publicWebUrl: WEB_ORIGIN,
    allowedOrigins: [WEB_ORIGIN],
  });
}

async function openScanTab(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("phone-scan-panel")).toBeVisible();
}

async function createScanSession(
  page: Page,
  relayBase: string,
  skipOpen = false,
): Promise<{ sessionId: string; joinLink: string; teacherToken: string }> {
  let capturedSessionId = "";
  let capturedToken = "";
  await page.route(`${relayBase}/v1/sessions`, async (route) => {
    const resp = await route.fetch();
    const json = (await resp.json()) as Record<string, unknown>;
    capturedSessionId = String(json.session_id ?? "");
    capturedToken = String(json.teacher_token ?? "");
    json.join_url_base = `${relayBase}/c`;
    await route.fulfill({ response: resp, json });
  });
  if (!skipOpen) {
    await openScanTab(page);
  }
  await page.getByTestId("phone-scan-relay-input").fill(relayBase);
  await page.getByTestId("phone-scan-start-btn").click();
  const linkInput = page.getByTestId("phone-scan-link-input");
  await expect(linkInput).toBeVisible();
  const joinLink = await linkInput.inputValue();
  return { sessionId: capturedSessionId, joinLink, teacherToken: capturedToken };
}

async function putNewPhoto(relayBase: string, sessionId: string): Promise<number> {
  const attemptId = crypto.randomUUID();
  const res = await fetch(
    `${relayBase}/v1/sessions/${encodeURIComponent(sessionId)}/attempts/${encodeURIComponent(attemptId)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seq: 1,
        submitted: true,
        ciphertext: "ZmFrZS1lbmNyeXB0ZWQtcGhvdG8=",
      }),
    },
  );
  return res.status;
}

async function readLedgerAndActive(page: Page): Promise<{
  ledgerKeys: string[];
  ledgerEntries: Array<{ key: string; value: { sessionId?: string; closeRequested?: boolean; relayBase?: string } }>;
  activeSessionId: string | null;
  scanCount: number;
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
    const ledgerEntries = all
      .filter((e) => typeof e.key === "string" && e.key.startsWith("__omrScanSession__/"))
      .map((e) => ({
        key: String(e.key),
        value: (e.value ?? {}) as { sessionId?: string; closeRequested?: boolean; relayBase?: string },
      }));
    const active = all.find((e) => e.key === "__omrActiveScanSession__")?.value as
      | { sessionId?: string }
      | undefined;
    const scanCount = all
      .filter((e) => typeof e.key === "string" && e.key.endsWith("/omrScans") && Array.isArray(e.value))
      .reduce((n, e) => n + (e.value as unknown[]).length, 0);
    return {
      ledgerKeys: ledgerEntries.map((e) => e.key),
      ledgerEntries,
      activeSessionId: active?.sessionId ?? null,
      scanCount,
    };
  });
}

async function seedOmrScan(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put({
      key: "default/omrScans",
      value: [
        {
          id: "scan-seed-1",
          fileName: "seed.png",
          source: "file",
          status: "needs_review",
          elapsedMs: 100,
          thumbnailUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
          sheet: null,
          confirmed: null,
          errorCode: null,
          errorMessage: null,
        },
      ],
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
}

async function confirmClearClassData(page: Page) {
  await page.getByRole("button", { name: "Xóa dữ liệu lớp" }).click();
  await page.getByTestId("clear-class-dialog").getByRole("button", { name: "Xác nhận xóa dữ liệu lớp" }).click();
}

test("case 1: A creates S1, B creates S2, close A, clear in B -> both rejected", async ({ context }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    await openScanTab(pageA);
    await openScanTab(pageB);

    const s1 = await createScanSession(pageA, relayBase, true);
    expect(s1.sessionId).toBeTruthy();

    const s2 = await createScanSession(pageB, relayBase, true);
    expect(s2.sessionId).toBeTruthy();
    expect(s2.sessionId).not.toBe(s1.sessionId);

    await pageA.close();
    await seedOmrScan(pageB);
    await pageB.reload();
    await pageB.getByRole("button", { name: /Thi giấy:/ }).click();
    await pageB.getByRole("button", { name: "In & chấm phiếu" }).click();
    await confirmClearClassData(pageB);

    await expect.poll(async () => putNewPhoto(relayBase, s1.sessionId), { timeout: 10_000 }).toBe(409);
    await expect.poll(async () => putNewPhoto(relayBase, s2.sessionId), { timeout: 10_000 }).toBe(409);
    await expect.poll(async () => (await readLedgerAndActive(pageB)).ledgerKeys.length, { timeout: 10_000 }).toBe(0);
  } finally {
    await relay.close();
  }
});

test("case 2: A creates S1, B creates S2, reload A, clear in B -> both rejected", async ({ context }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    await openScanTab(pageA);
    await openScanTab(pageB);

    const s1 = await createScanSession(pageA, relayBase, true);
    const s2 = await createScanSession(pageB, relayBase, true);

    await pageA.reload();
    await seedOmrScan(pageB);
    await pageB.reload();
    await pageB.getByRole("button", { name: /Thi giấy:/ }).click();
    await pageB.getByRole("button", { name: "In & chấm phiếu" }).click();
    await confirmClearClassData(pageB);

    await expect.poll(async () => putNewPhoto(relayBase, s1.sessionId), { timeout: 10_000 }).toBe(409);
    await expect.poll(async () => putNewPhoto(relayBase, s2.sessionId), { timeout: 10_000 }).toBe(409);
  } finally {
    await relay.close();
  }
});

test("case 3: /close returns 500 -> warning shown, no success notice; retry closes session", async ({ page }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const s1 = await createScanSession(page, relayBase);
    await seedOmrScan(page);
    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();

    let failClose = true;
    await page.route(`${relayBase}/v1/sessions/*/close`, async (route) => {
      if (failClose) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
      } else {
        await route.continue();
      }
    });

    await confirmClearClassData(page);

    const banner = page.getByTestId("scan-close-banner");
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText("chưa đóng được 1 phiên nhận ảnh");
    await expect(page.getByTestId("class-data-notice")).toHaveCount(0);
    // Warning must stay visible across tabs.
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Kho đề/ }).click();
    await expect(banner).toBeVisible();

    // Still open on relay.
    expect(await putNewPhoto(relayBase, s1.sessionId)).toBe(200);

    // Retry succeeds.
    failClose = false;
    await page.getByTestId("retry-close-scan-btn").click();
    await expect(banner).toContainText("Đã đóng mọi phiên nhận ảnh trên máy chủ.", { timeout: 10_000 });
    expect(await putNewPhoto(relayBase, s1.sessionId)).toBe(409);
    expect((await readLedgerAndActive(page)).ledgerKeys).toEqual([]);
  } finally {
    await relay.close();
  }
});

test("case 4: offline when clearing, reload, back online -> warning persists then auto-closes", async ({
  context,
  page,
}) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const s1 = await createScanSession(page, relayBase);
    await seedOmrScan(page);
    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();

    await context.setOffline(true);
    await confirmClearClassData(page);

    const banner = page.getByTestId("scan-close-banner");
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText("chưa đóng được 1 phiên nhận ảnh");
    await expect(page.getByTestId("class-data-notice")).toHaveCount(0);
    expect((await readLedgerAndActive(page)).scanCount).toBe(0);

    // Reload while still offline: warning persists.
    await context.setOffline(false);
    await page.route(`${relayBase}/v1/sessions/*/close`, async (route) => {
      await route.abort("failed");
    });
    await page.reload();
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText("chưa đóng được 1 phiên nhận ảnh");

    // Back online (remove abort route and dispatch online event).
    await page.unroute(`${relayBase}/v1/sessions/*/close`);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));

    await expect.poll(async () => putNewPhoto(relayBase, s1.sessionId), { timeout: 10_000 }).toBe(409);
    await expect(banner).toContainText("Đã đóng mọi phiên nhận ảnh trên máy chủ.", { timeout: 10_000 });
  } finally {
    await relay.close();
  }
});

test("case 5: clearing in B while A is creating a session -> A hides QR and session is closed", async ({
  context,
}) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    await openScanTab(pageA);
    await openScanTab(pageB);
    await seedOmrScan(pageB);
    await pageB.reload();
    await pageB.getByRole("button", { name: /Thi giấy:/ }).click();
    await pageB.getByRole("button", { name: "In & chấm phiếu" }).click();

    let capturedSessionId = "";
    let releaseCreate!: () => void;
    const createPaused = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    let createArrived!: () => void;
    const waitCreateArrived = new Promise<void>((resolve) => {
      createArrived = resolve;
    });

    await pageA.route(`${relayBase}/v1/sessions`, async (route) => {
      const resp = await route.fetch();
      const json = (await resp.json()) as Record<string, unknown>;
      capturedSessionId = String(json.session_id ?? "");
      json.join_url_base = `${relayBase}/c`;
      createArrived();
      await createPaused;
      await route.fulfill({ response: resp, json });
    });

    await pageA.getByTestId("phone-scan-relay-input").fill(relayBase);
    await pageA.getByTestId("phone-scan-start-btn").click();
    await waitCreateArrived;

    // Clear in Tab B while Tab A's POST /sessions is in flight.
    await confirmClearClassData(pageB);
    await expect.poll(async () => (await readLedgerAndActive(pageB)).scanCount, { timeout: 10_000 }).toBe(0);

    // Let Tab A's POST /sessions response return.
    releaseCreate();

    await expect.poll(async () => putNewPhoto(relayBase, capturedSessionId), { timeout: 10_000 }).toBe(409);
    await expect(pageA.getByTestId("phone-scan-link-input")).toHaveCount(0);
  } finally {
    await relay.close();
  }
});

test("case 6: only legacy __omrActiveScanSession__ exists -> clear closes it", async ({ page }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const createResp = await fetch(`${relayBase}/v1/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "scan",
        exam_ciphertext: "ZXhhbQ==",
        ends_at: new Date(Date.now() + 3600_000).toISOString(),
      }),
    });
    const created = (await createResp.json()) as {
      session_id: string;
      teacher_token: string;
      expires_at: string;
    };

    await openScanTab(page);
    await seedOmrScan(page);
    await page.evaluate(
      async ({ relayBase, created }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open("vietexam-teacher-db");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction("meta", "readwrite");
        tx.objectStore("meta").put({
          key: "__omrActiveScanSession__",
          value: {
            sessionId: created.session_id,
            teacherToken: created.teacher_token,
            keyString: "dummy-key",
            relayBase,
            joinLink: `${relayBase}/c/${created.session_id}#k=dummy-key`,
            expiresAt: created.expires_at,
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
      },
      { relayBase, created },
    );

    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();
    await confirmClearClassData(page);

    await expect.poll(async () => putNewPhoto(relayBase, created.session_id), { timeout: 10_000 }).toBe(409);
  } finally {
    await relay.close();
  }
});

test("case 7: /close returns 404 HTML -> ledger row kept and warning shown", async ({ page }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const s1 = await createScanSession(page, relayBase);
    await seedOmrScan(page);
    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();

    await page.route(`${relayBase}/v1/sessions/*/close`, async (route) => {
      await route.fulfill({ status: 404, contentType: "text/html", body: "<html><body>Not Found</body></html>" });
    });

    await confirmClearClassData(page);

    const banner = page.getByTestId("scan-close-banner");
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toContainText("chưa đóng được 1 phiên nhận ảnh");
    await expect(page.getByTestId("class-data-notice")).toHaveCount(0);
    const state = await readLedgerAndActive(page);
    expect(state.ledgerKeys).toContain(`__omrScanSession__/${s1.sessionId}`);
    expect(await putNewPhoto(relayBase, s1.sessionId)).toBe(200);
  } finally {
    await relay.close();
  }
});

test("case 8: A closes S1 while storage holds S2 -> S2 stays after reload", async ({ context }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    await openScanTab(pageA);
    await openScanTab(pageB);

    const s1 = await createScanSession(pageA, relayBase, true);
    const s2 = await createScanSession(pageB, relayBase, true);

    // Tab A still shows S1 and clicks "Đóng phiên".
    await expect(pageA.getByTestId("phone-scan-link-input")).toHaveValue(s1.joinLink);
    await pageA.getByTestId("phone-scan-close-btn").click();
    await expect(pageA.getByTestId("phone-scan-start-btn")).toBeVisible({ timeout: 10_000 });

    // S1 is closed on relay, S2 is still open and persisted after reload.
    expect(await putNewPhoto(relayBase, s1.sessionId)).toBe(409);
    expect(await putNewPhoto(relayBase, s2.sessionId)).toBe(200);

    await pageB.reload();
    await pageB.getByRole("button", { name: /Thi giấy:/ }).click();
    await pageB.getByRole("button", { name: "In & chấm phiếu" }).click();
    await expect(pageB.getByTestId("phone-scan-link-input")).toHaveValue(s2.joinLink);
    const state = await readLedgerAndActive(pageB);
    expect(state.activeSessionId).toBe(s2.sessionId);
    expect(state.ledgerKeys).toContain(`__omrScanSession__/${s2.sessionId}`);
    expect(state.ledgerKeys).not.toContain(`__omrScanSession__/${s1.sessionId}`);
  } finally {
    await relay.close();
  }
});

test("case 9: clear transaction fails -> data and session remain, error shown", async ({ page }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const s1 = await createScanSession(page, relayBase);
    await seedOmrScan(page);
    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();
    await expect(page.getByTestId("phone-scan-link-input")).toHaveValue(s1.joinLink);

    await page.evaluate(() => {
      IDBObjectStore.prototype.delete = function () {
        throw new DOMException("gia lap loi xoa", "UnknownError");
      };
    });

    await confirmClearClassData(page);

    await expect(page.getByTestId("class-data-error")).toBeVisible();
    await expect(page.getByTestId("class-data-error")).toContainText("Không thể xóa dữ liệu lớp");
    await expect(page.getByTestId("class-data-notice")).toHaveCount(0);
    await expect(page.getByTestId("scan-close-banner")).toHaveCount(0);
    expect(await putNewPhoto(relayBase, s1.sessionId)).toBe(200);
    const state = await readLedgerAndActive(page);
    expect(state.scanCount).toBe(1);
    expect(state.activeSessionId).toBe(s1.sessionId);
  } finally {
    await relay.close();
  }
});
