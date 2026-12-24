import { expect, test, type Page } from "@playwright/test";

// Mirrors packages/core/src/omr/layout.ts coordinates for filling bubbles on top of the printed SVG.
function bubbleCoords(questionCount: number, sbd: string, variant: string, answers: (string | null)[]) {
  const fills: { x: number; y: number; r: number }[] = [];
  const pushGrid = (left: number, digits: string) => {
    for (let c = 0; c < digits.length; c++) {
      const ch = digits[c]!;
      const d = Number(ch);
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

/**
 * Renders the exact SVG produced by the app's Print Sheet modal onto a canvas, optionally filling
 * bubbles to simulate a photographed sheet, and returns a PNG Buffer.
 */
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
        ctx.arc(m.x * scaleX, m.y * scaleY, m.r * scaleX, 0, Math.PI * 2);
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

async function makeBlankWhitePng(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 800;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    const base64 = c.toDataURL("image/png").split(",")[1]!;
    const bin = atob(base64);
    const out: number[] = [];
    for (let i = 0; i < bin.length; i++) out.push(bin.charCodeAt(i));
    return out;
  });
  return Buffer.from(new Uint8Array(bytes));
}

test("OMR: in phiếu A4 → đọc phiếu trống/đã tô/nhầm 2 ô → xác nhận → chuyển sang Báo cáo", async ({ page }) => {
  await page.goto("/");

  // 1) Tải đề mẫu (10 câu hợp lệ) để có thể chấm & chuyển sang Báo cáo
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  // 2) Chuyển sang bước Cho thi → sub-tab Chấm phiếu (lazy-loaded)
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  // 3) Mở modal In phiếu A4 và lấy SVG thật mà app tạo ra
  await page.getByTestId("omr-open-print-btn").click();
  const preview = page.getByTestId("omr-sheet-preview");
  await expect(preview).toBeVisible();
  const svgMarkup = await preview.innerHTML();
  expect(svgMarkup).toContain('viewBox="0 0 210 297"');
  expect(svgMarkup).toContain('width="210mm"');
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  // 4) Render phiếu trống (không tô gì) → phải bị chặn vì SBD/mã đề trống
  const blankSheetPng = await renderSheetSvgToPng(page, svgMarkup, []);
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-trong.png",
    mimeType: "image/png",
    buffer: blankSheetPng,
  });
  await expect(page.getByText("phieu-trong.png")).toBeVisible();
  await expect(page.getByText("Chặn chấm — cần xác nhận SBD/mã đề")).toBeVisible();

  // 5) Render ảnh trắng không có góc định vị → báo lỗi tiếng Việt dễ hiểu
  const whitePng = await makeBlankWhitePng(page);
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "anh-loi.png",
    mimeType: "image/png",
    buffer: whitePng,
  });
  await expect(page.getByText("anh-loi.png")).toBeVisible();
  await expect(page.getByTestId("omr-item-error")).toBeVisible();

  // 6) Render phiếu tô rõ SBD 000123, Mã đề 101 → tự đọc rõ và cho phép chuẩn hóa SBD
  const answersClean = ["A", "A", "A", "D", "A", "A", "A", "D", "A", "A"];
  const cleanPng = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000123", "101", answersClean),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-000123.png",
    mimeType: "image/png",
    buffer: cleanPng,
  });
  await expect(page.getByText("phieu-000123.png")).toBeVisible();
  await expect(page.getByText(/SBD: 000123 \(chuẩn hóa: 123\)/)).toBeVisible();
  await expect(page.getByText(/Mã đề: 101/)).toBeVisible();

  // Đối chiếu SBD: nhập "123" phải khớp "000123", nhập "999" phải báo không khớp
  const rosterBox = page.getByLabel("Danh sách SBD để đối chiếu");
  await rosterBox.fill("999");
  await expect(page.getByText("SBD 000123 không khớp danh sách")).toBeVisible();
  await rosterBox.fill("123");
  await expect(page.getByText("SBD 000123 không khớp danh sách")).toBeHidden();

  // 7) Render phiếu tô 2 ô ở câu 1 (AB) → phải bị đánh dấu cần xác nhận & chờ giáo viên chọn
  const answersDouble = ["AB", "A", "A", "D", "A", "A", "A", "D", "A", "A"];
  const doublePng = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000124", "101", answersDouble),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-000124-2o.png",
    mimeType: "image/png",
    buffer: doublePng,
  });
  const doubleRow = page.locator("li", { hasText: "phieu-000124-2o.png" });
  await expect(doubleRow).toBeVisible();
  await expect(doubleRow.getByText(/Cần xác nhận 1 câu/)).toBeVisible();

  // Mở modal xác nhận → nút Xác nhận phiếu bị khóa khi chưa chọn câu 1
  await doubleRow.getByRole("button", { name: "Xác nhận" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("omr-uncertain-q-1")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Còn 1 câu chưa xác nhận/ })).toBeDisabled();

  // Chọn đáp án A cho câu 1 → xác nhận thành công
  await dialog.getByTestId("omr-uncertain-q-1").getByRole("button", { name: "A", exact: true }).click();
  await dialog.getByRole("button", { name: "Xác nhận phiếu" }).click();
  await expect(dialog).toBeHidden();
  await expect(doubleRow.getByText("Đã xác nhận")).toBeVisible();

  // 8) Chuyển 2 phiếu đã xác nhận sang Báo cáo (bỏ qua phiếu trống và ảnh lỗi)
  const sendBtn = page.getByTestId("omr-send-to-report-btn");
  await expect(sendBtn).toContainText("Chuyển 2 phiếu sang Báo cáo");
  await sendBtn.click();

  // Đã sang tab Báo cáo và hiển thị dữ liệu bài giấy từ Chấm phiếu
  await expect(page.getByTestId("no-timing-note")).toBeVisible();
  await expect(page.getByText(/Chấm phiếu \(2 phiếu\)/)).toBeAttached();
});

