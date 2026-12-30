// exam-sheet-reading: đọc ảnh giả lập. Không thay cho ảnh chụp phiếu in thật (tasks 4.2).
import { describe, expect, it } from "vitest";
import { sheetLayout } from "@vietexam/core/omr/layout";
import { readSheet } from "@vietexam/core/omr/read";
import { circle, disk, filledSheet, INK, photograph, stroke, type Shot } from "../../packages/core/src/omr/synth.testutil";
import { IDS, layoutApi, readApi, type Layout, type Scanned } from "./api";
import { filled, shoot, shortPoints, type Edit, type Fill } from "./render";

const PHOTO = { timeout: 60_000 };

async function sheetOf(id: number) {
  return (await layoutApi()).examSheetLayout(id);
}
async function read(layout: Layout, fill: Fill, edits: Edit[] = [], shot?: Shot): Promise<Scanned> {
  const { readExamSheet } = await readApi();
  const result = readExamSheet(shoot(layout, fill, edits, shot));
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.sheet;
}
const values = (s: Scanned) => ({
  studentCode: [s.studentCode.value, s.studentCode.uncertain],
  variantCode: [s.variantCode.value, s.variantCode.uncertain],
  part1: s.part1.map((q) => [q.value, q.uncertain]),
  part2: s.part2.map((q) => q.statements.map((x) => [x.value, x.uncertain])),
  part3: s.part3.map((q) => [q.value, q.uncertain]),
  essay: s.essay && [s.essay.points100, s.essay.uncertain],
});
const truth = (l: Layout, f: Fill): ReturnType<typeof values> => ({
  studentCode: [f.studentCode, false],
  variantCode: [f.variantCode, false],
  part1: f.part1.map((v) => [v, false]),
  part2: f.part2.map((rows) => rows.map((v) => [v as "D" | "S" | null, false])),
  part3: f.part3.map((v) => [v, false]),
  essay: l.essay ? [f.essay.whole! * 100 + f.essay.frac! * 25, false] : null,
});

describe("exam-sheet-reading: phiếu rõ", PHOTO, () => {
  it("Ba phần", async () => {
    const l = await sheetOf(51);
    const f = filled(l);
    expect(f.part3.slice(0, 2)).toEqual(["-1,5", "2024"]);
    expect(values(await read(l, f))).toEqual(truth(l, f));
  });

  it.each(IDS)("Đọc phiếu rõ, chụp nghiêng, có ô để trống (mẫu %i)", async (id) => {
    const l = await sheetOf(id);
    const f = filled(l);
    if (f.part1.length) f.part1[0] = null;
    if (f.part2.length) f.part2[0]![3] = null;
    const sheet = await read(l, f, [], { rotate: 8, pitch: 8 });
    expect(sheet.templateId).toBe(id);
    expect(values(sheet)).toEqual(truth(l, f));
  });

  it("Mẫu không có tự luận", async () => {
    const l = await sheetOf(51);
    expect((await read(l, filled(l))).essay).toBeNull();
  });

  it("Đủ trường", async () => {
    const l = await sheetOf(54);
    const sheet = await read(l, filled(l));
    expect(Object.keys(sheet)).toEqual(
      expect.arrayContaining(["templateId", "studentCode", "variantCode", "part1", "part2", "part3", "essay", "blocked", "corners"]),
    );
    expect(sheet.corners).toHaveLength(4);
    expect(sheet.blocked).toBe(false);
    for (const part of [sheet.part1, sheet.part2, sheet.part3]) expect(part.map((q) => q.position)).toEqual(part.map((_, i) => i + 1));
  });

  it("Câu trả lời ngắn để trống", async () => {
    const l = await sheetOf(57);
    const f = filled(l);
    f.part3[4] = null;
    expect((await read(l, f)).part3[4]).toMatchObject({ value: null, uncertain: false });
  });

  it("Viết tay không đổi kết quả", async () => {
    const l = await sheetOf(54);
    const f = filled(l);
    const pen = [...l.writeBoxes.student, ...l.writeBoxes.variant].flatMap((b) => {
      const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      return [
        stroke(c, { x: -2, y: -2 }, { x: 2, y: 2 }, 0.8, INK),
        stroke(c, { x: -2, y: 2 }, { x: 2, y: -2 }, 0.8, INK),
      ];
    });
    expect(values(await read(l, f, pen))).toEqual(values(await read(l, f)));
  });
});

