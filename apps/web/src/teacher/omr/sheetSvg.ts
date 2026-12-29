import { examSheetLayout, MAX_SHEET_QUESTIONS, sheetLayout } from "@vietexam/core/omr/layout";
import type { Point, SheetLayout } from "@vietexam/core/omr/types";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

function rect(x: number, y: number, size: number): string {
  const half = size / 2;
  return `<rect x="${fmt(x - half)}" y="${fmt(y - half)}" width="${fmt(size)}" height="${fmt(size)}" fill="#000000"/>`;
}

function circle(x: number, y: number, radius: number, strokeWidth: number): string {
  return `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(radius)}" fill="none" stroke="#000000" stroke-width="${fmt(strokeWidth)}"/>`;
}

function anchor(align: "left" | "center" | "right"): string {
  if (align === "left") return "start";
  if (align === "right") return "end";
  return "middle";
}

/** Nền trắng, ô định vị, mốc kiểm, mã bố cục và chữ: phần chung của mọi phiếu. */
function svgHead(
  layout: Pick<SheetLayout, "page" | "markers" | "checkMarks" | "codeCells" | "texts">,
  label: string,
): string[] {
  const { width, height } = layout.page;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}" shape-rendering="geometricPrecision" role="img" aria-label="${escapeXml(label)}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`,
  ];

  // 4 ô định vị góc (đen đặc).
  for (const m of layout.markers) parts.push(rect(m.x, m.y, m.size));

  // 9 ô mốc kiểm độ phẳng giấy (đen đặc).
  for (const c of layout.checkMarks) parts.push(rect(c.x, c.y, c.size));

  // Mã nhận dạng bố cục (chỉ in đặc các ô filled=true).
  for (const cell of layout.codeCells) {
    if (cell.filled) parts.push(rect(cell.x, cell.y, cell.size));
  }

  // Khung chữ hướng dẫn / nhãn hàng / nhãn cột.
  parts.push(`<g fill="#000000" font-family="Arial, Helvetica, 'Liberation Sans', sans-serif">`);
  for (const t of layout.texts) {
    const isTitle = t.size >= 5;
    parts.push(
      `<text x="${fmt(t.x)}" y="${fmt(t.y)}" font-size="${fmt(t.size)}" font-weight="${isTitle ? 700 : 400}" text-anchor="${anchor(t.align)}" dominant-baseline="central">${escapeXml(t.text)}</text>`,
    );
  }
  parts.push(`</g>`);
  return parts;
}

/**
 * Vẽ phiếu trả lời A4 dạng SVG theo đúng tọa độ mm từ `sheetLayout`.
 * Giữ nguyên: 4 ô định vị góc đen đặc, 9 ô mốc kiểm cong đen đặc, mã bố cục, ô tròn rỗng không in chữ bên trong.
 */
export function renderSheetSvg(questionCount: number, existingLayout?: SheetLayout): string {
  const safeCount = Math.max(1, Math.min(MAX_SHEET_QUESTIONS, Math.round(questionCount)));
  const layout = existingLayout ?? sheetLayout(safeCount);
  const parts = svgHead(layout, `Phiếu trả lời trắc nghiệm ${layout.questionCount} câu`);

  // Ô tô SBD (6 cột x 10 hàng) — rỗng, không chữ bên trong.
  for (const col of layout.studentCode) {
    for (const pt of col) {
      parts.push(circle(pt.x, pt.y, layout.bubbleRadius, layout.bubbleStroke));
    }
  }

  // Ô tô Mã đề (3 cột x 10 hàng) — rỗng, không chữ bên trong.
  for (const col of layout.variantCode) {
    for (const pt of col) {
      parts.push(circle(pt.x, pt.y, layout.bubbleRadius, layout.bubbleStroke));
    }
  }

  // Ô tô đáp án A–D — rỗng, không chữ bên trong.
  for (const q of layout.answers) {
    for (const b of q.bubbles) {
      parts.push(circle(b.x, b.y, layout.bubbleRadius, layout.bubbleStroke));
    }
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

/** Phiếu THPT / kiểm tra định kỳ (mẫu 51–57). Mã mẫu khác ném RangeError. */
export function renderExamSheetSvg(templateId: number): string {
  const layout = examSheetLayout(templateId);
  const parts = svgHead(layout, `Phiếu trả lời mẫu ${templateId}`);
  const frame = (kind: string, b: { x: number; y: number; width: number; height: number }) =>
    `<rect data-box="${kind}" x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.width)}" height="${fmt(b.height)}" fill="none" stroke="#000000" stroke-width="0.25"/>`;
  parts.push(...layout.boxes.map((b) => frame("answer", b)));
  parts.push(...[...layout.writeBoxes.student, ...layout.writeBoxes.variant].map((b) => frame("write", b)));
  const bubbles: Point[] = [
    ...layout.studentCode.flat(),
    ...layout.variantCode.flat(),
    ...layout.part1.flatMap((q) => q.bubbles),
    ...layout.part2.flatMap((q) => q.rows.flat()),
    ...layout.part3.flatMap((q) => q.columns.flatMap((c) => c.points)),
    ...(layout.essay ? [...layout.essay.whole, ...layout.essay.frac] : []),
  ];
  parts.push(...bubbles.map((p) => circle(p.x, p.y, layout.bubbleRadius, layout.bubbleStroke)));
  parts.push(`</svg>`);
  return parts.join("\n");
}

