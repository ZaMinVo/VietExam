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

async function relayListAttempts(
  relayBase: string,
  session: { sessionId: string; teacherToken: string },
): Promise<{ items: Array<{ attempt_id: string; seq: number; rev?: number }>; cursor: string }> {
  const res = await fetch(`${relayBase}/v1/sessions/${encodeURIComponent(session.sessionId)}/attempts?after=0`, {
    headers: { authorization: `Bearer ${session.teacherToken}` },
  });
  if (!res.ok) throw new Error(`relay attempts HTTP ${res.status}`);
  return (await res.json()) as {
    items: Array<{ attempt_id: string; seq: number; rev?: number }>;
    cursor: string;
  };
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

async function installFailOnceOnFile(page: Page, targetName: string) {
  await page.evaluate((target) => {
    const origPut = IDBObjectStore.prototype.put;
    const w = window as unknown as { __failedOnce: number; __restorePut: () => void };
    w.__failedOnce = 0;
    w.__restorePut = () => {
      IDBObjectStore.prototype.put = origPut;
    };
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const rec = value as { key?: unknown; value?: Array<{ fileName?: string }> } | null;
      if (
        !w.__failedOnce &&
        String(rec?.key ?? "").endsWith("/omrScans") &&
        rec?.value?.[0]?.fileName === target
      ) {
        w.__failedOnce = 1;
        throw new DOMException("quota exceeded", "QuotaExceededError");
      }
      return origPut.call(this, value, key);
    };
  }, targetName);
}

