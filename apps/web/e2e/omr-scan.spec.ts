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
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();

  // 2) Chuyển sang bước Cho thi → sub-tab Chấm phiếu (lazy-loaded)
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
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
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();

  // 2) Chuyển sang Cho thi → Chấm phiếu và lấy SVG thật
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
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
    await page.getByRole("button", { name: /Tạo đề:/ }).click();
    await page.getByRole("button", { name: "Trộn đề thử" }).click();
    await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();
  }

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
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

  // Đổi sang mục Kho đề rồi quay lại In & chấm phiếu
  await page.getByRole("button", { name: /Kho đề:/ }).click();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByText("phieu-loi2.png")).toBeVisible();

  // Tải lại trang vẫn còn phiếu
  await page.reload();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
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
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*mã đề/)).toBeVisible();

  // Trộn đề B (đổi seed → khác đáp án, vẫn có mã 101)
  await page.locator("#mix-seed").fill("de-thu-hai-khac");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*de-thu-hai-khac/)).toBeVisible();
  await page.waitForTimeout(500);

  // Tải lại để không còn mixResult đang mở
  await page.reload();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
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

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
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
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.locator("li", { hasText: "lo-" })).toHaveCount(0);
  await expect(page.locator("li", { hasText: "toan-1.png" })).toHaveCount(0);

  // Tải lại và mở kho Toán: phải còn đủ 1 + 12 = 13 phiếu
  await page.reload();
  await page.locator(".ve-bank-bar .ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "Toán" }).click();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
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

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();

  await expect(page.getByLabel("Danh sách SBD để đối chiếu")).toHaveValue("123");
  await expect(page.locator("li", { hasText: "phieu-ngoai-ds.png" }).getByText(/không khớp danh sách/i)).toBeVisible();
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();
});

