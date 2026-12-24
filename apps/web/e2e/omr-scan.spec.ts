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

  // 1) Tải đề mẫu (10 câu hợp lệ) và trộn/lưu đề để có mã đề 101 thật
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();
  await page.getByRole("button", { name: /Trộn đề:/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();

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

  // 1) Tải đề mẫu (10 câu hợp lệ) và trộn/lưu đề để có mã đề 101 thật
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();
  await page.getByRole("button", { name: /Trộn đề:/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();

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

async function setupBankAndOpenScan(page: Page, mixExam = false): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  if (mixExam) {
    await page.getByRole("button", { name: /Trộn đề:/ }).click();
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();
  }

  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  await page.getByTestId("omr-open-print-btn").click();
  const preview = page.getByTestId("omr-sheet-preview");
  await expect(preview).toBeVisible();
  const svgMarkup = await preview.innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  return svgMarkup;
}

test("OMR lỗi 1: nút Xác nhận tất cả câu trống không được nuốt câu tô 2 ô", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, true);
  // Câu 1 tô 2 ô (AB), câu 2 bỏ trống
  const png = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000301", "101", ["AB", null, "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-loi1.png",
    mimeType: "image/png",
    buffer: png,
  });

  const row = page.locator("li", { hasText: "phieu-loi1.png" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Xác nhận" }).click();
  const dialog = page.getByRole("dialog");

  // Nút chỉ được đếm 1 câu trống thật (câu 2), không tính câu 1 tô 2 ô
  const confirmBlanksBtn = dialog.getByTestId("omr-confirm-all-blanks");
  await expect(confirmBlanksBtn).toContainText("(1)");
  await confirmBlanksBtn.click();

  // Câu 1 vẫn phải chưa được chọn và nút Xác nhận phiếu vẫn bị khóa
  await expect(dialog.getByTestId("omr-uncertain-q-1").getByText("Tô nhiều ô")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Còn 1 câu chưa xác nhận/ })).toBeDisabled();
});

test("OMR lỗi 2: giữ danh sách phiếu khi đổi tab và tải lại trang", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, true);
  const png = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000302", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-loi2.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.getByText("phieu-loi2.png")).toBeVisible();

  // Đổi sang bước Tải đề rồi quay lại Chấm phiếu
  await page.getByRole("button", { name: /Tải đề lên:/ }).click();
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByText("phieu-loi2.png")).toBeVisible();

  // Tải lại trang vẫn còn phiếu
  await page.reload();
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByText("phieu-loi2.png")).toBeVisible();
});

test("OMR lỗi 3: không dùng đáp án mặc định khi chưa có đề trộn đã lưu", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, false);
  const png = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000303", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-loi3.png",
    mimeType: "image/png",
    buffer: png,
  });

  const row = page.locator("li", { hasText: "phieu-loi3.png" });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("omr-item-needs_review").or(row)).toContainText("Không tìm thấy đáp án cho mã đề 101");
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();
});

