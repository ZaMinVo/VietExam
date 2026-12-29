import { describe, expect, it } from "vitest";
import { sheetLayout } from "@vietexam/core/omr/layout";
import { readSheet } from "@vietexam/core/omr/read";
import { confirmedFromScan, toAttemptEvents } from "@vietexam/core/omr/events";
import { importCsv } from "@vietexam/core/import/csv";
import { importPaperAnswers } from "@vietexam/core/import/paper";
import { mixExam } from "@vietexam/core/mix";
import { SAMPLE_CSV, SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID } from "./helpers.ts";

// Vẽ ảnh RGBA từ bố cục mm theo đúng thông số trong spec answer-sheet-omr.
function renderSheetRgba(
  questionCount: number,
  studentDigits: number[],
  variantDigits: number[],
  answers: Array<number | number[] | null>,
  pxPerMm = 4,
): { width: number; height: number; data: Uint8ClampedArray } {
  const width = 210 * pxPerMm;
  const height = 297 * pxPerMm;
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255); // nền trắng

  const setPixel = (x: number, y: number, shade: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const idx = (y * width + x) * 4;
    data[idx] = shade;
    data[idx + 1] = shade;
    data[idx + 2] = shade;
    data[idx + 3] = 255;
  };

  const fillRectMm = (cx: number, cy: number, size: number) => {
    const x0 = Math.round((cx - size / 2) * pxPerMm);
    const x1 = Math.round((cx + size / 2) * pxPerMm);
    const y0 = Math.round((cy - size / 2) * pxPerMm);
    const y1 = Math.round((cy + size / 2) * pxPerMm);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) setPixel(x, y, 0);
    }
  };

  const drawCircleMm = (cx: number, cy: number, r: number, filled: boolean) => {
    const px = cx * pxPerMm;
    const py = cy * pxPerMm;
    const pr = r * pxPerMm;
    const stroke = 0.35 * pxPerMm;
    const minX = Math.floor(px - pr - 2);
    const maxX = Math.ceil(px + pr + 2);
    const minY = Math.floor(py - pr - 2);
    const maxY = Math.ceil(py + pr + 2);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const d = Math.hypot(x - px, y - py);
        if (filled && d <= pr) setPixel(x, y, 10);
        else if (!filled && Math.abs(d - pr) <= stroke / 2) setPixel(x, y, 60);
      }
    }
  };

  // 4 mốc góc 8 mm
  for (const [x, y] of [
    [12, 12],
    [198, 12],
    [198, 285],
    [12, 285],
  ] as const) {
    fillRectMm(x, y, 8);
  }

  // Mốc kiểm phẳng 4 mm
  for (const x of [12, 96, 198]) {
    for (const y of [80, 148, 216]) {
      if (x === 12 || x === 198 || y === 80 || y === 216) fillRectMm(x, y, 4);
      else fillRectMm(x, y, 4);
    }
  }

  // 14 bit mã số câu tại x = 20 + 6i, y = 42
  const bits: number[] = [1];
  for (let b = 5; b >= 0; b--) bits.push((questionCount >> b) & 1);
  for (let b = 5; b >= 0; b--) bits.push(((questionCount >> b) & 1) ^ 1);
  bits.push(1);
  bits.forEach((bit, i) => {
    if (bit === 1) fillRectMm(20 + 6 * i, 42, 4);
  });

  // Số báo danh 6 cột: x = 40 + 7c, y = 64 + 5.6d
  for (let c = 0; c < 6; c++) {
    for (let d = 0; d < 10; d++) {
      drawCircleMm(40 + 7 * c, 64 + 5.6 * d, 2.2, studentDigits[c] === d);
    }
  }

  // Mã đề 3 cột: x = 130 + 7c, y = 64 + 5.6d
  for (let c = 0; c < 3; c++) {
    for (let d = 0; d < 10; d++) {
      drawCircleMm(130 + 7 * c, 64 + 5.6 * d, 2.2, variantDigits[c] === d);
    }
  }

  // Câu trả lời: 25 câu mỗi cột, x = 46 + 84*col + 8*opt, y = 130 + 5.9*row
  for (let q = 0; q < questionCount; q++) {
    const col = Math.floor(q / 25);
    const row = q % 25;
    const ans = answers[q] ?? null;
    for (let o = 0; o < 4; o++) {
      const filled = Array.isArray(ans) ? ans.includes(o) : ans === o;
      drawCircleMm(46 + 84 * col + 8 * o, 130 + 5.9 * row, 2.2, filled);
    }
  }

  return { width, height, data };
}

