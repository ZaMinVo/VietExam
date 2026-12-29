import { describe, expect, it } from "vitest";
import { EXAM_TEMPLATE_IDS, EXAM_TEMPLATES, examSheetLayout, sheetLayout } from "@vietexam/core/omr/layout";
import { buildPrintableExamSheetHtml, buildPrintableSheetHtml, renderExamSheetSvg, renderSheetSvg } from "./sheetSvg";
import { isBlankCameraFrame, normalizeStudentCode } from "./omrClient";

describe("sheetSvg", () => {
  it("renders exact A4 dimensions, 4 markers, 9 checkMarks, filled codeCells, and empty bubbles", () => {
    const layout = sheetLayout(10);
    const svg = renderSheetSvg(10, layout);

    expect(svg).toContain('width="210mm"');
    expect(svg).toContain('height="297mm"');
    expect(svg).toContain('viewBox="0 0 210 297"');

    const filledCodeCount = layout.codeCells.filter((c) => c.filled).length;
    const rectCount = (svg.match(/<rect /g) ?? []).length;
    // 1 white background + 4 markers + 9 checkMarks + filled codeCells
    expect(rectCount).toBe(1 + layout.markers.length + layout.checkMarks.length + filledCodeCount);

    const circleCount = (svg.match(/<circle /g) ?? []).length;
    const expectedBubbles = 6 * 10 + 3 * 10 + 10 * 4;
    expect(circleCount).toBe(expectedBubbles);
    expect(svg).toContain('fill="none"');
  });

  it("wraps printable HTML with @page A4 portrait, margin 0, and no inline onclick handler", () => {
    const html = buildPrintableSheetHtml(40, "Phiếu kiểm tra 15 phút");
    expect(html).toContain("size: A4 portrait;");
    expect(html).toContain("margin: 0;");
    expect(html).toContain("Phiếu kiểm tra 15 phút");
    expect(html).not.toMatch(/\bonclick\s*=/i);
    expect(html).toContain("data-testid=\"printable-omr-sheet\"");
  });
});

describe("omrClient helpers", () => {
  it("normalizes leading zeros for student codes", () => {
    expect(normalizeStudentCode("000123")).toBe("123");
    expect(normalizeStudentCode("000000")).toBe("0");
    expect(normalizeStudentCode(" 0042 ")).toBe("42");
    expect(normalizeStudentCode("123456")).toBe("123456");
  });

  it("detects blank black camera frames and accepts bright frames", () => {
    const black = new Uint8ClampedArray(100 * 100 * 4);
    for (let i = 3; i < black.length; i += 4) black[i] = 255;
    expect(isBlankCameraFrame({ width: 100, height: 100, data: black })).toBe(true);

    const white = new Uint8ClampedArray(100 * 100 * 4).fill(255);
    expect(isBlankCameraFrame({ width: 100, height: 100, data: white })).toBe(false);
  });
});

describe("in phiếu THPT theo mẫu", () => {
  it.each(EXAM_TEMPLATE_IDS)("mẫu %i: một trang A4, đủ ô tròn, ô viết tay và tiêu đề", (id) => {
    const layout = examSheetLayout(id);
    const svg = renderExamSheetSvg(id);
    const bubbles =
      layout.studentCode.flat().length +
      layout.variantCode.flat().length +
      layout.part1.flatMap((q) => q.bubbles).length +
      layout.part2.flatMap((q) => q.rows.flat()).length +
      layout.part3.flatMap((q) => q.columns.flatMap((c) => c.points)).length +
      (layout.essay ? 8 : 0);
    expect(svg).toContain('viewBox="0 0 210 297"');
    expect(svg.match(/<circle /g)).toHaveLength(bubbles);
    expect(svg.match(/data-box="write"/g)).toHaveLength(9);
    expect(svg).toContain(EXAM_TEMPLATES.find((t) => t.id === id)!.name.replaceAll("&", "&amp;"));
    expect(buildPrintableExamSheetHtml(id)).toContain("size: A4 portrait");
  });
});