async function getStoredExamKey(
  page: Page,
  seedOrIndex: number | string,
  variantCode = "101",
): Promise<{ id: string; title: string; key: string[] }> {
  return page.evaluate(
    async ({ target, code }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("vietexam-teacher-db");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const exams = await new Promise<Array<{ id: string; title: string; created_at: string; mix_config?: { seed?: string }; answer_key?: { variants: Record<string, string[]> } }>>((resolve, reject) => {
        const tx = db.transaction("exams", "readonly");
        const req = tx.objectStore("exams").getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      exams.sort((a, b) => b.created_at.localeCompare(a.created_at));
      const exam =
        typeof target === "string"
          ? exams.find((e) => e.mix_config?.seed === target)
          : exams[target];
      if (!exam || !exam.answer_key?.variants[code]) {
        throw new Error(`Exam not found for ${String(target)} variant ${code}`);
      }
      return { id: exam.id, title: exam.title, key: exam.answer_key.variants[code] };
    },
    { target: seedOrIndex, code: variantCode },
  );
}

async function getScoreForSbd(page: Page, sbd: string): Promise<number> {
  const row = page.getByTestId("report-attempts-table").locator("tbody tr", { hasText: sbd });
  await expect(row).toBeVisible();
  const scoreText = (await row.locator("td").nth(2).innerText()).trim();
  return Number(scoreText);
}

test("ADR 0008 (1): trộn A, trộn B → tải lại → chọn A → gửi đợt 1 rồi đợt 2 đều hiện điểm thật theo A", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("adr-de-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr-de-A/)).toBeVisible();

  await page.locator("#mix-seed").fill("adr-de-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr-de-B/)).toBeVisible();

  const examA = await getStoredExamKey(page, "adr-de-A");
  const keyA = examA.key;
  const halfWrongA = keyA.map((x, i) => (i < 5 ? (x === "A" ? "B" : "A") : x));

  await page.reload();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  // Không còn lựa chọn "Đề đang mở" (__current__)
  const examSelect = page.getByTestId("omr-exam-select").locator(".ant-select");
  await examSelect.click();
  await expect(page.locator(".ant-select-item-option", { hasText: /Đề đang mở/i })).toHaveCount(0);
  // Chọn đề A (thứ tự cũ hơn, option cuối)
  const opts = page.locator(".ant-select-item-option");
  await opts.last().click();

  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const p1 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000101", "101", keyA));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "a-1.png", mimeType: "image/png", buffer: p1 });
  await expect(page.locator("li", { hasText: "a-1.png" }).getByText(/Chờ xác nhận đề/i)).toBeVisible();
  await page.getByTestId("omr-confirm-exam-batch-btn").click();
  await expect(page.locator("li", { hasText: "a-1.png" }).getByText("Đã xác nhận")).toBeVisible();

  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000101")).toBe(10);

  // Quay lại Chấm phiếu, gửi thêm 1 phiếu đúng 5/10 theo A
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  const p2 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000102", "101", halfWrongA));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "a-2.png", mimeType: "image/png", buffer: p2 });
  await expect(page.locator("li", { hasText: "a-2.png" }).getByText(/Chờ xác nhận đề/i)).toBeVisible();
  await page.getByTestId("omr-confirm-exam-batch-btn").click();
  await expect(page.locator("li", { hasText: "a-2.png" }).getByText("Đã xác nhận")).toBeVisible();

  await page.getByTestId("omr-send-to-report-btn").click();
  // Trùng với phiếu đã có trong Báo cáo → giữ/thay
  const dupDialog = page.getByRole("dialog");
  if (await dupDialog.isVisible().catch(() => false)) {
    await dupDialog.getByRole("button", { name: /Áp dụng/i }).click();
  }
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-empty")).toBeHidden();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(2);
  expect(await getScoreForSbd(page, "000101")).toBe(10);
  expect(await getScoreForSbd(page, "000102")).toBe(5);
});

test("ADR 0008 (2): trộn A → xác nhận phiếu đúng hết → trộn B → gửi vẫn được 10/10 theo A", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("adr2-de-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr2-de-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "adr2-de-A");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const p1 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000201", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "phieu-A.png", mimeType: "image/png", buffer: p1 });
  await expect(page.locator("li", { hasText: "phieu-A.png" }).getByText("Đã xác nhận")).toBeVisible();

  // Trộn đề B mới
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("adr2-de-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr2-de-B/)).toBeVisible();

  // Quay lại Chấm phiếu: không được báo "Đề đã đổi", không tự đổi đề sang B
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  const row = page.locator("li", { hasText: "phieu-A.png" });
  await expect(row.getByText("Đã xác nhận")).toBeVisible();
  await expect(row.getByText(/Đề đã đổi/)).toBeHidden();

  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000201")).toBe(10);
});

test("ADR 0008 (3): trộn 1 đề → tải lại → gửi → quay lại không báo Đề đã đổi", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("adr3-de-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr3-de-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "adr3-de-A");

  await page.reload();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const p1 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000301", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "phieu-r3.png", mimeType: "image/png", buffer: p1 });
  await expect(page.locator("li", { hasText: "phieu-r3.png" }).getByText("Đã xác nhận")).toBeVisible();

  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000301")).toBe(10);

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  const row = page.locator("li", { hasText: "phieu-r3.png" });
  await expect(row.getByText("Đã xác nhận")).toBeVisible();
  await expect(row.getByText(/Đề đã đổi/)).toBeHidden();
});

test("ADR 0008 (4): 3 phiếu trùng SBD + mã đề hỏi 1 nhóm 3 lựa chọn có tên tệp, ảnh nhỏ và điểm", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("adr4-dup3");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr4-dup3/)).toBeVisible();
  const exam = await getStoredExamKey(page, "adr4-dup3");
  const key = exam.key;
  const flip = (count: number) => key.map((x, i) => (i < count ? (x === "A" ? "B" : "A") : x));

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const b1 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000401", "101", flip(0))); // 10/10
  const b2 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000401", "101", flip(3))); // 7/10
  const b3 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000401", "101", flip(6))); // 4/10

  await page.getByTestId("omr-file-input").setInputFiles([
    { name: "lan-1-dung-10.png", mimeType: "image/png", buffer: b1 },
    { name: "lan-2-dung-7.png", mimeType: "image/png", buffer: b2 },
    { name: "lan-3-dung-4.png", mimeType: "image/png", buffer: b3 },
  ]);
  await expect(page.locator("[data-testid^='omr-item-']")).toHaveCount(3);

  await page.getByTestId("omr-send-to-report-btn").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radio")).toHaveCount(3);
  await expect(dialog).toContainText("lan-1-dung-10.png");
  await expect(dialog).toContainText("lan-2-dung-7.png");
  await expect(dialog).toContainText("lan-3-dung-4.png");
  await expect(dialog).toContainText("7/10");
  await expect(dialog.locator("img")).toHaveCount(3);

  // Chọn phiếu giữa (7/10)
  await dialog.getByRole("radio", { name: /lan-2-dung-7\.png/ }).check();
  await dialog.getByRole("button", { name: /Áp dụng/i }).click();

  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000401")).toBe(7);
});

