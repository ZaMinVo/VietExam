import { describe, expect, it } from "vitest";
import { layoutCodeBits, sheetLayout } from "./layout";

describe("sheetLayout", () => {
  const layout = sheetLayout(50);
  const bubbles = [
    ...layout.studentCode.flat(),
    ...layout.variantCode.flat(),
    ...layout.answers.flatMap((q) => q.bubbles),
  ];

  it("has 4 corner markers, 6 SBD digits, 3 variant digits and 4 options per question", () => {
    expect(layout.page).toEqual({ width: 210, height: 297 });
    expect(layout.markers).toHaveLength(4);
    expect(layout.studentCode).toHaveLength(6);
    expect(layout.variantCode).toHaveLength(3);
    expect(layout.studentCode.every((c) => c.length === 10)).toBe(true);
    expect(layout.answers.map((q) => q.position)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(layout.answers.every((q) => q.bubbles.length === 4)).toBe(true);
  });

  it("keeps every bubble on the page, apart from each other, the markers and the code cells", () => {
    const r = layout.bubbleRadius;
    for (const [i, a] of bubbles.entries()) {
      expect(a.x - r).toBeGreaterThan(0);
      expect(a.x + r).toBeLessThan(210);
      expect(a.y + r).toBeLessThan(297);
      for (const b of bubbles.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(2 * r + 1);
      for (const m of [...layout.markers, ...layout.codeCells]) {
        expect(Math.hypot(a.x - m.x, a.y - m.y)).toBeGreaterThan(r + m.size);
      }
    }
  });

  it("has isolated check marks inside the sheet so bent paper can be followed", () => {
    expect(layout.checkMarks).toHaveLength(9);
    for (const c of layout.checkMarks) {
      for (const b of bubbles) expect(Math.hypot(c.x - b.x, c.y - b.y)).toBeGreaterThan(12);
    }
  });

  it("only lays out the questions that exist", () => {
    expect(sheetLayout(12).answers).toHaveLength(12);
  });

  it.each([0, 51, 1.5, Number.NaN])("rejects question count %s", (n) => {
    expect(() => sheetLayout(n)).toThrow(RangeError);
  });

  it("encodes the question count with its complement, so blank or solid areas never pass", () => {
    expect(layoutCodeBits(50).join("")).toBe("11100100011011");
    expect(sheetLayout(50).codeCells.map((c) => (c.filled ? 1 : 0))).toEqual(layoutCodeBits(50));
  });
});
