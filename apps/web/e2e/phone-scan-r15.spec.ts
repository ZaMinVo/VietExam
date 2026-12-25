import { expect, test, type Browser, type Page } from "@playwright/test";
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

async function openPhone(browser: Browser, joinLink: string, relayBase: string) {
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

async function readOmrNames(page: Page): Promise<string[]> {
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
    const names: string[] = [];
    for (const entry of all) {
      if (typeof entry.key === "string" && entry.key.endsWith("/omrScans") && Array.isArray(entry.value)) {
        names.push(...(entry.value as Array<{ fileName?: string }>).map((s) => String(s.fileName ?? "")));
      }
    }
    return names.sort();
  });
}

async function injectDeleteDuringPhoneSave(page: Page, targetFile: string, deleteFile: string, failDeleteWrite: boolean) {
  await page.evaluate(
    ([phoneName, delName, shouldFail]) => {
      const origPut = IDBObjectStore.prototype.put;
      let fired = false;
      let failNext = false;
      (window as unknown as { __r15Fired: boolean }).__r15Fired = false;
      (window as unknown as { __r15Failed: boolean }).__r15Failed = false;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        const entry = value as { key?: unknown; value?: Array<{ source?: string; fileName?: string }> } | null;
        const isScans = typeof entry?.key === "string" && entry.key.endsWith("/omrScans");
        if (isScans && failNext) {
          failNext = false;
          (window as unknown as { __r15Failed: boolean }).__r15Failed = true;
          throw new DOMException("quota", "QuotaExceededError");
        }
        const req = origPut.call(this, value, key);
        if (
          isScans &&
          !fired &&
          Array.isArray(entry?.value) &&
          entry.value.some((item) => item.source === "phone" && item.fileName === phoneName)
        ) {
          fired = true;
          (window as unknown as { __r15Fired: boolean }).__r15Fired = true;
          failNext = Boolean(shouldFail);
          const row = Array.from(document.querySelectorAll<HTMLElement>("li[data-testid^=omr-item-]")).find((li) =>
            li.innerText.includes(String(delName)),
          );
          if (row) {
            for (const btn of Array.from(row.querySelectorAll("button"))) {
              if (btn.innerText.trim() === "Xóa") {
                btn.click();
                break;
              }
            }
          }
        }
        return req;
      };
    },
    [targetFile, deleteFile, failDeleteWrite] as const,
  );
}

test("r15 (a): xóa phiếu 1 đúng lúc phiếu điện thoại 2 đang ghi → sau tải lại còn đúng phiếu 2", async ({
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
    const img = await makeTinyJpeg(phonePage, "#225588");

    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "phieu-101.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });
    await page.getByTestId("phone-scan-pull-btn").click();
    await expect.poll(async () => readOmrNames(page), { timeout: 15_000 }).toEqual(["phieu-101.jpg"]);

    await injectDeleteDuringPhoneSave(page, "phieu-102.jpg", "phieu-101.jpg", false);

    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "phieu-102.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("2 đã gửi", { timeout: 15_000 });
    await page.getByTestId("phone-scan-pull-btn").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __r15Fired: boolean }).__r15Fired), {
      timeout: 15_000,
    }).toBe(true);

    // Chờ cả hai lượt ghi trong hàng đợi hoàn tất rồi kiểm tra DB và UI sau reload.
    await expect.poll(async () => readOmrNames(page), { timeout: 15_000 }).toEqual(["phieu-102.jpg"]);
    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();
    await expect.poll(async () => readOmrNames(page), { timeout: 15_000 }).toEqual(["phieu-102.jpg"]);
    await expect(page.locator("li[data-testid^=omr-item-]")).toHaveCount(1);
    await expect(page.getByText("phieu-102.jpg")).toBeVisible();
    await expect(page.getByText("phieu-101.jpg")).toBeHidden();

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});

