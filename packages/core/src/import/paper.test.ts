import { describe, expect, it } from "vitest";
import { analyze } from "../analyze/analyze";
import { toCsv } from "../export/csv";
import { mixExam } from "../mix/mix";
import type { Question } from "../schema";
import { MAX_CSV_BYTES } from "./csv";
import { importPaperAnswers } from "./paper";

const bank: Question[] = Array.from({ length: 4 }, (_, i) => ({
  id: `q${i + 1}`,
  type: "single",
  stem: [{ kind: "text", text: `Câu ${i + 1}` }],
  options: ["A", "B", "C", "D"].map((id) => ({ id, content: [{ kind: "text", text: id }] })),
  correct: ["ABCD"[i]!],
  keep_option_order: false,
  topic: "",
  tags: [],
  source: { file: "t", locator: "row 1" },
  simhash: "",
  low_confidence_hash: false,
  has_media: false,
  has_ole_equation: false,
}));

const { variants, answerKey } = mixExam(bank, {
  variant_count: 3,
  seed: "giấy",
  question_ids: bank.map((q) => q.id),
  locked_tail: [],
  shuffle_options: true,
  balance_topics: false,
});

// The core tsconfig has no DOM or Node types.
declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };
const utf8 = (text: string) => new TextEncoder().encode(text);
const read = (text: string) => importPaperAnswers(utf8(text), answerKey, variants);
const HEADER = "student_code,variant_code,1,2,3,4";

describe("importPaperAnswers", () => {
  it("maps printed labels to question_id and original option id in every variant", () => {
    // Every student marks the right answer as printed on their own variant.
    const rows = variants.map((v, i) => [`HS${i}`, v.variant_code, ...answerKey.variants[v.variant_code]!]);
    const { events, warnings } = read([HEADER, ...rows.map((r) => r.join(","))].join("\r\n"));

    expect(events).toHaveLength(12);
    for (const event of events) {
      const variant = variants.find((v) => v.variant_code === event.variant_code)!;
      expect(event.question_id).toBe(variant.items[event.position - 1]!.question_id);
      expect(event.selected).toBe(bank.find((q) => q.id === event.question_id)!.correct[0]);
      expect(event.time_spent_ms).toBeNull();
      expect(event.session_id).toBe(`paper-${answerKey.exam_id}`);
    }
    expect(warnings).toEqual([
      expect.objectContaining({ severity: "info", message: expect.stringContaining("không có dữ liệu thời gian") }),
    ]);

    const report = analyze(events, answerKey, bank, { variants });
    expect(report.attempts.map((a) => a.score)).toEqual([4, 4, 4]);
    expect(report.attempts[0]!.rapid_share.reason_if_null).toBe("NO_TIMING");
  });

  it("gives stable, distinct attempt ids", () => {
    const text = `${HEADER}\nHS1,101,A,B,C,D\nHS2,101,A,B,C,D`;
    const ids = [...new Set(read(text).events.map((e) => e.attempt_id))];
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(read(text)).toEqual(read(text));
  });

  it("reads a semicolon file with a BOM and Vietnamese headers, blanks included", () => {
    const { events } = read("\uFEFFSBD;Họ tên;Mã đề;Câu 1;Câu 2;Câu 3;Câu 4\n007;An;102;a;;-;d");
    expect(events.map((e) => e.student_code)).toEqual(["007", "007", "007", "007"]);
    expect(events.map((e) => e.selected === null)).toEqual([false, true, true, false]);
  });

  it("warns by row and keeps the good rows", () => {
    const { events, warnings } = read(
      [
        HEADER,
        ",101,A,B,C,D",
        "HS2,999,A,B,C,D",
        "HS3,constructor,A,B,C,D",
        "HS4,101,A,B,C,D,A",
        "HS5,101,AB,E,C,D",
        "HS5,101,A,B,C,D",
        `${"x".repeat(65)},101,A,B,C,D`,
        "",
        "HS6,101,A,B,C,D",
      ].join("\n"),
    );
    expect(warnings.filter((w) => w.severity === "warning").map((w) => [w.locator, w.code])).toEqual(
      [2, 3, 4, 5, 6, 6, 7, 8].map((row) => [`row ${row}`, "BAD_ROW"]),
    );
    expect([...new Set(events.map((e) => e.student_code))]).toEqual(["HS5", "HS6"]);
    expect(events.filter((e) => e.student_code === "HS5").map((e) => e.selected === null)).toEqual([
      true, true, false, false,
    ]);
  });

  it.each([
    ["no variant column", "student_code,1,2,3,4\nHS,A,B,C,D"],
    ["a question column is missing", "student_code,variant_code,1,2,4\nHS,101,A,B,D"],
    ["a column appears twice", `${HEADER},1\nHS,101,A,B,C,D,A`],
    ["a NUL byte", `${HEADER}\n\0`],
  ])("rejects the file: %s", (_, text) => {
    const { events, warnings } = read(text);
    expect(events).toEqual([]);
    expect(warnings).toMatchObject([{ code: "UNKNOWN_FORMAT", severity: "error" }]);
  });

  it("rejects files that are too large or not UTF-8", () => {
    const big = importPaperAnswers(new Uint8Array(MAX_CSV_BYTES + 1), answerKey, variants);
    expect(big.warnings).toMatchObject([{ code: "FILE_TOO_LARGE", severity: "error" }]);
    const latin = importPaperAnswers(new Uint8Array([0xff, 0xfe]), answerKey, variants);
    expect(latin.warnings).toMatchObject([{ code: "UNKNOWN_FORMAT", severity: "error" }]);
  });

  it("refuses a key that does not fit the variants", () => {
    expect(() => importPaperAnswers(utf8(HEADER), answerKey, variants.slice(1))).toThrow(RangeError);
  });

  it("a formula as student code is neutralised when written out again", () => {
    const { events } = read(`${HEADER}\n"=HYPERLINK(""x"")",101,A,B,C,D`);
    expect(events[0]!.student_code).toBe('=HYPERLINK("x")');
    expect(toCsv([[events[0]!.student_code]])).toBe('"\'=HYPERLINK(""x"")"\r\n');
  });
});