test("ADR 0008 (5): xóa kho giữa lúc đọc 50 ảnh không để lại phiếu mồ côi", async ({ page }) => {
  const svgMarkup = await setupBankAndOpenScan(page, false);
  const png = await renderSheetSvgToPng(
    page,
    svgMarkup,
    bubbleCoords(10, "000501", "101", ["A", "A", "A", "A", "A", "A", "A", "A", "A", "A"]),
  );

  // Tạo kho Lý
  await page.getByRole("button", { name: "+ Tạo kho" }).click();
  const dialog = page.getByRole("dialog");
  await page.locator("#bank-subject").fill("Lý");
  await page.locator("#bank-grade").fill("11");
  await page.locator("#bank-year").fill("2026");
  await dialog.getByRole("button", { name: "Tạo kho", exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("scan-view")).toBeVisible();

  const batch = Array.from({ length: 50 }, (_, i) => ({
    name: `orphan-${i}.png`,
    mimeType: "image/png",
    buffer: png,
  }));
  await page.getByTestId("omr-file-input").setInputFiles(batch);
  await page.locator("li", { hasText: "orphan-1.png" }).waitFor();

  // Xóa kho giữa lúc đang đọc
  await page.getByRole("button", { name: /Xóa kho này/ }).click();
  await page.locator(".ant-popover:visible").getByRole("button", { name: "Xóa kho", exact: true }).click();
  await page.waitForTimeout(8000);

  const orphanKeys = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const meta = await new Promise<Array<{ key: string; value: unknown }>>((resolve, reject) => {
      const tx = db.transaction("meta", "readonly");
      const req = tx.objectStore("meta").getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const banks = await new Promise<Array<{ id: string }>>((resolve, reject) => {
      const tx = db.transaction("banks", "readonly");
      const req = tx.objectStore("banks").getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const validIds = new Set(banks.map((b) => b.id));
    return meta
      .filter((m) => m.key.endsWith("/omrScans") && !validIds.has(m.key.split("/")[0]!))
      .map((m) => m.key);
  });

  expect(orphanKeys).toEqual([]);
});

test("ADR 0008 (6): bảng bài giấy chỉ thuộc một đề — gửi đợt đề khác hỏi Thay cả bảng / Hủy", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("adr6-de-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr6-de-A/)).toBeVisible();

  await page.locator("#mix-seed").fill("adr6-de-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*adr6-de-B/)).toBeVisible();

  const examA = await getStoredExamKey(page, "adr6-de-A");
  const examB = await getStoredExamKey(page, "adr6-de-B");

  await page.reload();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();

  const examSelect = page.getByTestId("omr-exam-select").locator(".ant-select");
  await examSelect.click();
  await page.locator(".ant-select-item-option").last().click(); // Đề A

  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const pA = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000601", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "deA.png", mimeType: "image/png", buffer: pA });
  await expect(page.locator("li", { hasText: "deA.png" }).getByText(/Chờ xác nhận đề/i)).toBeVisible();
  await page.getByTestId("omr-confirm-exam-batch-btn").click();
  await expect(page.locator("li", { hasText: "deA.png" }).getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000601")).toBe(10);

  // Quay lại Chấm phiếu, đổi sang đề B, tải phiếu đúng B
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await examSelect.click();
  await page.locator(".ant-select-item-option").nth(1).click(); // Đề B (index 0 là "— Chưa chọn đề —")
  const switchDialog = page.getByRole("dialog");
  if (await switchDialog.isVisible().catch(() => false)) {
    await switchDialog.getByRole("button", { name: /Đổi đề/i }).click();
  }
  await page.locator("li", { hasText: "deA.png" }).getByRole("button", { name: "Xóa" }).click();

  const pB = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000602", "101", examB.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "deB.png", mimeType: "image/png", buffer: pB });
  await expect(page.locator("li", { hasText: "deB.png" }).getByText("Đã xác nhận")).toBeVisible();

  await page.getByTestId("omr-send-to-report-btn").click();
  const replaceDialog = page.getByRole("dialog");
  await expect(replaceDialog).toBeVisible();
  await expect(replaceDialog).toContainText(/Thay cả bảng/i);

  // Bấm Thay cả bảng → chỉ còn bài đề B với điểm 10
  await replaceDialog.getByRole("button", { name: /Thay cả bảng/i }).click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(1);
  expect(await getScoreForSbd(page, "000602")).toBe(10);
});

test("ADR 0008 fix 1: gửi 2 đợt khác mã đề (101 rồi 102) giữ đủ 2 bài đều 10/10, không cảnh báo thiếu đáp án", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r4-fix1-exam");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r4-fix1-exam/)).toBeVisible();

  const exam101 = await getStoredExamKey(page, "r4-fix1-exam", "101");
  const exam102 = await getStoredExamKey(page, "r4-fix1-exam", "102");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  // Đợt 1: gửi phiếu mã 101
  const p101 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000701", "101", exam101.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "ma101.png", mimeType: "image/png", buffer: p101 });
  await expect(page.locator("li", { hasText: "ma101.png" }).getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000701")).toBe(10);

  // Đợt 2: xóa dòng 101 khỏi danh sách, quét phiếu mã 102 rồi gửi
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.locator("li", { hasText: "ma101.png" }).getByRole("button", { name: "Xóa" }).click();

  const p102 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000702", "102", exam102.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "ma102.png", mimeType: "image/png", buffer: p102 });
  await expect(page.locator("li", { hasText: "ma102.png" }).getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();

  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(2);
  expect(await getScoreForSbd(page, "000701")).toBe(10);
  expect(await getScoreForSbd(page, "000702")).toBe(10);
  await expect(page.locator("#main-content")).not.toContainText(/Mã đề không có trong đáp án/i);
});

test("ADR 0008 fix 2: nhập CSV bài giấy rồi quét phiếu cùng đề không hỏi Thay cả bảng", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r4-fix2-csv");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r4-fix2-csv/)).toBeVisible();

  const exam101 = await getStoredExamKey(page, "r4-fix2-csv", "101");

  // Nhập CSV bài giấy của đề đang mở (1 học sinh 000801 đúng 10/10)
  await page.getByRole("navigation", { name: "Mục chính" }).getByRole("button", { name: /^Thi giấy/ }).click();
  await page.getByRole("navigation", { name: "Mục con của Thi giấy" }).getByRole("button", { name: "Báo cáo bài giấy" }).click();
  const cols = exam101.key.map((_, i) => String(i + 1)).join(",");
  const csv = `student_code,variant_code,${cols}\n000801,101,${exam101.key.join(",")}\n`;
  await page.locator("#paper-csv-input").setInputFiles({
    name: "csv-cung-de.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000801")).toBe(10);

  // Quét phiếu OMR của cùng đề rồi chuyển sang Báo cáo
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const p2 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000802", "101", exam101.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "omr-cung-de.png", mimeType: "image/png", buffer: p2 });
  await expect(page.locator("li", { hasText: "omr-cung-de.png" }).getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();

  // Không được hiện hộp thoại "Thay cả bảng"
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(2);
  expect(await getScoreForSbd(page, "000801")).toBe(10);
  expect(await getScoreForSbd(page, "000802")).toBe(10);
});

test("ADR 0008 fix 3: sửa 1 câu của phiếu đã gửi rồi gửi lại thì tự cập nhật 10/10, không hỏi trùng", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r4-fix3-resend");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r4-fix3-resend/)).toBeVisible();

  const exam101 = await getStoredExamKey(page, "r4-fix3-resend", "101");
  const blankFirst: (string | null)[] = exam101.key.map((x, i) => (i === 0 ? null : x));

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const p1 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000901", "101", blankFirst));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "sua-lai.png", mimeType: "image/png", buffer: p1 });
  const row = page.locator("li", { hasText: "sua-lai.png" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Xác nhận" }).click();
  let reviewDialog = page.getByRole("dialog");
  await reviewDialog.getByTestId("omr-confirm-all-blanks").click();
  await reviewDialog.getByRole("button", { name: "Xác nhận phiếu" }).click();
  await expect(reviewDialog).toBeHidden();
  await expect(row.getByText("Đã xác nhận")).toBeVisible();

  // Lần 1: 9/10
  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000901")).toBe(9);

  // Quay lại, sửa câu 1 thành đáp án đúng rồi gửi lại
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await row.getByRole("button", { name: "Xem lại" }).click();
  reviewDialog = page.getByRole("dialog");
  await expect(reviewDialog).toBeVisible();
  await reviewDialog.getByTestId("omr-uncertain-q-1").getByRole("button", { name: exam101.key[0]!, exact: true }).click();
  await reviewDialog.getByRole("button", { name: "Xác nhận phiếu" }).click();
  await expect(reviewDialog).toBeHidden();

  await page.getByTestId("omr-send-to-report-btn").click();
  // Không hỏi trùng, điểm tự cập nhật lên 10/10
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000901")).toBe(10);
});

test("ADR 0008 fix 4: phiếu quét trước khi chọn đề, sau khi chọn đề không hiện SBD ngoài danh sách khi chưa nhập danh sách", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r4-fix4-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r4-fix4-A/)).toBeVisible();

  await page.locator("#mix-seed").fill("r4-fix4-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r4-fix4-B/)).toBeVisible();

  const examA = await getStoredExamKey(page, "r4-fix4-A", "101");

  await page.reload();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  // Quét trước khi chọn đề (2 đề trùng mã 101)
  const p1 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000951", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "truoc-chon-de.png", mimeType: "image/png", buffer: p1 });
  const row = page.locator("li", { hasText: "truoc-chon-de.png" });
  await expect(row.getByText(/có ở nhiều đề đã lưu/i).first()).toBeVisible();

  // Chọn đề A (chưa nhập danh sách lớp)
  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option").last().click();

  await expect(row).not.toContainText(/SBD ngoài danh sách/i);
});

test("ADR 0008 fix 5: đang chọn A mà trộn thêm B trùng mã → cảnh báo, chặn phiếu mới quét, xác nhận A chấm 10/10 theo A", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r4-fix5-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r4-fix5-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "r4-fix5-A", "101");

  // Chọn đề A ở Chấm phiếu
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("omr-exam-select")).toBeVisible();

  // Trộn thêm đề B cùng mã 101
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r4-fix5-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r4-fix5-B/)).toBeVisible();
  const examB = await getStoredExamKey(page, "r4-fix5-B", "101");

  // Quay lại Chấm phiếu: phải thấy cảnh báo có đề mới cùng mã 101
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("omr-newer-exam-warning")).toBeVisible();
  await expect(page.getByTestId("omr-newer-exam-warning")).toContainText(/Có đề mới cùng mã 101/i);
  await expect(page.getByTestId("omr-newer-exam-warning")).toContainText("r4-fix5-B");
  await expect(page.getByTestId("omr-newer-exam-warning")).toContainText("r4-fix5-A");

  // Quét phiếu mới (đúng theo A): phải bị chặn chờ xác nhận đề cho cả đợt
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const pA = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000961", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "sau-khi-tron-B.png", mimeType: "image/png", buffer: pA });
  const row = page.locator("li", { hasText: "sau-khi-tron-B.png" });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/Chờ xác nhận đề/i);
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();

  // Xác nhận chấm theo A một lần cho cả đợt → chấm 10/10 theo A
  await page.getByTestId("omr-confirm-exam-batch-btn").click();
  await expect(row.getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000961")).toBe(10);

  // Kiểm tra chọn B → gửi phiếu theo B ra 10/10 theo B
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "r4-fix5-B" }).click();
  const switchDialog = page.getByRole("dialog");
  if (await switchDialog.isVisible().catch(() => false)) {
    await switchDialog.getByRole("button", { name: /Đổi đề/i }).click();
  }
  await page.locator("li", { hasText: "sau-khi-tron-B.png" }).getByRole("button", { name: "Xóa" }).click();

  const pB = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000962", "101", examB.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "phieu-B.png", mimeType: "image/png", buffer: pB });
  await expect(page.locator("li", { hasText: "phieu-B.png" }).getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();
  const replaceDialog = page.getByRole("dialog");
  if (await replaceDialog.isVisible().catch(() => false)) {
    await replaceDialog.getByRole("button", { name: /Thay cả bảng/i }).click();
  }
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000962")).toBe(10);
});

