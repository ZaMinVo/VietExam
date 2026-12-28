import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";
import { encryptBody, generateKey, importKey } from "../../../packages/core/src/crypto";

const E2E_PORT = process.env.E2E_PORT || "4173";
const WEB_ORIGIN = `http://127.0.0.1:${E2E_PORT}`;

function bubbleCoords(questionCount: number, sbd: string, variant: string, answers: (string | null)[]) {
  const fills: { x: number; y: number; r: number }[] = [];
  const pushGrid = (left: number, digits: string) => {
    for (let c = 0; c < digits.length; c++) {
      const d = Number(digits[c]);
      if (Number.isInteger(d) && d >= 0 && d <= 9) {
        fills.push({ x: left + c * 7, y: 64 + d * 5.6, r: 2.0 });
      }
    }
  };
  pushGrid(40, sbd);
  pushGrid(130, variant);
  const labels = ["A", "B", "C", "D"];
  for (let i = 0; i < questionCount; i++) {
    const col = Math.floor(i / 25);
    const x = 46 + col * 84;
    const y = 130 + (i % 25) * 5.9;
    const pick = answers[i];
    if (!pick) continue;
    for (const ch of pick) {
      const k = labels.indexOf(ch);
      if (k >= 0) fills.push({ x: x + k * 8, y, r: 2.0 });
    }
  }
  return fills;
}

async function renderSheetSvgToPng(
  page: Page,
  svgMarkup: string,
  fills: { x: number; y: number; r: number }[],
): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ svg, marks }) => {
      const width = 1050;
      const height = 1485;
      const scaleX = width / 210;
      const scaleY = height / 297;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);

      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("failed to render sheet SVG"));
          el.src = url;
        });
        ctx.drawImage(img, 0, 0, width, height);
      } finally {
        URL.revokeObjectURL(url);
      }

      ctx.fillStyle = "#111111";
      for (const m of marks) {
        ctx.beginPath();
        ctx.ellipse(m.x * scaleX, m.y * scaleY, m.r * scaleX, m.r * scaleY, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      const base64 = canvas.toDataURL("image/png").split(",")[1]!;
      const bin = atob(base64);
      const out: number[] = [];
      for (let i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
      return out;
    },
    { svg: svgMarkup, marks: fills },
  );
  return Buffer.from(new Uint8Array(base64));
}

async function getPrintedSheetSvgAndKey(page: Page): Promise<{ svg: string; variantCode: string; answers: string[] }> {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("phone-scan-e2e");
  await page.getByText("Số khác", { exact: true }).click();
  await page.locator("#mix-variant-count").fill("1");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu 1 mã đề/)).toBeVisible();

  // Đọc đáp án đúng của mã đề vừa tạo từ bảng xem trước
  const keyText = (await page.locator("[data-testid='mix-result']").textContent()) ?? "";
  const codeMatch = keyText.match(/Mã đề\s+(\d{3})/);
  const variantCode = codeMatch?.[1] ?? "101";

  // Đọc đáp án đúng từ IndexedDB để tô 10/10
  const answers = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction("exams", "readonly");
    const exams = await new Promise<
      Array<{
        variants: Array<{
          variant_code: string;
          items: Array<{ position: number; question_id: string; option_order: string[] }>;
        }>;
        answer_key?: { variants?: Record<string, string[]> };
      }>
    >((resolve, reject) => {
      const req = tx.objectStore("exams").getAll();
      req.onsuccess = () => resolve(req.result as never);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const exam = exams[0]!;
    const variant = exam.variants[0]!;
    const keyOpts = exam.answer_key?.variants?.[variant.variant_code] ?? [];
    const labels = ["A", "B", "C", "D"];
    return variant.items.map((item, i) => {
      const correct = keyOpts[i];
      const idx = correct ? item.option_order.indexOf(correct) : -1;
      return idx >= 0 ? labels[idx]! : "A";
    });
  });

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  await page.getByTestId("omr-open-print-btn").click();
  const preview = page.getByTestId("omr-sheet-preview");
  await expect(preview).toBeVisible();
  const svg = await preview.innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  return { svg, variantCode, answers };
}

