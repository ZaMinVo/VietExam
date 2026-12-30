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


async function seedLive(page: Page, relayBase: string) {
  await page.evaluate(async (relayBase) => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open("vietexam-teacher-db"); q.onsuccess = () => r(q.result); });
    const tx = db.transaction(["sessions", "attempts"], "readwrite");
    tx.objectStore("sessions").put({ session_id: "live-old", relay_base: relayBase, teacher_token: "x", expires_at: "2020-01-01T00:00:00Z", created_at: "2020-01-01T00:00:00Z" });
    tx.objectStore("attempts").put({ session_id: "live-old", attempt_id: "a1", student_code: "HS01" });
    await new Promise<void>((r) => { tx.oncomplete = () => r(); });
    db.close();
  }, relayBase);
}
async function countAttempts(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open("vietexam-teacher-db"); q.onsuccess = () => r(q.result); });
    const n = await new Promise<number>((r) => { const q = db.transaction("attempts").objectStore("attempts").count(); q.onsuccess = () => r(q.result); });
    db.close();
    return n;
  });
}

test("probe P1: clear from Thi online with hanging /close, reload after banner", async ({ page }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    await createScanSession(page, relayBase);
    await seedLive(page, relayBase);
    await seedOmrScan(page);
    await page.reload();
    await page.route("**/close", () => {});
    await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi online/ }).click();
    const before = await countAttempts(page);
    expect(before).toBe(1);
    await confirmClearClassData(page);
    await expect(page.getByTestId("scan-close-banner")).toContainText("Đã xóa dữ liệu lớp trên máy");
    const atBanner = await countAttempts(page);
    expect(atBanner).toBe(0);
    await page.reload();
    await page.waitForTimeout(1000);
    expect(await countAttempts(page)).toBe(0);
  } finally {
    await relay.close();
  }
});

test("probe P2: other tab keeps pulling after clear", async ({ context }) => {
  const relay = await startTestRelay();
  try {
    const relayBase = `http://127.0.0.1:${relay.port}`;
    const pageA = await context.newPage();
    const pageB = await context.newPage();
    await openScanTab(pageA);
    await openScanTab(pageB);
    const s1 = await createScanSession(pageA, relayBase, true);
    await pageA.route("**/attempts?*", (r) => r.abort());
    await pageA.route("**/live*", (r) => r.abort());
    expect(await putNewPhoto(relayBase, s1.sessionId)).toBeLessThan(300);
    await seedOmrScan(pageB);
    await pageB.reload();
    await pageB.getByRole("button", { name: /Thi giấy:/ }).click();
    await pageB.getByRole("button", { name: "In & chấm phiếu" }).click();
    await confirmClearClassData(pageB);
    await expect.poll(async () => putNewPhoto(relayBase, s1.sessionId)).toBe(409);
    const cleared = await readLedgerAndActive(pageB);
    await pageA.unroute("**/attempts?*");
    const pullBtn = pageA.getByTestId("phone-scan-pull-btn");
    if (await pullBtn.isVisible().catch(() => false)) {
      await pullBtn.click().catch(() => {});
    }
    await pageA.waitForTimeout(1000);
    const after = await readLedgerAndActive(pageB);
    expect(cleared.activeSessionId).toBeNull();
    expect(after.activeSessionId).toBeNull();
    await expect(pageA.getByTestId("phone-scan-link-input")).toBeHidden();
  } finally {
    await relay.close();
  }
});