test("ADR 0008 r5-1a: 2 phiếu cùng SBD khác mã đề (101 và 102) trong 1 đợt → phải hỏi trùng, chọn 101 ra 10/10", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r5-fix1a");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r5-fix1a/)).toBeVisible();

  const exam101 = await getStoredExamKey(page, "r5-fix1a", "101");
  const exam102 = await getStoredExamKey(page, "r5-fix1a", "102");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const p101 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000123", "101", exam101.key));
  const p102 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000123", "102", exam102.key));
  await page.getByTestId("omr-file-input").setInputFiles([
    { name: "sbd123-ma101.png", mimeType: "image/png", buffer: p101 },
    { name: "sbd123-ma102.png", mimeType: "image/png", buffer: p102 },
  ]);
  await expect(page.locator("li", { hasText: "sbd123-ma101.png" }).getByText("Đã xác nhận")).toBeVisible();
  await expect(page.locator("li", { hasText: "sbd123-ma102.png" }).getByText("Đã xác nhận")).toBeVisible();

  await page.getByTestId("omr-send-to-report-btn").click();
  const dupDialog = page.getByRole("dialog");
  await expect(dupDialog).toBeVisible();
  await expect(dupDialog).toContainText("sbd123-ma101.png");
  await expect(dupDialog).toContainText("sbd123-ma102.png");
  await expect(dupDialog).toContainText("Mã đề 101");
  await expect(dupDialog).toContainText("Mã đề 102");

  // Chọn phiếu mã 101 → Báo cáo 1 học sinh 10/10
  await dupDialog.getByRole("radio", { name: /sbd123-ma101\.png/ }).check();
  await dupDialog.getByRole("button", { name: /Áp dụng/i }).click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(1);
  expect(await getScoreForSbd(page, "000123")).toBe(10);
});

