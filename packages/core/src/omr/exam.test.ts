// Những chỗ đặc tả add-thpt-answer-sheets được ghi rõ khi viết mã: lý do phải hỏi ở ô tự luận và phần III.
import { describe, expect, it } from "vitest";
import { disk, photograph } from "./synth.testutil";
import { examSheetLayout } from "./layout";
import { readExamSheet, type ExamReadResult } from "./read";
import type { ExamSheetLayout, Point } from "./types";

const blank = { questionCount: 1, studentCode: "", variantCode: "", answers: {} };

/** Phiếu trống được vẽ từ layout, chỉ tô các điểm cho trước. */
function read(layout: ExamSheetLayout, marks: Point[]): ExamReadResult {
  return readExamSheet(
    photograph(blank, {
      edit: (page, width) => {
        page.fill(245);
        const ink = (p: Point, r: number, gray = 30) => disk(p, r, gray)(page, width);
        for (const m of [...layout.markers, ...layout.checkMarks, ...layout.codeCells.filter((c) => c.filled)]) {
          for (let y = -m.size / 2; y <= m.size / 2; y += 0.2) for (let x = -m.size / 2; x <= m.size / 2; x += 0.2) ink({ x: m.x + x, y: m.y + y }, 0.2);
        }
        const bubbles = [
          ...layout.studentCode.flat(),
          ...layout.variantCode.flat(),
          ...layout.part3.flatMap((q) => q.columns.flatMap((c) => c.points)),
          ...(layout.essay ? [...layout.essay.whole, ...layout.essay.frac] : []),
        ];
        for (const b of bubbles) {
          ink(b, layout.bubbleRadius + 0.17);
          ink(b, layout.bubbleRadius - 0.17, 245);
        }
        for (const p of marks) ink(p, layout.bubbleRadius * 0.95);
      },
    }),
  );
}
const sheet = (result: ExamReadResult) => {
  if (!result.ok) throw new Error(result.error.code);
  return result.sheet;
};

describe("lý do phải hỏi giáo viên", { timeout: 60_000 }, () => {
  it("chỉ tô một cột điểm tự luận: missing", () => {
    const l = examSheetLayout(54);
    expect(sheet(read(l, [l.essay!.whole[2]!])).essay).toEqual({ points100: null, uncertain: true, reason: "missing" });
  });

  it("3 điểm kèm 50: format", () => {
    const l = examSheetLayout(54);
    expect(sheet(read(l, [l.essay!.whole[3]!, l.essay!.frac[2]!])).essay).toEqual({ points100: null, uncertain: true, reason: "format" });
  });

  it("cột trống ở giữa số: format, không đưa ra con số đoán", () => {
    const l = examSheetLayout(57);
    const [a, , c] = l.part3[0]!.columns;
    const q = sheet(read(l, [a!.points[a!.chars.indexOf("1")]!, c!.points[c!.chars.indexOf("2")]!])).part3[0];
    expect(q).toEqual({ position: 1, value: null, uncertain: true, reason: "format" });
  });
});