test.describe("1b: ack và tiến cursor theo rev từng phiếu", () => {
  test("a) 3 phiếu, phiếu 2 lỗi lưu → ack phiếu 1 ngay, cursor = rev phiếu 1, kéo lại đủ 3 không trùng", async ({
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

      // Giữ việc kéo trong lúc điện thoại gửi để cả 3 phiếu về cùng 1 loạt.
      await context.route(/\/attempts(\?|$)/, (route) => route.abort());
      const img = await makeTinyJpeg(phonePage, "#114477");
      await phonePage.getByTestId("scanner-file-input").setInputFiles([
        { name: "rev-1.jpg", mimeType: "image/jpeg", buffer: img },
        { name: "rev-2.jpg", mimeType: "image/jpeg", buffer: img },
        { name: "rev-3.jpg", mimeType: "image/jpeg", buffer: img },
      ]);
      await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("3 đã gửi", { timeout: 15_000 });

      const initMeta = await readOmrMeta(page);
      const relayBefore = await relayListAttempts(relayBase, initMeta.session!);
      expect(relayBefore.items).toHaveLength(3);
      const [item1, item2, item3] = relayBefore.items;
      expect(typeof item1!.rev).toBe("number");
      expect(typeof item2!.rev).toBe("number");
      expect(typeof item3!.rev).toBe("number");

      // Ghi nhận các request after=... và body ack từ máy giáo viên.
      const afterQueries: string[] = [];
      const ackBodies: Array<{ attempt_ids: Array<{ attempt_id: string; seq: number }> }> = [];
      // Cài lỗi ghi và interceptor trước khi mở lại route /attempts để tránh lượt kéo tự động lọt vào khe.
      await installFailOnceOnFile(page, "rev-2.jpg");
      await context.route(/\/ack$/, async (route) => {
        const raw = route.request().postData() ?? "{}";
        ackBodies.push(JSON.parse(raw) as { attempt_ids: Array<{ attempt_id: string; seq: number }> });
        await route.continue();
      });
      await context.route(/\/attempts(\?|$)/, async (route) => {
        const u = new URL(route.request().url());
        afterQueries.push(u.searchParams.get("after") ?? "");
        await route.continue();
      });

      await page.getByTestId("phone-scan-pull-btn").click();

      await expect(page.getByTestId("phone-scan-panel")).toContainText("Chưa lưu được", { timeout: 15_000 });
      expect(await page.evaluate(() => (window as unknown as { __failedOnce: number }).__failedOnce)).toBe(1);

      // Phiếu 1 được ack ngay; phiếu 2 KHÔNG được ack; cursor tiến tới đúng rev của phiếu 1.
      expect(ackBodies.length).toBeGreaterThanOrEqual(1);
      const firstAckIds = ackBodies[0]!.attempt_ids.map((a) => a.attempt_id);
      expect(firstAckIds).toContain(item1!.attempt_id);
      expect(firstAckIds).not.toContain(item2!.attempt_id);

      const mid = await readOmrMeta(page);
      expect(mid.scanNames.sort()).toEqual(["rev-1.jpg", "rev-3.jpg"]);
      expect(mid.session!.cursor).toBe(String(item1!.rev));

      const relayMid = await relayListAttempts(relayBase, mid.session!);
      expect(relayMid.items.map((i) => i.attempt_id)).toEqual([item2!.attempt_id]);

      // Gỡ lỗi và kéo lại → phải dùng after=String(item1.rev), đủ 3 phiếu không trùng, relay còn 0.
      await page.evaluate(() => (window as unknown as { __restorePut: () => void }).__restorePut());
      await page.getByTestId("phone-scan-pull-btn").click();
      await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(3);

      expect(afterQueries[afterQueries.length - 1]).toBe(String(item1!.rev));
      const after = await readOmrMeta(page);
      expect(after.scanNames.sort()).toEqual(["rev-1.jpg", "rev-2.jpg", "rev-3.jpg"]);
      expect((await relayListAttempts(relayBase, after.session!)).items).toHaveLength(0);

      // Tải lại trang vẫn đủ 3 phiếu không trùng.
      await page.reload();
      await expect(page.getByTestId("scan-view").or(page.getByTestId("workflow-steps"))).toBeVisible();
      expect((await readOmrMeta(page)).scanNames.sort()).toEqual(["rev-1.jpg", "rev-2.jpg", "rev-3.jpg"]);

      await phoneCtx.close();
    } finally {
      await relay.close();
    }
  });

  test("b) relay cũ không trả rev → giữ cursor cũ khi có phiếu lỗi, không mất phiếu", async ({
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

      await context.route(/\/attempts(\?|$)/, (route) => route.abort());
      const img = await makeTinyJpeg(phonePage, "#335577");
      await phonePage.getByTestId("scanner-file-input").setInputFiles([
        { name: "old-1.jpg", mimeType: "image/jpeg", buffer: img },
        { name: "old-2.jpg", mimeType: "image/jpeg", buffer: img },
        { name: "old-3.jpg", mimeType: "image/jpeg", buffer: img },
      ]);
      await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("3 đã gửi", { timeout: 15_000 });

      // Giả lập relay cũ: bỏ trường rev khỏi từng item trong GET /attempts.
      // Cài lỗi ghi trước khi mở lại route /attempts (route mới đăng ký sau ghi đè route abort).
      await installFailOnceOnFile(page, "old-2.jpg");
      await context.route(/\/attempts(\?|$)/, async (route) => {
        const resp = await route.fetch();
        const json = (await resp.json()) as { items: Array<Record<string, unknown>>; cursor: string };
        const stripped = {
          ...json,
          items: json.items.map((entry) => {
            const copy = { ...entry };
            delete copy.rev;
            return copy;
          }),
        };
        await route.fulfill({ response: resp, json: stripped });
      });

      await page.getByTestId("phone-scan-pull-btn").click();
      await expect(page.getByTestId("phone-scan-panel")).toContainText("Chưa lưu được", { timeout: 15_000 });

      const mid = await readOmrMeta(page);
      expect(mid.scanNames.sort()).toEqual(["old-1.jpg", "old-3.jpg"]);
      // Relay cũ không có rev → giữ nguyên cursor cũ ("").
      expect(mid.session!.cursor).toBe("");

      // Gỡ lỗi và kéo lại → vẫn đủ 3 phiếu không trùng, relay còn 0.
      await page.evaluate(() => (window as unknown as { __restorePut: () => void }).__restorePut());
      await page.getByTestId("phone-scan-pull-btn").click();
      await expect.poll(async () => (await readOmrMeta(page)).scanNames.length, { timeout: 15_000 }).toBe(3);

      const after = await readOmrMeta(page);
      expect(after.scanNames.sort()).toEqual(["old-1.jpg", "old-2.jpg", "old-3.jpg"]);
      expect((await relayListAttempts(relayBase, after.session!)).items).toHaveLength(0);

      await phoneCtx.close();
    } finally {
      await relay.close();
    }
  });
});