test("ADR 0008 r5-1b: gửi 2 đợt cùng SBD khác mã đề (101 rồi 102) → đợt 2 phải hỏi trùng, chọn 102 ra 10/10", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r5-fix1b");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r5-fix1b/)).toBeVisible();

  const exam101 = await getStoredExamKey(page, "r5-fix1b", "101");
  const exam102 = await getStoredExamKey(page, "r5-fix1b", "102");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  // Đợt 1: gửi 000123 mã 101
  const p101 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000123", "101", exam101.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "dot1-ma101.png", mimeType: "image/png", buffer: p101 });
  await expect(page.locator("li", { hasText: "dot1-ma101.png" }).getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000123")).toBe(10);

  // Đợt 2: xóa dòng 101, gửi 000123 mã 102
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.locator("li", { hasText: "dot1-ma101.png" }).getByRole("button", { name: "Xóa" }).click();
  const p102 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000123", "102", exam102.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "dot2-ma102.png", mimeType: "image/png", buffer: p102 });
  await expect(page.locator("li", { hasText: "dot2-ma102.png" }).getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();

  const dupDialog = page.getByRole("dialog");
  await expect(dupDialog).toBeVisible();
  await expect(dupDialog).toContainText("Trong Báo cáo");
  await expect(dupDialog).toContainText("dot2-ma102.png");
  await dupDialog.getByRole("radio", { name: /dot2-ma102\.png/ }).check();
  await dupDialog.getByRole("button", { name: /Áp dụng/i }).click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(1);
  expect(await getScoreForSbd(page, "000123")).toBe(10);
});

test("ADR 0008 r5-2: sửa SBD phiếu đã gửi từ 000111 thành 000112 rồi gửi lại → Báo cáo chỉ còn 1 học sinh 000112", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r5-fix2");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r5-fix2/)).toBeVisible();

  const exam101 = await getStoredExamKey(page, "r5-fix2", "101");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const p1 = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000111", "101", exam101.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "sua-sbd.png", mimeType: "image/png", buffer: p1 });
  const row = page.locator("li", { hasText: "sua-sbd.png" });
  await expect(row.getByText("Đã xác nhận")).toBeVisible();

  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000111")).toBe(10);

  // Quay lại, sửa SBD thành 000112 rồi gửi lại
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await row.getByRole("button", { name: "Xem lại" }).click();
  const reviewDialog = page.getByRole("dialog");
  await expect(reviewDialog).toBeVisible();
  const sbdInput = reviewDialog.getByLabel(/Số báo danh/i);
  await sbdInput.fill("000112");
  await reviewDialog.getByRole("button", { name: "Xác nhận phiếu" }).click();
  await expect(reviewDialog).toBeHidden();

  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(1);
  expect(await getScoreForSbd(page, "000112")).toBe(10);
});

