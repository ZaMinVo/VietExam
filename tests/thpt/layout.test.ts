// exam-sheet-reading: chữ ký và bố cục. Tên test trùng tên Scenario.
import { describe, expect, it } from "vitest";
import { IDS, layoutApi, readApi, TEMPLATES } from "./api";
import { allBubbles } from "./render";

describe("exam-sheet-reading: bố cục", () => {
  it("Gọi được", async () => {
    const api = await layoutApi();
    const { readExamSheet } = await readApi();
    expect(api.examSheetLayout).toBeTypeOf("function");
    expect(readExamSheet).toBeTypeOf("function");
    expect([...api.EXAM_TEMPLATE_IDS]).toEqual(IDS);
    expect(api.EXAM_TEMPLATES.map((t) => t.id)).toEqual(IDS);
    expect(api.EXAM_TEMPLATES.map((t) => [t.id, t.part1, t.part2, t.part3, t.essay])).toEqual(TEMPLATES.map((t) => [...t]));
  });

  it("Danh sách mẫu", async () => {
    expect((await layoutApi()).EXAM_TEMPLATE_IDS).toHaveLength(7);
  });

  it("Gọi bố cục theo mã", async () => {
    expect((await layoutApi()).examSheetLayout(51).templateId).toBe(51);
  });

  it.each(IDS)("Lấy được bố cục (mẫu %i)", async (id) => {
    expect((await layoutApi()).examSheetLayout(id).templateId).toBe(id);
  });

  it("Thứ tự ô", async () => {
    const l = (await layoutApi()).examSheetLayout(51);
    const xs = l.part1[0]!.bubbles.map((p) => p.x);
    expect(xs).toHaveLength(4);
    expect(xs.every((x, i) => i === 0 || x > xs[i - 1]!)).toBe(true);
    for (const q of l.part2) {
      expect(q.rows).toHaveLength(4);
      for (const [d, s] of q.rows) expect(d!.x).toBeLessThan(s!.x);
    }
  });

  it.each(TEMPLATES)("Đúng số câu (mẫu %i)", async (id, part1, part2, part3, essay) => {
    const l = (await layoutApi()).examSheetLayout(id);
    expect([l.part1.length, l.part2.length, l.part3.length]).toEqual([part1, part2, part3]);
    expect(l.essay !== null).toBe(essay);
    if (l.essay) expect([l.essay.whole.length, l.essay.frac.length]).toEqual([4, 4]);
    expect(l.studentCode.map((c) => c.length)).toEqual(Array(6).fill(10));
    expect(l.variantCode.map((c) => c.length)).toEqual(Array(3).fill(10));
    for (const part of [l.part1, l.part2, l.part3]) expect(part.map((q) => q.position)).toEqual(part.map((_, i) => i + 1));
    for (const q of l.part3) {
      expect(q.columns).toHaveLength(4);
      for (const c of q.columns) expect(c.points).toHaveLength(c.chars.length);
    }
  });

  it.each(IDS)("Vừa một tờ A4, ô không chồng nhau hay lên mốc (mẫu %i)", async (id) => {
    const l = (await layoutApi()).examSheetLayout(id);
    expect(l.page).toEqual({ width: 210, height: 297 });
    const r = l.bubbleRadius;
    const bubbles = allBubbles(l);
    const marks = [...l.markers, ...l.checkMarks, ...l.codeCells];
    expect(bubbles.filter((p) => p.x < r || p.y < r || p.x > 210 - r || p.y > 297 - r)).toEqual([]);
    expect(bubbles.filter((a, i) => bubbles.slice(i + 1).some((b) => Math.hypot(a.x - b.x, a.y - b.y) < 2 * r))).toEqual([]);
    expect(
      bubbles.filter((p) => marks.some((m) => Math.abs(p.x - m.x) < r + m.size / 2 && Math.abs(p.y - m.y) < r + m.size / 2)),
    ).toEqual([]);
  });

  it("Tên mẫu 53", async () => {
    const { EXAM_TEMPLATES, examSheetLayout } = await layoutApi();
    const name = "LỊCH SỬ - GDKT&PL - TIN HỌC - CÔNG NGHỆ (THPT)";
    expect(EXAM_TEMPLATES.find((t) => t.id === 53)?.name).toBe(name);
    expect(examSheetLayout(53).texts.map((t) => t.text)).toContain(name);
  });

  it("Mã mẫu không hợp lệ", async () => {
    const { examSheetLayout } = await layoutApi();
    for (const id of [50, 58]) expect(() => examSheetLayout(id)).toThrow(RangeError);
  });

  it.each(IDS)("Đúng vị trí ô viết tay (mẫu %i)", async (id) => {
    const l = (await layoutApi()).examSheetLayout(id);
    for (const [boxes, columns] of [
      [l.writeBoxes.student, l.studentCode],
      [l.writeBoxes.variant, l.variantCode],
    ] as const) {
      expect(boxes).toHaveLength(columns.length);
      boxes.forEach((b, i) => {
        const top = columns[i]![0]!;
        expect(b.x).toBeLessThanOrEqual(top.x);
        expect(b.x + b.width).toBeGreaterThanOrEqual(top.x);
        expect(b.y + b.height).toBeLessThanOrEqual(top.y - l.bubbleRadius);
      });
    }
  });

  it.each(IDS)("Ô tròn rỗng: không có hình hay chữ bên trong (mẫu %i)", async (id) => {
    const l = (await layoutApi()).examSheetLayout(id);
    const inner = l.bubbleRadius - l.bubbleStroke;
    const touches = (x0: number, y0: number, x1: number, y1: number) =>
      allBubbles(l).some((p) => Math.hypot(p.x - Math.max(x0, Math.min(x1, p.x)), p.y - Math.max(y0, Math.min(y1, p.y))) < inner);
    const edges = [...l.boxes, ...l.writeBoxes.student, ...l.writeBoxes.variant].flatMap((b) => [
      [b.x, b.y, b.x + b.width, b.y],
      [b.x, b.y + b.height, b.x + b.width, b.y + b.height],
      [b.x, b.y, b.x, b.y + b.height],
      [b.x + b.width, b.y, b.x + b.width, b.y + b.height],
    ]);
    expect(edges.filter(([a, b, c, d]) => touches(a!, b!, c!, d!))).toEqual([]);
    // Bề rộng chữ lấy thấp (0,35 × cỡ mỗi ký tự) để không bắt nhầm.
    const words = l.texts.filter((t) => {
      const w = t.text.length * t.size * 0.35;
      const x = t.align === "left" ? t.x : t.align === "right" ? t.x - w : t.x - w / 2;
      return touches(x, t.y - t.size * 0.3, x + w, t.y + t.size * 0.3);
    });
    expect(words).toEqual([]);
  });
});
