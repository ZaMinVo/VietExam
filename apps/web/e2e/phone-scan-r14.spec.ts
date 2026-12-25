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
  // Chuyển join_url_base về đúng origin của relay tạm trong test để giữ kết nối SSE trực tiếp và không đè context.route.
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
  session: { sessionId: string; teacherToken: string; cursor: string; receivedCount: number } | null;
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
    const scanNames: string[] = [];
    for (const entry of all) {
      if (typeof entry.key === "string" && entry.key.endsWith("/omrScans") && Array.isArray(entry.value)) {
        scanNames.push(...(entry.value as Array<{ fileName?: string }>).map((s) => String(s.fileName ?? "")));
      }
    }
    const active = all.find((e) => e.key === "__omrActiveScanSession__")?.value as
      | { sessionId: string; teacherToken: string; cursor: string; receivedCount: number }
      | undefined;
    return {
      scanNames,
      session: active
        ? {
            sessionId: active.sessionId,
            teacherToken: active.teacherToken,
            cursor: String(active.cursor ?? ""),
            receivedCount: Number(active.receivedCount ?? 0),
          }
        : null,
    };
  });
}

async function relayAttemptItems(
  relayBase: string,
  session: { sessionId: string; teacherToken: string },
): Promise<Array<{ attempt_id: string; seq: number; rev?: number }>> {
  const res = await fetch(`${relayBase}/v1/sessions/${encodeURIComponent(session.sessionId)}/attempts?after=0`, {
    headers: { authorization: `Bearer ${session.teacherToken}` },
  });
  if (!res.ok) throw new Error(`relay attempts HTTP ${res.status}`);
  const data = (await res.json()) as { items: Array<{ attempt_id: string; seq: number; rev?: number }> };
  return data.items;
}

async function relayAttemptCount(
  relayBase: string,
  session: { sessionId: string; teacherToken: string },
): Promise<number> {
  return (await relayAttemptItems(relayBase, session)).length;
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

for (const badIndex of [1, 2, 3] as const) {
  test(`r14: lỗi ghi IndexedDB đúng 1 lần ở phiếu ${badIndex}/3 trong cùng loạt → đủ 3, không trùng, relay chỉ xóa phiếu đã lưu`, async ({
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
    try {
      const relayBase = `http://127.0.0.1:${relay.port}`;
      const { joinLink } = await createScanSession(page, relayBase);
      const { phoneCtx, phonePage } = await openPhone(browser, joinLink, relayBase);

      // Giữ việc kéo trong lúc điện thoại gửi để 3 phiếu về cùng 1 loạt.
      let attemptsAbortCount = 0;
      await context.route(/\/attempts(\?|$)/, (route) => {
        attemptsAbortCount += 1;
        return route.abort();
      });
      const img = await makeTinyJpeg(phonePage, "#114477");
      await phonePage.getByTestId("scanner-file-input").setInputFiles([
        { name: "batch-1.jpg", mimeType: "image/jpeg", buffer: img },
        { name: "batch-2.jpg", mimeType: "image/jpeg", buffer: img },
        { name: "batch-3.jpg", mimeType: "image/jpeg", buffer: img },
      ]);
      await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("3 đã gửi", { timeout: 15_000 });
      expect(attemptsAbortCount).toBeGreaterThan(0);

      // Giả lập lỗi ghi IndexedDB đúng 1 lần khi lưu phiếu badIndex.
      const targetName = `batch-${badIndex}.jpg`;
      await page.evaluate((target) => {
        const origPut = IDBObjectStore.prototype.put;
        (window as unknown as { __failedOnce: number; __restorePut: () => void }).__failedOnce = 0;
        (window as unknown as { __restorePut: () => void }).__restorePut = () => {
          IDBObjectStore.prototype.put = origPut;
        };
        IDBObjectStore.prototype.put = function (
          this: IDBObjectStore,
          value: unknown,
          key?: IDBValidKey,
        ) {
          const rec = value as { key?: unknown; value?: Array<{ fileName?: string }> } | null;
          if (
            !(window as unknown as { __failedOnce: number }).__failedOnce &&
            String(rec?.key ?? "").endsWith("/omrScans") &&
            rec?.value?.[0]?.fileName === target
          ) {
            (window as unknown as { __failedOnce: number }).__failedOnce = 1;
            throw new DOMException("quota exceeded", "QuotaExceededError");
          }
          return origPut.call(this, value, key);
        };
      }, targetName);

      const beforeMeta = await readOmrMeta(page);
      const beforeItems = await relayAttemptItems(relayBase, beforeMeta.session!);
      expect(beforeItems).toHaveLength(3);

      await context.unroute(/\/attempts(\?|$)/);
      await page.getByTestId("phone-scan-pull-btn").click();

      // Phải cảnh báo chưa lưu được, giữ đúng 1 phiếu chưa lưu trên relay, và lưu được 2 phiếu còn lại.
      await expect(page.getByTestId("phone-scan-panel")).toContainText("Chưa lưu được", { timeout: 15_000 });
      expect(await page.evaluate(() => (window as unknown as { __failedOnce: number }).__failedOnce)).toBe(1);

      const mid = await readOmrMeta(page);
      expect(mid.scanNames.length).toBe(2);
      expect(mid.scanNames).not.toContain(targetName);
      expect(mid.session).not.toBeNull();
      expect(await relayAttemptCount(relayBase, mid.session!)).toBe(1);
      // Với relay trả rev từng phiếu: cursor tiến tới rev của phiếu cuối trong đoạn liên tiếp đã lưu.
      const expectedCursor = badIndex === 1 ? "" : String(beforeItems[badIndex - 2]!.rev);
      expect(mid.session!.cursor).toBe(expectedCursor);

      // Gỡ lỗi giả lập và kéo lại → phải đủ 3 phiếu, không trùng, relay còn 0.
      await page.evaluate(() => (window as unknown as { __restorePut: () => void }).__restorePut());
      await page.getByTestId("phone-scan-pull-btn").click();
      await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(3);

      const after = await readOmrMeta(page);
      expect(after.scanNames.sort()).toEqual(["batch-1.jpg", "batch-2.jpg", "batch-3.jpg"]);
      expect(await relayAttemptCount(relayBase, after.session!)).toBe(0);

      // Tải lại trang vẫn đủ 3 phiếu không trùng.
      await page.reload();
      await expect(page.getByTestId("scan-view").or(page.getByTestId("workflow-steps"))).toBeVisible();
      const reloaded = await readOmrMeta(page);
      expect(reloaded.scanNames.sort()).toEqual(["batch-1.jpg", "batch-2.jpg", "batch-3.jpg"]);

      await phoneCtx.close();
    } finally {
      await relay.close();
    }
  });
}