test("ADR 0008 r5-3: đang bị chặn vì đề mới, chọn đề B trong ô → xác nhận cả đợt chờ cho B, điểm theo B", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r5-fix3-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r5-fix3-A/)).toBeVisible();

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(page.getByTestId("omr-exam-select")).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r5-fix3-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r5-fix3-B/)).toBeVisible();
  const examB = await getStoredExamKey(page, "r5-fix3-B", "101");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const pB = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000200", "101", examB.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "chon-B-dot.png", mimeType: "image/png", buffer: pB });
  const row = page.locator("li", { hasText: "chon-B-dot.png" });
  await expect(row).toContainText(/Chờ xác nhận đề/i);
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();

  // Chọn đề B trực tiếp trong ô "Chấm theo đề" → cả đợt chờ được xác nhận theo B
  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "r5-fix3-B" }).click();
  await expect(row.getByText("Đã xác nhận")).toBeVisible();
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeEnabled();

  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000200")).toBe(10);
});

test("ADR 0008 r5-4: xóa đề đang chọn thì phiếu gắn đề đó trở về chưa gắn đề và bị chặn với thông báo rõ", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r5-fix4-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r5-fix4-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "r5-fix4-A", "101");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  // Trộn thêm đề B cùng mã 101 rồi xác nhận phiếu theo đề A
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r5-fix4-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r5-fix4-B/)).toBeVisible();

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  const pA = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000111", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "deA-bi-xoa.png", mimeType: "image/png", buffer: pA });
  const row = page.locator("li", { hasText: "deA-bi-xoa.png" });
  await expect(row).toContainText(/Chờ xác nhận đề/i);
  await page.getByTestId("omr-confirm-exam-batch-btn").click();
  await expect(row.getByText("Đã xác nhận")).toBeVisible();

  // Xóa đề A ở bước Trộn đề
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  const savedHeader = page.getByText(/Đề đã tạo trong kho|Đề đã lưu/).first();
  if (await savedHeader.isVisible().catch(() => false)) {
    await savedHeader.click();
  }
  const rowA = page.locator("tr", { hasText: "r5-fix4-A" });
  await rowA.getByRole("button", { name: "Xóa" }).click();
  const pop = page.locator(".ant-popover:visible");
  if (await pop.isVisible().catch(() => false)) {
    await pop.getByRole("button", { name: /Xóa/i }).click();
  }
  await expect(rowA).toBeHidden();

  // Quay lại Chấm phiếu: phiếu gắn đề A đã xóa phải bị chặn, thông báo rõ đề đã bị xóa
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(row).toContainText(/Đề đã bị xóa/i);
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();
});