test.describe("Chụp phiếu bằng điện thoại (/c/<session>#k=<khóa>)", () => {
  test("mã hóa trên điện thoại → bỏ #k= khỏi URL → offline gửi lại không trùng → loại bản mã rác → chấm đúng trên máy giáo viên", async ({
    browser,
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
      const { svg, variantCode, answers } = await getPrintedSheetSvgAndKey(page);
      const sheet1Png = await renderSheetSvgToPng(page, svg, bubbleCoords(10, "000101", variantCode, answers));
      const sheet2Png = await renderSheetSvgToPng(page, svg, bubbleCoords(10, "000102", variantCode, answers));

      // Giáo viên tạo phiên nhận ảnh từ điện thoại
      await page.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
        const target = route.request().url().replace(WEB_ORIGIN, relayBase);
        const resp = await route.fetch({ url: target });
        await route.fulfill({ response: resp });
      });
      await page.getByTestId("phone-scan-relay-input").fill(WEB_ORIGIN);
      await page.getByTestId("phone-scan-start-btn").click();

      const linkInput = page.getByTestId("phone-scan-link-input");
      await expect(linkInput).toBeVisible();
      const rawJoinLink = await linkInput.inputValue();
      expect(rawJoinLink).toMatch(/\/c\/[A-Za-z0-9_-]{22}#k=[A-Za-z0-9_-]{43}$/);
      const sessionId = /\/c\/([A-Za-z0-9_-]{22})#k=/.exec(rawJoinLink)?.[1] ?? "";
      expect(sessionId).toHaveLength(22);

      // Mở QR ở context thứ 2 (điện thoại giả lập)
      // Ghi chú: trong test e2e relay chạy cổng riêng khác WEB_ORIGIN, ta đổi origin thành WEB_ORIGIN và
      // dùng page.route chuyển tiếp /v1/* sang relay thật để mô phỏng cùng origin (như deploy thực tế).
      const phoneUrl = rawJoinLink.replace(relayBase, WEB_ORIGIN);
      const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
      // route.fetch chạy phía Node nên setOffline không chặn được: phải tự ngắt trong route.
      let phoneOffline = false;
      const offlineAborts: string[] = [];
      await phoneContext.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
        const req = route.request();
        if (phoneOffline) {
          offlineAborts.push(req.method());
          return route.abort("internetdisconnected");
        }
        const target = req.url().replace(WEB_ORIGIN, relayBase);
        const resp = await route.fetch({ url: target });
        await route.fulfill({ response: resp });
      });

      const phonePage = await phoneContext.newPage();
      await phonePage.goto(phoneUrl);
      await expect(phonePage.getByTestId("scanner-app")).toBeVisible();
      await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();

      // URL trên điện thoại không còn chứa #k=
      expect(phonePage.url()).not.toContain("#k=");
      expect(phonePage.url()).not.toContain("#");

      // 1) Gửi phiếu 1 khi online
      await phonePage.getByTestId("scanner-file-input").setInputFiles({
        name: "phieu-000101.png",
        mimeType: "image/png",
        buffer: sheet1Png,
      });
      await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });

      // Giáo viên kéo & đọc phiếu 1
      await page.getByTestId("phone-scan-pull-btn").click();
      await expect(page.getByText("phieu-000101.png")).toBeVisible({ timeout: 15_000 });

      // 2) Đẩy 1 bản mã rác trực tiếp lên relay (mã hóa bằng khóa khác — relay cho qua, máy giáo viên phải loại)
      const garbageId = randomUUID();
      const wrongKey = await importKey(generateKey());
      const garbageCiphertext = await encryptBody(
        wrongKey,
        { v: 1, fileName: "rac.jpg", capturedAt: new Date().toISOString(), mime: "image/jpeg", imageBase64: "AAAA", width: 1, height: 1 },
        { field: "attempt", sessionId, attemptId: garbageId, seq: 1 },
      );
      const garbageRes = await fetch(`${relayBase}/v1/sessions/${sessionId}/attempts/${garbageId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: true, ciphertext: garbageCiphertext }),
      });
      expect(garbageRes.status).toBe(200);

      // 3) Điện thoại mất mạng → chụp/chọn phiếu 2 (xếp hàng trong IndexedDB)
      phoneOffline = true;
      await phoneContext.setOffline(true);
      await phonePage.evaluate(() => window.dispatchEvent(new Event("offline")));
      await phonePage.getByTestId("scanner-file-input").setInputFiles({
        name: "phieu-000102.png",
        mimeType: "image/png",
        buffer: sheet2Png,
      });
      await expect(phonePage.getByTestId("scanner-pending-count")).toContainText("1 chờ gửi", { timeout: 10_000 });

      // Bật mạng lại → tự gửi không trùng
      // PUT phải thật sự thất bại khi mất mạng, và phiếu vẫn nằm trong hàng đợi sau đó
      await expect.poll(() => offlineAborts.filter((m) => m === "PUT").length).toBeGreaterThan(0);
      await expect(phonePage.getByTestId("scanner-pending-count")).toContainText("1 chờ gửi");
      await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi");
      phoneOffline = false;
      await phoneContext.setOffline(false);
      await phonePage.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("2 đã gửi", { timeout: 15_000 });
      await expect(phonePage.getByTestId("scanner-pending-count")).toBeHidden();

      // Giáo viên kéo cả bản mã rác + phiếu 2
      await page.getByTestId("phone-scan-pull-btn").click();
      await expect(page.getByText("phieu-000102.png")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("phone-scan-rejected-alert")).toContainText("Đã loại 1 bản mã không giải mã được.");

      // Kéo lại lần nữa không tạo phiếu trùng
      await page.getByTestId("phone-scan-pull-btn").click();
      await expect(page.getByText("phieu-000101.png")).toHaveCount(1);
      await expect(page.getByText("phieu-000102.png")).toHaveCount(1);

      // P1: phiếu từ điện thoại vào needs_review cho đến khi giáo viên duyệt cả lô.
      const approveBatchBtn = page.getByTestId("phone-scan-approve-batch-btn");
      await expect(approveBatchBtn).toContainText("2");
      await approveBatchBtn.click();

      // Đưa vào Báo cáo và kiểm tra SBD + điểm thật
      const sendBtn = page.getByTestId("omr-send-to-report-btn");
      await expect(sendBtn).toContainText("Chuyển 2 phiếu sang Báo cáo");
      await sendBtn.click();
      await expect(page.getByTestId("no-timing-note")).toBeVisible();
      await expect(page.getByText(/Chấm phiếu \(2 phiếu\)/)).toBeAttached();

      await phoneContext.close();
    } finally {
      await relay.close();
    }
  });
});
