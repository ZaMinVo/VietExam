// Ảnh giả lập phiếu THPT: tự vẽ trang từ ExamSheetLayout rồi "chụp" bằng máy ảnh giả lập của lõi.
import { disk, INK, PAPER, photograph, PX_PER_MM, type Shot } from "../../packages/core/src/omr/synth.testutil";
import type { Box, Label, Layout, Point, TF } from "./api";

export type Edit = (page: Float32Array, width: number) => void;

export interface Fill {
  studentCode: string;
  variantCode: string;
  part1: (Label | null)[];
  /** Mỗi ý: "D", "S", "DS" (tô cả hai) hoặc null. */
  part2: (TF | "DS" | null)[][];
  part3: (string | null)[];
  /** Chỉ số ô tô ở cột nguyên (0–3) và cột lẻ (0–3 ứng 00, 25, 50, 75). */
  essay: { whole: number | null; frac: number | null };
}

/** Phiếu tô đủ, đáp án cố định theo vị trí. */
export function filled(layout: Layout): Fill {
  const shorts = ["-1,5", "2024", "0,25", "7", "-3", "12,5", "100", "0", "9,9", "45"];
  return {
    studentCode: "001209",
    variantCode: "107",
    part1: layout.part1.map((_, i) => (["A", "B", "C", "D"] as const)[i % 4]!),
    part2: layout.part2.map((_, i) => [0, 1, 2, 3].map((k) => ((i + k) % 2 === 0 ? "D" : "S"))),
    part3: layout.part3.map((_, i) => shorts[i]!),
    essay: layout.essay ? { whole: 2, frac: 1 } : { whole: null, frac: null },
  };
}

/** Vị trí các ô phải tô để viết chuỗi vào một câu phần III, từ cột đầu. */
export function shortPoints(layout: Layout, question: number, value: string): Point[] {
  return [...value].map((char, column) => {
    const { chars, points } = layout.part3[question]!.columns[column]!;
    const k = Array.from(chars).indexOf(char);
    if (k < 0) throw new Error(`Cột ${column + 1} không có ký tự "${char}"`);
    return points[k]!;
  });
}

export const allBubbles = (layout: Layout): Point[] => [
  ...layout.studentCode.flat(),
  ...layout.variantCode.flat(),
  ...layout.part1.flatMap((q) => q.bubbles),
  ...layout.part2.flatMap((q) => q.rows.flat()),
  ...layout.part3.flatMap((q) => q.columns.flatMap((c) => c.points)),
  ...(layout.essay ? [...layout.essay.whole, ...layout.essay.frac] : []),
];

function print(layout: Layout, fill: Fill): Edit {
  return (page, width) => {
    page.fill(PAPER);
    const rect = (x: number, y: number, w: number, h: number, gray: number) => {
      for (let py = Math.max(0, Math.round(y * PX_PER_MM)); py < Math.round((y + h) * PX_PER_MM); py++) {
        for (let px = Math.max(0, Math.round(x * PX_PER_MM)); px < Math.round((x + w) * PX_PER_MM); px++) {
          page[py * width + px] = gray;
        }
      }
    };
    for (const m of [...layout.markers, ...layout.checkMarks, ...layout.codeCells.filter((c) => c.filled)]) {
      rect(m.x - m.size / 2, m.y - m.size / 2, m.size, m.size, INK);
    }
    const frame = (b: Box) => {
      rect(b.x, b.y, b.width, 0.3, INK);
      rect(b.x, b.y + b.height - 0.3, b.width, 0.3, INK);
      rect(b.x, b.y, 0.3, b.height, INK);
      rect(b.x + b.width - 0.3, b.y, 0.3, b.height, INK);
    };
    [...layout.boxes, ...layout.writeBoxes.student, ...layout.writeBoxes.variant].forEach(frame);
    // Vạch thay cho chữ in, để bộ đọc có thứ phải bỏ qua.
    for (const t of layout.texts) {
      const w = t.text.length * t.size * 0.5;
      const left = t.align === "left" ? t.x : t.align === "right" ? t.x - w : t.x - w / 2;
      for (let i = 0; i + 1 < w; i += t.size * 0.6) rect(left + i, t.y - t.size / 3, t.size * 0.25, t.size * 0.66, 60);
    }
    const r = layout.bubbleRadius;
    const half = layout.bubbleStroke / 2;
    for (const c of allBubbles(layout)) {
      for (let py = Math.floor((c.y - r - half) * PX_PER_MM); py <= (c.y + r + half) * PX_PER_MM; py++) {
        for (let px = Math.floor((c.x - r - half) * PX_PER_MM); px <= (c.x + r + half) * PX_PER_MM; px++) {
          if (Math.abs(Math.hypot((px + 0.5) / PX_PER_MM - c.x, (py + 0.5) / PX_PER_MM - c.y) - r) <= half) {
            page[py * width + px] = INK;
          }
        }
      }
    }
    const marks: Point[] = [];
    [...fill.studentCode].forEach((d, c) => d !== " " && marks.push(layout.studentCode[c]![Number(d)]!));
    [...fill.variantCode].forEach((d, c) => d !== " " && marks.push(layout.variantCode[c]![Number(d)]!));
    fill.part1.forEach((v, i) => v && marks.push(layout.part1[i]!.bubbles["ABCD".indexOf(v)]!));
    fill.part2.forEach((rows, i) =>
      rows.forEach((v, k) => {
        if (v?.includes("D")) marks.push(layout.part2[i]!.rows[k]![0]!);
        if (v?.includes("S")) marks.push(layout.part2[i]!.rows[k]![1]!);
      }),
    );
    fill.part3.forEach((v, i) => v && marks.push(...shortPoints(layout, i, v)));
    if (layout.essay && fill.essay.whole !== null) marks.push(layout.essay.whole[fill.essay.whole]!);
    if (layout.essay && fill.essay.frac !== null) marks.push(layout.essay.frac[fill.essay.frac]!);
    for (const p of marks) disk(p, r * 0.95, 40)(page, width);
  };
}

export function shoot(layout: Layout, fill: Fill, edits: Edit[] = [], shot: Shot = {}) {
  return photograph(
    { questionCount: 1, studentCode: "", variantCode: "", answers: {} },
    {
      ...shot,
      edit: (page, width) => {
        print(layout, fill)(page, width);
        edits.forEach((edit) => edit(page, width));
      },
    },
  );
}