test("ADR 0008 r6-1: đổi đề sang B thì phiếu A đã xác nhận về chờ xác nhận, không tự chấm theo B", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r6-fix1-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r6-fix1-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "r6-fix1-A", "101");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  // Quét và gửi phiếu 000100 theo đề A (10/10)
  const pA = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000100", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "lopA.png", mimeType: "image/png", buffer: pA });
  const rowA = page.locator("li", { hasText: "lopA.png" });
  await expect(rowA.getByText("Đã xác nhận")).toBeVisible();
  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000100")).toBe(10);

  // Trộn đề B trùng mã 101
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r6-fix1-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r6-fix1-B/)).toBeVisible();
  const examB = await getStoredExamKey(page, "r6-fix1-B", "101");

  // Quay lại Chấm phiếu, quét phiếu 000200 của B (đang chờ xác nhận đề)
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  const pB = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000200", "101", examB.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "lopB.png", mimeType: "image/png", buffer: pB });
  const rowB = page.locator("li", { hasText: "lopB.png" });
  await expect(rowB).toContainText(/Chờ xác nhận đề/i);

  // Chọn đề B → hộp thoại "Đổi đề chấm phiếu" → bấm "Đổi đề & xác nhận lại"
  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "r6-fix1-B" }).click();
  const switchDialog = page.getByRole("dialog", { name: "Đổi đề chấm phiếu" });
  await expect(switchDialog).toBeVisible();
  await switchDialog.getByRole("button", { name: "Đổi đề & xác nhận lại" }).click();
  await expect(switchDialog).toBeHidden();

  // Phiếu B (đang chờ) được xác nhận theo B; phiếu A (đã xác nhận trước đó) PHẢI về chờ xác nhận
  await expect(rowB.getByText("Đã xác nhận")).toBeVisible();
  await expect(rowA).toContainText(/Đề đã đổi — cần xác nhận lại/i);

  // Gửi sang Báo cáo → Thay cả bảng → chỉ có 000200 (10/10), KHÔNG có 000100
  const sendBtn = page.getByTestId("omr-send-to-report-btn");
  await expect(sendBtn).toContainText("Chuyển 1 phiếu sang Báo cáo");
  await sendBtn.click();
  const replaceDialog = page.getByRole("dialog", { name: /Thay bảng báo cáo/i });
  await expect(replaceDialog).toBeVisible();
  await replaceDialog.getByRole("button", { name: "Thay cả bảng" }).click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(1);
  expect(await getScoreForSbd(page, "000200")).toBe(10);
});

test("ADR 0008 r6-2: sửa tay SBD 000111→000112, đổi đề B rồi đổi lại A thì vẫn giữ SBD sửa tay và không tự duyệt", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r6-fix2-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r6-fix2-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "r6-fix2-A", "101");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  // Quét phiếu SBD 000111 theo đề A (khi chỉ có đề A)
  const pA = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000111", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "sua-sbd.png", mimeType: "image/png", buffer: pA });
  const row = page.locator("li", { hasText: "sua-sbd.png" });
  await expect(row.getByText("Đã xác nhận")).toBeVisible();

  // Sửa tay SBD 000111 -> 000112 rồi gửi
  await row.getByRole("button", { name: "Xem lại" }).click();
  const reviewDialog = page.getByRole("dialog");
  await reviewDialog.getByLabel("Số báo danh").fill("000112");
  await reviewDialog.getByRole("button", { name: "Xác nhận phiếu" }).click();
  await expect(reviewDialog).toBeHidden();
  await expect(row).toContainText("SBD: 000112");

  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  expect(await getScoreForSbd(page, "000112")).toBe(10);

  // Trộn thêm đề B
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r6-fix2-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r6-fix2-B/)).toBeVisible();

  // Quay lại Chấm phiếu, đổi sang B (qua hộp thoại), rồi đổi lại A
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "r6-fix2-B" }).click();
  const switchDialog = page.getByRole("dialog", { name: "Đổi đề chấm phiếu" });
  await expect(switchDialog).toBeVisible();
  await switchDialog.getByRole("button", { name: "Đổi đề & xác nhận lại" }).click();
  await expect(switchDialog).toBeHidden();
  await expect(row).toContainText(/Đề đã đổi — cần xác nhận lại/i);
  await expect(row).toContainText("SBD: 000112");

  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "r6-fix2-A" }).click();
  // Không tự duyệt lại sau khi đổi đề — vẫn giữ SBD sửa tay 000112 và chờ thầy cô xác nhận
  await expect(row).toContainText(/Đề đã đổi — cần xác nhận lại/i);
  await expect(row).toContainText("SBD: 000112");
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();

  // Thầy cô xác nhận lại → vẫn còn 000112 (10/10), không quay về 000111
  await row.getByRole("button", { name: "Xác nhận" }).click();
  const reviewAgain = page.getByRole("dialog");
  await expect(reviewAgain.getByLabel("Số báo danh")).toHaveValue("000112");
  await reviewAgain.getByRole("button", { name: "Xác nhận phiếu" }).click();
  await expect(reviewAgain).toBeHidden();
  await page.getByTestId("omr-send-to-report-btn").click();
  await expect(page.getByTestId("report-attempts-table")).toBeVisible();
  await expect(page.getByTestId("report-attempts-table").locator("tbody tr")).toHaveCount(1);
  expect(await getScoreForSbd(page, "000112")).toBe(10);
});