test("OMR lỗi 4: in phiếu A4 qua iframe ẩn, nội dung có SVG/circle đúng lúc gọi print (cả lần 1 và lần 2)", async ({ page }) => {
  const cspErrors: string[] = [];
  page.on("pageerror", (err) => cspErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" && /content security policy|inline/i.test(msg.text())) {
      cspErrors.push(msg.text());
    }
  });

  await page.addInitScript(() => {
    type PrintRecord = { svgCount: number; circleCount: number; url: string };
    const win = window as unknown as {
      __popupCalls: number;
      __printRecords: PrintRecord[];
    };
    win.__popupCalls = 0;
    win.__printRecords = [];
    window.open = () => {
      win.__popupCalls++;
      return null;
    };

    const origDescriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
    if (origDescriptor?.get) {
      const origGet = origDescriptor.get;
      Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
        configurable: true,
        get() {
          const cw = origGet.call(this) as Window | null;
          if (!cw) return cw;
          const iframe = this as HTMLIFrameElement;
          try {
            if (!(cw as unknown as { __vePrintPatched?: boolean }).__vePrintPatched) {
              Object.defineProperty(cw, "__vePrintPatched", { value: true, configurable: true });
              cw.print = () => {
                const doc = iframe.contentDocument;
                win.__printRecords.push({
                  svgCount: doc ? doc.querySelectorAll("svg").length : 0,
                  circleCount: doc ? doc.querySelectorAll("circle").length : 0,
                  url: doc?.URL ?? "",
                });
              };
            }
          } catch {
            // cross-origin iframe
          }
          return cw;
        },
      });
    }
  });

  await setupBankAndOpenScan(page, false);
  await page.getByTestId("omr-open-print-btn").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  const printBtn = dialog.getByRole("button", { name: "Mở trang in A4" });
  await printBtn.click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __printRecords: unknown[] }).__printRecords.length))
    .toBe(1);

  await printBtn.click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __printRecords: unknown[] }).__printRecords.length))
    .toBe(2);

  await expect(dialog.getByText(/chặn cửa sổ in/i)).toBeHidden();
  const stats = await page.evaluate(() => {
    const w = window as unknown as {
      __popupCalls: number;
      __printRecords: { svgCount: number; circleCount: number; url: string }[];
    };
    return { popupCalls: w.__popupCalls, records: w.__printRecords };
  });
  expect(stats.popupCalls).toBe(0);
  expect(stats.records).toHaveLength(2);
  for (const rec of stats.records) {
    expect(rec.svgCount).toBeGreaterThan(0);
    expect(rec.circleCount).toBeGreaterThan(0);
  }
  expect(cspErrors).toEqual([]);
});

test("OMR lỗi 5: mã đề lạ và SBD ngoài danh sách đều bị chặn chờ xác nhận", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, true);

  // 5a: Mã đề lạ 999
  const unknownVariantPng = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000305", "999", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-ma-999.png",
    mimeType: "image/png",
    buffer: unknownVariantPng,
  });
  const row999 = page.locator("li", { hasText: "phieu-ma-999.png" });
  await expect(row999).toBeVisible();
  await expect(row999.getByText("Đã xác nhận")).toBeHidden();
  await expect(row999).toContainText("Không tìm thấy đáp án cho mã đề 999");

  // 5b: Có danh sách SBD ("123"), phiếu SBD 000456 với mã đề đúng 101 → vẫn chờ xác nhận
  await page.getByLabel("Danh sách SBD để đối chiếu").fill("123");
  const outsideRosterPng = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000456", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-sbd-la.png",
    mimeType: "image/png",
    buffer: outsideRosterPng,
  });
  const rowRoster = page.locator("li", { hasText: "phieu-sbd-la.png" });
  await expect(rowRoster).toBeVisible();
  await expect(rowRoster.getByText("Đã xác nhận")).toBeHidden();
  await expect(rowRoster.getByText(/không khớp danh sách/i)).toBeVisible();
});

test("OMR lỗi 2 (2 đề trùng mã 101): phải chọn đề ở Chấm theo đề, không tự đoán đề mới nhất", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  // Trộn đề A (mã 101)
  await page.getByRole("button", { name: /Trộn đề:/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();

  // Trộn đề B (đổi seed → khác đáp án, vẫn có mã 101)
  await page.locator("#mix-seed").fill("de-thu-hai-khac");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*de-thu-hai-khac/)).toBeVisible();
  await page.waitForTimeout(500);

  // Tải lại để không còn mixResult đang mở
  await page.reload();
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  // Phải có ô chọn "Chấm theo đề"
  const examSelect = page.getByTestId("omr-exam-select");
  await expect(examSelect).toBeVisible();

  // Lấy SVG và tải phiếu mã 101 khi chưa chọn đề → phải bị chặn vì trùng mã đề giữa 2 đề đã lưu
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const png = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000123", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-trung-ma-de.png",
    mimeType: "image/png",
    buffer: png,
  });

  const row = page.locator("li", { hasText: "phieu-trung-ma-de.png" });
  await expect(row).toBeVisible();
  await expect(row.getByText("Đã xác nhận")).toBeHidden();
  await expect(row).toContainText(/nhiều đề đã lưu|Chấm theo đề/i);
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();
});