test("r15 (b): xóa phiếu 1 ghi lỗi đúng lúc phiếu 2 đang ghi → cả 2 phiếu còn nguyên, có cảnh báo, sửa kế tiếp không mất phiếu 2", async ({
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
    const img = await makeTinyJpeg(phonePage, "#336644");

    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "phieu-101.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });
    await page.getByTestId("phone-scan-pull-btn").click();
    await expect.poll(async () => readOmrNames(page), { timeout: 15_000 }).toEqual(["phieu-101.jpg"]);

    await injectDeleteDuringPhoneSave(page, "phieu-102.jpg", "phieu-101.jpg", true);

    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "phieu-102.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("2 đã gửi", { timeout: 15_000 });
    await page.getByTestId("phone-scan-pull-btn").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __r15Failed: boolean }).__r15Failed), {
      timeout: 15_000,
    }).toBe(true);

    await expect(page.getByTestId("class-data-error")).toContainText("Không thể lưu thay đổi phiếu trên máy");
    await expect(page.locator("li[data-testid^=omr-item-]")).toHaveCount(2);
    await expect(page.getByText("phieu-101.jpg")).toBeVisible();
    await expect(page.getByText("phieu-102.jpg")).toBeVisible();
    expect(await readOmrNames(page)).toEqual(["phieu-101.jpg", "phieu-102.jpg"]);

    // Thêm 1 phiếu tay sau đó: phiếu 102 không được biến mất.
    await page.getByTestId("omr-file-input").setInputFiles({
      name: "tay-1.jpg",
      mimeType: "image/jpeg",
      buffer: img,
    });
    await expect.poll(async () => readOmrNames(page), { timeout: 15_000 }).toEqual([
      "phieu-101.jpg",
      "phieu-102.jpg",
      "tay-1.jpg",
    ]);

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});

test("r15 (c): sửa/xóa tay liên tiếp trong lúc nhận 3 phiếu điện thoại → đủ 3 phiếu điện thoại, phiếu đã xóa không quay lại", async ({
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
    const img = await makeTinyJpeg(phonePage, "#663355");

    // Tạo sẵn 10 phiếu cũ trên máy giáo viên.
    const oldFiles = Array.from({ length: 10 }, (_, i) => ({
      name: `cu-${String(i).padStart(2, "0")}.jpg`,
      mimeType: "image/jpeg",
      buffer: img,
    }));
    await page.getByTestId("omr-file-input").setInputFiles(oldFiles);
    await expect.poll(async () => (await readOmrNames(page)).length, { timeout: 30_000 }).toBe(10);

    // Giữ pull để 3 phiếu điện thoại dồn lại và về cùng lúc với thao tác xóa tay.
    let attemptsAbortCount = 0;
    await context.route(/\/attempts(\?|$)/, (route) => {
      attemptsAbortCount += 1;
      return route.abort();
    });
    await phonePage.getByTestId("scanner-file-input").setInputFiles([
      { name: "dt-1.jpg", mimeType: "image/jpeg", buffer: img },
      { name: "dt-2.jpg", mimeType: "image/jpeg", buffer: img },
      { name: "dt-3.jpg", mimeType: "image/jpeg", buffer: img },
    ]);
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("3 đã gửi", { timeout: 20_000 });
    expect(attemptsAbortCount).toBeGreaterThan(0);
    await context.unroute(/\/attempts(\?|$)/);

    // Bắt đầu kéo và đồng thời bấm xóa toàn bộ phiếu cũ.
    const pullClick = page.getByTestId("phone-scan-pull-btn").click();
    const deletedCount = await page.evaluate(async () => {
      let count = 0;
      for (let i = 0; i < 10; i++) {
        const row = Array.from(document.querySelectorAll<HTMLElement>("li[data-testid^=omr-item-]")).find((el) =>
          el.innerText.includes("cu-"),
        );
        if (!row) break;
        const btn = Array.from(row.querySelectorAll("button")).find((b) => b.innerText.trim() === "Xóa");
        if (!btn) break;
        btn.click();
        count += 1;
        while (row.isConnected) await new Promise((r) => setTimeout(r, 5));
      }
      return count;
    });
    await pullClick;
    expect(deletedCount).toBe(10);

    const expected = ["dt-1.jpg", "dt-2.jpg", "dt-3.jpg"];
    await expect.poll(async () => readOmrNames(page), { timeout: 20_000 }).toEqual(expected);
    await page.reload();
    await page.getByRole("button", { name: /Thi giấy:/ }).click();
    await page.getByRole("button", { name: "In & chấm phiếu" }).click();
    await expect.poll(async () => readOmrNames(page), { timeout: 15_000 }).toEqual(expected);
    await expect(page.locator("li[data-testid^=omr-item-]")).toHaveCount(3);

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});