test("OMR: phiếu có câu bỏ trống không được tự xác nhận và không chuyển sang Báo cáo trước khi xác nhận", async ({ page }) => {
  await page.goto("/");

  // 1) Tải đề mẫu (10 câu hợp lệ)
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  // 2) Chuyển sang Cho thi → Chấm phiếu và lấy SVG thật
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  await page.getByTestId("omr-open-print-btn").click();
  const preview = page.getByTestId("omr-sheet-preview");
  await expect(preview).toBeVisible();
  const svgMarkup = await preview.innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  // 3) Render phiếu SBD 000201, Mã đề 101 bỏ trống câu 2 và câu 5
  const answersWithBlanks = ["A", null, "C", "D", null, "A", "B", "C", "D", "A"];
  const blankAnswersPng = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000201", "101", answersWithBlanks),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-000201-bo-trong.png",
    mimeType: "image/png",
    buffer: blankAnswersPng,
  });

  const row = page.locator("li", { hasText: "phieu-000201-bo-trong.png" });
  await expect(row).toBeVisible();
  // Phải ở trạng thái Cần xác nhận (không tự duyệt!) và không cho chuyển sang Báo cáo
  await expect(row.getByText(/Cần xác nhận 2 câu/)).toBeVisible();
  const sendBtn = page.getByTestId("omr-send-to-report-btn");
  await expect(sendBtn).toBeDisabled();

  // 4) Mở modal xác nhận: 2 câu trống hiện rõ, nút "Xác nhận phiếu" bị khóa trước khi chủ động xác nhận
  await row.getByRole("button", { name: "Xác nhận" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("omr-uncertain-q-2")).toBeVisible();
  await expect(dialog.getByTestId("omr-uncertain-q-5")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Còn 2 câu chưa xác nhận/ })).toBeDisabled();

  // 5) Chủ động bấm "Xác nhận tất cả câu trống (2)" → mở khóa nút "Xác nhận phiếu"
  await dialog.getByTestId("omr-confirm-all-blanks").click();
  await dialog.getByRole("button", { name: "Xác nhận phiếu" }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByText("Đã xác nhận")).toBeVisible();

  // 6) Giờ mới chuyển được sang Báo cáo
  await expect(sendBtn).toBeEnabled();
  await expect(sendBtn).toContainText("Chuyển 1 phiếu sang Báo cáo");
  await sendBtn.click();
  await expect(page.getByTestId("no-timing-note")).toBeVisible();
});