test("OMR lỗi 3 (trùng trong cùng 1 đợt): hỏi Giữ/Thay thay vì gộp im lặng", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, true);
  const pngRight = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000123", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  const pngOther = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000123", "101", ["B", "B", "B", "B", "B", "B", "B", "B", "B", "B"]),
  );

  await page.getByTestId("omr-file-input").setInputFiles([
    { name: "phieu-1-a.png", mimeType: "image/png", buffer: pngRight },
    { name: "phieu-2-b.png", mimeType: "image/png", buffer: pngOther },
  ]);

  const row1 = page.locator("li", { hasText: "phieu-1-a.png" });
  const row2 = page.locator("li", { hasText: "phieu-2-b.png" });
  await expect(row1).toBeVisible();
  await expect(row2).toBeVisible();
  await expect(row1.getByText(/Trùng SBD/i)).toBeVisible();

  await page.getByTestId("omr-send-to-report-btn").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/trùng/i);
});

test("OMR lỗi 4b: đổi kho khi đang đọc ảnh không làm mất phiếu của kho cũ hay lẫn sang kho mới", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, false);
  const png = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000111", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );

  // Tạo kho Toán
  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  const dialog = page.getByRole("dialog");
  await page.locator("#bank-subject").fill("Toán");
  await page.locator("#bank-grade").fill("10");
  await page.locator("#bank-year").fill("2026");
  await dialog.getByRole("button", { name: "Tạo kho", exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  // Kho Toán có sẵn 1 phiếu
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "toan-1.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.locator("li", { hasText: "toan-1.png" })).toBeVisible();

  // Chọn đợt 12 ảnh rồi đổi sang Kho chung ngay khi bắt đầu đọc
  const batch = Array.from({ length: 12 }, (_, i) => ({
    name: `lo-${i}.png`,
    mimeType: "image/png",
    buffer: png,
  }));
  await page.getByTestId("omr-file-input").setInputFiles(batch);
  await page.locator("li", { hasText: "lo-1.png" }).waitFor();

  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Kho chung" }).click();
  await page.waitForTimeout(3500);

  // Kho chung không được lẫn bất kỳ phiếu nào của kho Toán
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.locator("li", { hasText: "lo-" })).toHaveCount(0);
  await expect(page.locator("li", { hasText: "toan-1.png" })).toHaveCount(0);

  // Tải lại và mở kho Toán: phải còn đủ 1 + 12 = 13 phiếu
  await page.reload();
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Toán" }).click();
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();
  await expect(page.locator("li", { hasText: "toan-1.png" })).toBeVisible();
  await expect(page.locator("[data-testid^='omr-item-']")).toHaveCount(13);
});

test("OMR lỗi 6: danh sách SBD đối chiếu còn nguyên khi đổi tab và giữ chặn phiếu", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, true);
  const roster = page.getByLabel("Danh sách SBD để đối chiếu");
  await roster.fill("123");

  const png = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000400", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );
  await page.getByTestId("omr-file-input").setInputFiles({
    name: "phieu-ngoai-ds.png",
    mimeType: "image/png",
    buffer: png,
  });
  const row = page.locator("li", { hasText: "phieu-ngoai-ds.png" });
  await expect(row.getByText(/không khớp danh sách/i)).toBeVisible();

  await page.getByRole("button", { name: /Trộn đề:/ }).click();
  await page.getByRole("button", { name: /Cho thi:/ }).click();
  await page.getByRole("button", { name: "Chấm phiếu" }).click();

  await expect(page.getByLabel("Danh sách SBD để đối chiếu")).toHaveValue("123");
  await expect(page.locator("li", { hasText: "phieu-ngoai-ds.png" }).getByText(/không khớp danh sách/i)).toBeVisible();
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();
});