function rotate180(img: { width: number; height: number; data: Uint8ClampedArray }) {
  const out = new Uint8ClampedArray(img.data.length);
  const pxCount = img.width * img.height;
  for (let i = 0; i < pxCount; i++) {
    const src = i * 4;
    const dst = (pxCount - 1 - i) * 4;
    out[dst] = img.data[src]!;
    out[dst + 1] = img.data[src + 1]!;
    out[dst + 2] = img.data[src + 2]!;
    out[dst + 3] = img.data[src + 3]!;
  }
  return { width: img.width, height: img.height, data: out };
}

describe("answer-sheet-omr", () => {
  describe("Bố cục phiếu", () => {
    it("40 câu: câu 26 nằm đầu cột thứ hai", () => {
      const layout = sheetLayout(40);
      expect(layout.answers).toHaveLength(40);
      const q1 = layout.answers[0]!;
      const q26 = layout.answers[25]!;
      expect(q26.position).toBe(26);
      expect(q26.bubbles[0]!.x).toBe(q1.bubbles[0]!.x + 84);
      expect(q26.bubbles[0]!.y).toBe(q1.bubbles[0]!.y);
    });

    it("Biên: n = 1 và n = 50 đều tạo được", () => {
      expect(sheetLayout(1).answers).toHaveLength(1);
      expect(sheetLayout(50).answers).toHaveLength(50);
    });

    it("Ngoài biên: n = 0 hoặc 51 ném RangeError 'question count must be 1–50'", () => {
      expect(() => sheetLayout(0)).toThrow(RangeError);
      expect(() => sheetLayout(0)).toThrow("question count must be 1–50");
      expect(() => sheetLayout(51)).toThrow(RangeError);
    });
  });

  describe("Đọc ảnh phiếu", () => {
    it("Ảnh phiếu tô rõ đọc đúng mã và đáp án, uncertain=false", () => {
      const img = renderSheetRgba(3, [0, 0, 0, 0, 0, 1], [1, 0, 1], [0, 1, 2]);
      const res = readSheet(img);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.sheet.questionCount).toBe(3);
        expect(res.sheet.studentCode.value).toBe("000001");
        expect(res.sheet.variantCode.value).toBe("101");
        expect(res.sheet.answers.map((a) => a.selected)).toEqual(["A", "B", "C"]);
        expect(res.sheet.answers.every((a) => !a.uncertain)).toBe(true);
      }
    });

    it("Ảnh xoay 180° cho kết quả như cũ", () => {
      const img = rotate180(renderSheetRgba(3, [0, 0, 0, 0, 0, 1], [1, 0, 1], [0, 1, 2]));
      const res = readSheet(img);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.sheet.studentCode.value).toBe("000001");
        expect(res.sheet.variantCode.value).toBe("101");
        expect(res.sheet.answers.map((a) => a.selected)).toEqual(["A", "B", "C"]);
      }
    });

    it("Ảnh nhỏ 299×299 trả BAD_IMAGE", () => {
      const res = readSheet({
        width: 299,
        height: 299,
        data: new Uint8ClampedArray(299 * 299 * 4),
      });
      expect(res).toEqual({
        ok: false,
        error: {
          code: "BAD_IMAGE",
          message: "Ảnh không đọc được hoặc quá nhỏ. Hãy chụp lại.",
        },
      });
    });

    it("Ảnh trắng không mốc góc trả MARKERS_NOT_FOUND", () => {
      const data = new Uint8ClampedArray(400 * 500 * 4);
      data.fill(255);
      const res = readSheet({ width: 400, height: 500, data });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("MARKERS_NOT_FOUND");
    });
  });

  describe("Phán định ô tô", () => {
    it("Một ô tô đầy (B), bỏ trống (null chắc chắn), hai ô đầy A và C (multiple)", () => {
      const img = renderSheetRgba(3, [0, 0, 0, 0, 0, 1], [1, 0, 1], [1, null, [0, 2]]);
      const res = readSheet(img);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.sheet.answers[0]).toMatchObject({ selected: "B", uncertain: false });
        expect(res.sheet.answers[1]).toMatchObject({ selected: null, uncertain: false });
        expect(res.sheet.answers[2]).toMatchObject({
          selected: null,
          uncertain: true,
          reason: "multiple",
        });
      }
    });
  });

  describe("Xác nhận và đổi thành sự kiện", () => {
    function sampleMixed() {
      const bank = importCsv(new TextEncoder().encode(SAMPLE_CSV), "mau.csv").questions;
      return mixExam(bank, {
        variant_count: 2,
        seed: "2026",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      });
    }

    it("Cùng bài nhập hai đường (quét và CSV) cho attempt_id, session_id, selected giống nhau", () => {
      const { answerKey, variants } = sampleMixed();
      const answered_at = "2026-12-29T00:00:00.000Z";
      const fromScan = toAttemptEvents(
        [{ studentCode: "000001", variantCode: "101", answers: ["A", "B", "C"] }],
        answerKey,
        variants,
        { answered_at },
      );
      const fromCsv = importPaperAnswers(
        new TextEncoder().encode("student_code,variant_code,1,2,3\n000001,101,A,B,C\n"),
        answerKey,
        variants,
        { answered_at },
      );
      expect(fromScan.events.map((e) => [e.attempt_id, e.session_id, e.selected])).toEqual(
        fromCsv.events.map((e) => [e.attempt_id, e.session_id, e.selected]),
      );
    });

    it("Quét lại cùng số báo danh dùng phiếu sau và có cảnh báo", () => {
      const { answerKey, variants } = sampleMixed();
      const res = toAttemptEvents(
        [
          { studentCode: "000001", variantCode: "101", answers: ["A", "A", "A"] },
          { studentCode: "000001", variantCode: "101", answers: ["B", "B", "B"] },
        ],
        answerKey,
        variants,
        { answered_at: "2026-12-29T00:00:00.000Z" },
      );
      // Mã 101 câu 1 là Q1 option_order CBAD => chọn B là phương án gốc B.
      expect(res.events).toHaveLength(3);
      expect(res.events[0]?.selected).toBe("B");
      expect(
        res.warnings.some((w) =>
          w.message.includes("Số báo danh 000001 được chấm lại; dùng phiếu quét sau cùng."),
        ),
      ).toBe(true);
    });

    it("Còn ô không chắc thì confirmedFromScan trả undefined", () => {
      const img = renderSheetRgba(3, [0, 0, 0, 0, 0, 1], [1, 0, 1], [0, 1, [0, 2]]);
      const res = readSheet(img);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(confirmedFromScan(res.sheet)).toBeUndefined();
      }
    });
  });

  describe("Kiểu bố cục", () => {
    it("SheetLayout đủ trường và đúng kích thước đã công bố", () => {
      const l = sheetLayout(30);
      expect(l.page).toEqual({ width: 210, height: 297 });
      expect(l.questionCount).toBe(30);
      expect(l.markers.map((m) => [m.x, m.y, m.size])).toEqual([
        [12, 12, 8],
        [198, 12, 8],
        [198, 285, 8],
        [12, 285, 8],
      ]);
      expect(l.checkMarks).toHaveLength(9);
      expect(l.codeCells).toHaveLength(14);
      expect(typeof l.codeCells[0]!.filled).toBe("boolean");
      expect(l.studentCode.map((c) => c.length)).toEqual([10, 10, 10, 10, 10, 10]);
      expect(l.variantCode.map((c) => c.length)).toEqual([10, 10, 10]);
      expect(l.answers).toHaveLength(30);
      expect(l.answers[0]!.bubbles.map((b) => b.label)).toEqual(["A", "B", "C", "D"]);
      expect([l.bubbleRadius, l.bubbleStroke]).toEqual([2.2, 0.35]);
      for (const t of l.texts) expect(["left", "center", "right"]).toContain(t.align);
    });
  });

  describe("Kiểu đọc và xác nhận", () => {
    it("ScannedSheet, ConfirmedSheet và answered_at mặc định", () => {
      const res = readSheet(renderSheetRgba(3, [0, 0, 0, 0, 0, 1], [1, 0, 1], [1, null, 2]));
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.sheet.questionCount).toBe(3);
      expect(res.sheet.blocked).toBe(false);
      expect(res.sheet.corners).toHaveLength(4);
      expect(res.sheet.studentCode.value).toBe("000001");
      expect(res.sheet.studentCode.digits).toHaveLength(6);
      expect(res.sheet.answers[0]!.fills).toHaveLength(4);
      const confirmed = confirmedFromScan(res.sheet)!;
      expect(confirmed).toEqual({ studentCode: "000001", variantCode: "101", answers: ["B", null, "C"] });

      const { answerKey, variants } = mixExam(
        importCsv(new TextEncoder().encode(SAMPLE_CSV), "mau.csv").questions,
        {
          variant_count: 1,
          seed: "2026",
          question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
          locked_tail: [],
          shuffle_options: true,
          balance_topics: false,
        },
      );
      const out = toAttemptEvents([confirmed], answerKey, variants);
      expect(out.events[0]!.answered_at).toBe("1970-01-01T00:00:00.000Z");
      expect(Array.isArray(out.warnings)).toBe(true);
    });
  });
});
