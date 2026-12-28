import { expect, test, type Page } from "@playwright/test";
import { startRelay } from "../../../apps/relay/src/server";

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
      const outB64 = canvas.toDataURL("image/png").split(",")[1]!;
      const bin = atob(outB64);
      const out: number[] = [];
      for (let i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
      return out;
    },
    { svg: svgMarkup, marks: fills },
  );
  return Buffer.from(new Uint8Array(base64));
}

async function setupExamAndSvg(page: Page): Promise<{ svg: string; variantCode: string; answers: string[] }> {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nhập 10 câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("p1-security-e2e");
  await page.getByText("Số khác", { exact: true }).click();
  await page.locator("#mix-variant-count").fill("1");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu 1 mã đề/)).toBeVisible();

  const keyText = (await page.locator("[data-testid='mix-result']").textContent()) ?? "";
  const variantCode = keyText.match(/Mã đề\s+(\d{3})/)?.[1] ?? "101";
  const answers = ["A", "B", "C", "D", "A", "B", "C", "D", "A", "B"];

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svg = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  return { svg, variantCode, answers };
}

test("P1 điểm 1: cảnh báo QR, phiếu điện thoại vào needs_review rồi duyệt cả lô → confirmed, phiếu máy giáo viên giữ hành vi cũ", async ({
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
    const { svg, variantCode, answers } = await setupExamAndSvg(page);

    // Nhập danh sách SBD để phiếu hợp lệ hoàn toàn.
    await page.getByLabel("Danh sách SBD để đối chiếu").fill("000101\n000102");

    // Chuyển join_url_base về đúng origin của relay tạm trong test để giữ kết nối SSE trực tiếp.
    await page.route(`${relayBase}/v1/sessions`, async (route) => {
      const resp = await route.fetch();
      const json = (await resp.json()) as Record<string, unknown>;
      json.join_url_base = `${relayBase}/c`;
      await route.fulfill({ response: resp, json });
    });
    // 1. Tạo phiên nhận ảnh → phải hiện cảnh báo "Không chiếu mã này cho học sinh xem" cạnh QR.
    await page.getByTestId("phone-scan-relay-input").fill(relayBase);
    await page.getByTestId("phone-scan-start-btn").click();
    const linkInput = page.getByTestId("phone-scan-link-input");
    await expect(linkInput).toBeVisible();
    await expect(page.getByTestId("phone-scan-qr-warning")).toContainText("Không chiếu mã này cho học sinh xem");

    const joinLink = await linkInput.inputValue();

    // 2. Gửi 1 phiếu hợp lệ (SBD 000101, mã đề đúng, 10/10 rõ) từ điện thoại.
    const phoneSheetPng = await renderSheetSvgToPng(page, svg, bubbleCoords(10, "000101", variantCode, answers));
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await phoneCtx.route(`${WEB_ORIGIN}/v1/**`, async (route) => {
      const target = route.request().url().replace(WEB_ORIGIN, relayBase);
      const resp = await route.fetch({ url: target });
      await route.fulfill({ response: resp });
    });
    const phonePage = await phoneCtx.newPage();
    await phonePage.goto(joinLink.replace(relayBase, WEB_ORIGIN));
    await expect(phonePage.getByTestId("scanner-session-error")).toBeHidden();
    await phonePage.getByTestId("scanner-file-input").setInputFiles({
      name: "tu-dien-thoai.png",
      mimeType: "image/png",
      buffer: phoneSheetPng,
    });
    await expect(phonePage.getByTestId("scanner-sent-count")).toContainText("1 đã gửi", { timeout: 15_000 });

    await page.getByTestId("phone-scan-pull-btn").click();
    const phoneRow = page.locator("li", { hasText: "tu-dien-thoai.png" });
    await expect(phoneRow).toBeVisible({ timeout: 15_000 });

    // Phiếu từ điện thoại BẮT BUỘC ở needs_review (không được vào thẳng confirmed).
    await expect(phoneRow).toHaveAttribute("data-testid", "omr-item-needs_review");

    // 3. Phiếu chụp/chọn trực tiếp bằng máy giáo viên (SBD 000102) GIỮ hành vi cũ → vào thẳng confirmed.
    const teacherSheetPng = await renderSheetSvgToPng(page, svg, bubbleCoords(10, "000102", variantCode, answers));
    await page.getByTestId("omr-file-input").setInputFiles({
      name: "tu-may-giao-vien.png",
      mimeType: "image/png",
      buffer: teacherSheetPng,
    });
    const teacherRow = page.locator("li", { hasText: "tu-may-giao-vien.png" });
    await expect(teacherRow).toBeVisible({ timeout: 15_000 });
    await expect(teacherRow).toHaveAttribute("data-testid", "omr-item-confirmed");

    // 4. Bấm duyệt cả lô phiếu điện thoại → phiếu điện thoại chuyển sang confirmed.
    const approveBatchBtn = page.getByTestId("phone-scan-approve-batch-btn");
    await expect(approveBatchBtn).toContainText("1");
    await approveBatchBtn.click();
    await expect(phoneRow).toHaveAttribute("data-testid", "omr-item-confirmed");
    await expect(page.getByTestId("omr-send-to-report-btn")).toContainText("Chuyển 2 phiếu sang Báo cáo");

    await phoneCtx.close();
  } finally {
    await relay.close();
  }
});