test("ADR 0008 r6-3: phiếu cũ __current__ không bao giờ tự duyệt khi đổi sang đề B", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r6-fix3-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r6-fix3-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "r6-fix3-A", "101");

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  // Quét phiếu 000111 theo đề A (khi chỉ có đề A)
  const pA = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000111", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "cu.png", mimeType: "image/png", buffer: pA });
  const row = page.locator("li", { hasText: "cu.png" });
  await expect(row.getByText("Đã xác nhận")).toBeVisible();

  // Trộn thêm đề B
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("r6-fix3-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*r6-fix3-B/)).toBeVisible();

  // Mô phỏng phiếu cũ có examId = "__current__" lưu trong IndexedDB
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("vietexam-teacher-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction("meta", "readwrite");
    const store = tx.objectStore("meta");
    const all = await new Promise<Array<{ key: string; value: unknown }>>((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    for (const rec of all) {
      if (rec.key.endsWith("/omrScans") && Array.isArray(rec.value)) {
        const next = rec.value.map((it: Record<string, unknown>) => ({
          ...it,
          examId: "__current__",
        }));
        store.put({ key: rec.key, value: next });
      }
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });

  await page.reload();
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await expect(row).toContainText(/Phiếu cũ chưa gắn đề/i);
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();

  // Chọn đề B (kể cả qua hộp thoại đổi đề nếu có) → phiếu __current__ VẪN bị chặn, không tự duyệt
  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "r6-fix3-B" }).click();
  const switchDialog = page.getByRole("dialog", { name: "Đổi đề chấm phiếu" });
  if (await switchDialog.isVisible().catch(() => false)) {
    await switchDialog.getByRole("button", { name: "Đổi đề & xác nhận lại" }).click();
    await expect(switchDialog).toBeHidden();
  }
  await expect(row).toContainText(/Phiếu cũ chưa gắn đề/i);
  await expect(page.getByTestId("omr-send-to-report-btn")).toBeDisabled();
});

test("ScanReviewModal: hiện tên đề đang chấm, cảnh báo khi đề đã đổi và không cảnh báo ở ca thường", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await expect(page.getByText(/Đã nạp.*câu/)).toBeVisible();

  // Trộn đề A
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("modal-exam-A");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*modal-exam-A/)).toBeVisible();
  const examA = await getStoredExamKey(page, "modal-exam-A", "101");

  // Quét phiếu đề A (ca thường)
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-open-print-btn").click();
  const svgMarkup = await page.getByTestId("omr-sheet-preview").innerHTML();
  await page.getByRole("dialog").locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();

  const pA = await renderSheetSvgToPng(page, svgMarkup, bubbleCoords(10, "000100", "101", examA.key));
  await page.getByTestId("omr-file-input").setInputFiles({ name: "phieu-A.png", mimeType: "image/png", buffer: pA });
  const rowA = page.locator("li", { hasText: "phieu-A.png" });
  await expect(rowA.getByText("Đã xác nhận")).toBeVisible();

  // Mở hộp xác nhận ở ca thường → hiện tên đề A + mã đề 101, không cảnh báo đề đã đổi
  await rowA.getByRole("button", { name: "Xem lại" }).click();
  const normalDialog = page.getByRole("dialog");
  await expect(normalDialog.getByTestId("omr-review-grading-exam")).toContainText("modal-exam-A");
  await expect(normalDialog.getByTestId("omr-review-grading-exam")).toContainText("101");
  await expect(normalDialog.getByTestId("omr-review-exam-warning")).toBeHidden();
  await normalDialog.getByRole("button", { name: "Hủy" }).click();
  await expect(normalDialog).toBeHidden();

  // Trộn thêm đề B và đổi sang đề B
  await page.getByRole("button", { name: /Tạo đề:/ }).click();
  await page.locator("#mix-seed").fill("modal-exam-B");
  await page.getByRole("button", { name: "Trộn đề thử" }).click();
  await expect(page.getByText(/Đã tạo và lưu.*modal-exam-B/)).toBeVisible();

  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("omr-exam-select").locator(".ant-select").click();
  await page.locator(".ant-select-item-option", { hasText: "modal-exam-B" }).click();
  const switchDialog = page.getByRole("dialog", { name: "Đổi đề chấm phiếu" });
  await expect(switchDialog).toBeVisible();
  await switchDialog.getByRole("button", { name: "Đổi đề & xác nhận lại" }).click();
  await expect(switchDialog).toBeHidden();
  await expect(rowA).toContainText(/Đề đã đổi — cần xác nhận lại/i);

  // Mở hộp xác nhận phiếu A khi đang chọn đề B → hiện tên đề B và cảnh báo rõ
  await rowA.getByRole("button", { name: "Xác nhận" }).click();
  const warnDialog = page.getByRole("dialog");
  await expect(warnDialog.getByTestId("omr-review-grading-exam")).toContainText("modal-exam-B");
  await expect(warnDialog.getByTestId("omr-review-grading-exam")).toContainText("101");
  await expect(warnDialog.getByTestId("omr-review-exam-warning")).toBeVisible();
  await expect(warnDialog.getByTestId("omr-review-exam-warning")).toContainText("modal-exam-B");
  await expect(warnDialog.getByTestId("omr-review-exam-warning")).toContainText(/Đề đã đổi/i);
});