/**
 * Tạo trang HTML độc lập để in trực tiếp ra A4 (khóa tỉ lệ 100%, không co giãn).
 */
export function buildPrintableSheetHtml(questionCount: number, title?: string): string {
  const safeCount = Math.max(1, Math.min(MAX_SHEET_QUESTIONS, Math.round(questionCount)));
  const pageTitle = title?.trim() || `Phiếu trả lời trắc nghiệm (${safeCount} câu)`;
  return printablePage(pageTitle, renderSheetSvg(safeCount));
}

export function buildPrintableExamSheetHtml(templateId: number, title?: string): string {
  const svg = renderExamSheetSvg(templateId);
  return printablePage(title?.trim() || `Phiếu trả lời mẫu ${templateId}`, svg);
}

function printablePage(pageTitle: string, svg: string): string {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeXml(pageTitle)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #e9ecef;
      font-family: system-ui, -apple-system, sans-serif;
      color: #1f2933;
    }
    .print-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 16px;
      background: #1d4e6f;
      color: #fff;
    }
    .print-toolbar p {
      margin: 0;
      font-size: 14px;
    }
    .print-btn {
      min-height: 44px;
      padding: 0 18px;
      border: 0;
      border-radius: 6px;
      background: #fff;
      color: #1d4e6f;
      font-weight: 700;
      font-size: 14px;
      cursor: pointer;
    }
    .sheet-frame {
      display: flex;
      justify-content: center;
      padding: 16px;
    }
    .sheet-page {
      width: 210mm;
      height: 297mm;
      background: #fff;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
      line-height: 0;
      overflow: hidden;
    }
    .sheet-page svg {
      width: 210mm;
      height: 297mm;
      display: block;
    }
    @media print {
      html, body {
        background: #fff;
        width: 210mm;
        height: 297mm;
      }
      .print-toolbar {
        display: none !important;
      }
      .sheet-frame {
        padding: 0;
        display: block;
      }
      .sheet-page {
        box-shadow: none;
        width: 210mm;
        height: 297mm;
        page-break-after: avoid;
      }
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <p><strong>${escapeXml(pageTitle)}</strong> — Nhấn <strong>Ctrl+P</strong> (<strong>Cmd+P</strong> trên macOS) để in. Chọn khổ <strong>A4</strong>, tỉ lệ <strong>100%</strong> (tắt "Vừa khít trang / Fit to page").</p>
  </div>
  <main class="sheet-frame">
    <div class="sheet-page" data-testid="printable-omr-sheet">
      ${svg}
    </div>
  </main>
</body>
</html>`;
}