describe("exam-sheet-reading: nghi ngờ thì hỏi", PHOTO, () => {
  it("Cả Đ và S", async () => {
    const l = await sheetOf(51);
    const f = filled(l);
    f.part2[1]![2] = "DS";
    expect((await read(l, f)).part2[1]!.statements[2]).toMatchObject({ value: null, uncertain: true, reason: "multiple" });
  });

  it("Khoanh quanh ô Sai, không tô ô nào", async () => {
    const l = await sheetOf(51);
    const f = filled(l);
    f.part2[0]![0] = null;
    const s = l.part2[0]!.rows[0]![1]!;
    const sheet = await read(l, f, [circle(s, l.bubbleRadius + 0.8, 0.35, 90)]);
    expect(sheet.part2[0]!.statements[0]!.uncertain).toBe(true);
  });

  // Đặc tả đòi "ảnh nén không quá 68 KB": ở đây chỉ hạ độ phân giải (750×1000), không nén JPEG.
  it.each([235, 255])("Loá trắng ruột ô đã tô (độ xám %i, ảnh nhỏ)", async (gray) => {
    const l = await sheetOf(51);
    const f = filled(l);
    f.part2[0]![0] = "D";
    const d = l.part2[0]!.rows[0]![0]!;
    const sheet = await read(l, f, [disk(d, l.bubbleRadius * 0.7, gray)], { width: 750, height: 1000 });
    expect(sheet.part2[0]!.statements[0]!.uncertain).toBe(true);
  });

  it.each<[string, (l: Layout) => Edit]>([
    ["tô mờ", (l) => disk(l.part1[0]!.bubbles[1]!, l.bubbleRadius * 0.95, 170)],
    ["hai ô", (l) => disk(l.part1[0]!.bubbles[1]!, l.bubbleRadius * 0.95, 40)],
    ["tẩy còn vết", (l) => disk(l.part1[0]!.bubbles[1]!, l.bubbleRadius * 0.95, 185)],
    ["gạch chéo ô khác", (l) => stroke(l.part1[0]!.bubbles[1]!, { x: -1.5, y: -1.5 }, { x: 1.5, y: 1.5 }, 0.5, 40)],
    ["vết lạ quanh ô", (l) => circle(l.part1[0]!.bubbles[1]!, l.bubbleRadius + 0.8, 0.35, 90)],
  ])("Phần I %s thì bị đánh dấu", async (name, edit) => {
    const l = await sheetOf(51);
    const f = filled(l);
    // Câu 1 tô A; "tô mờ" thì chỉ có vết mờ ở B.
    if (name === "tô mờ") f.part1[0] = null;
    expect((await read(l, f, [edit(l)])).part1[0]!.uncertain).toBe(true);
  });

  it.each([
    ["Số không hợp lệ: chỉ có dấu trừ", "-"],
    ["Cột trống ở giữa số", "1 2"],
    ["Hai dấu phẩy", "1,,2"],
  ])("%s", async (_, value) => {
    const l = await sheetOf(51);
    const f = filled(l);
    f.part3[0] = null;
    const marks: Edit[] = [...value].flatMap((char, column) => {
      if (char === " ") return [];
      const { chars, points } = l.part3[0]!.columns[column]!;
      const k = Array.from(chars).indexOf(char);
      expect(k, `cột ${column + 1} có "${char}"`).toBeGreaterThanOrEqual(0);
      return [disk(points[k]!, l.bubbleRadius * 0.95, 40)];
    });
    const q = (await read(l, f, marks)).part3[0]!;
    expect(q.uncertain).toBe(true);
    if (value === "-") expect(q.reason).toBe("format");
  });

  it("Ô chọn ký tự theo thiết kế: '-' chỉ ở cột 1, ',' ở cột 2–3", async () => {
    const l = await sheetOf(57);
    for (const q of l.part3) {
      const has = (char: string) => q.columns.map((c) => Array.from(c.chars).includes(char));
      expect(has("-")).toEqual([true, false, false, false]);
      expect(has(",")).toEqual([false, true, true, false]);
    }
    expect(shortPoints(l, 0, "-1,5")).toHaveLength(4);
  });

  it.each<[string, number | null, number | null]>([
    ["nguyên 3 và lẻ 50", 3, 2],
    ["chỉ tô cột nguyên", 2, null],
    ["chỉ tô cột lẻ", null, 1],
  ])("Điểm tự luận quá trần hoặc thiếu nửa: %s", async (_, whole, frac) => {
    const l = await sheetOf(54);
    const f = filled(l);
    f.essay = { whole, frac };
    expect((await read(l, f)).essay?.uncertain).toBe(true);
  });

  it("Không tô gì ở ô tự luận", async () => {
    const l = await sheetOf(55);
    const f = filled(l);
    f.essay = { whole: null, frac: null };
    expect((await read(l, f)).essay).toMatchObject({ points100: null, uncertain: true, reason: "missing" });
  });

  it.each([
    ["Thiếu một cột SBD", "00 209", "107"],
    ["Thiếu một cột mã đề", "001209", "1 7"],
  ])("%s", async (_, studentCode, variantCode) => {
    const l = await sheetOf(51);
    expect((await read(l, { ...filled(l), studentCode, variantCode })).blocked).toBe(true);
  });
});

describe("exam-sheet-reading: từ chối và không lẫn phiếu cũ", PHOTO, () => {
  const errorOf = async (image: unknown) => {
    const result = (await readApi()).readExamSheet(image);
    return result.ok ? "ok" : result.error.code;
  };

  it("Che mốc giữa", async () => {
    const l = await sheetOf(51);
    const hide: Edit = disk({ x: 105, y: 148 }, 5, 235);
    expect(await errorOf(shoot(l, filled(l), [hide]))).toBe("SHEET_NOT_FLAT");
  });

  it("Thiếu ô định vị thì trả lỗi", async () => {
    const l = await sheetOf(51);
    const corner = l.markers[0]!;
    expect(await errorOf(shoot(l, filled(l), [disk(corner, corner.size, 235)]))).toBe("MARKERS_NOT_FOUND");
  });

  it.each(IDS)("Đưa nhầm phiếu: readSheet trên mẫu %i trả WRONG_SHEET", async (id) => {
    const l = await sheetOf(id);
    const result = readSheet(shoot(l, filled(l)));
    expect(result).toMatchObject({ ok: false, error: { code: "WRONG_SHEET" } });
    if (!result.ok) expect(result.error.message).toMatch(/phiếu/i);
  });

  it("readExamSheet trên phiếu cũ trả WRONG_SHEET", async () => {
    expect(sheetLayout(50).answers).toHaveLength(50);
    expect(await errorOf(photograph(filledSheet("old")))).toBe("WRONG_SHEET");
  });
});
