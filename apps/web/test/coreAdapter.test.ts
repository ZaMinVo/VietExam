import { describe, expect, it } from "vitest";
import {
  MAX_CSV_BYTES,
  SAMPLE_CSV_NAME,
  SAMPLE_CSV_TEXT,
  escapeCsvCell,
  exportExam,
  importCsv,
  mixExam,
} from "../src/teacher/coreAdapter";

describe("coreAdapter (@vietexam/core)", () => {
  it("nhập dữ liệu mẫu trả về câu hợp lệ và các cảnh báo có severity + locator", () => {
    const bytes = new TextEncoder().encode(SAMPLE_CSV_TEXT);
    const result = importCsv(bytes, SAMPLE_CSV_NAME);

    expect(result.questions.length).toBe(9);
    expect(result.warnings.length).toBe(4);

    const codes = result.warnings.map((w) => w.code);
    expect(codes).toContain("UNKNOWN_FORMAT");
    expect(codes).toContain("MISSING_ANSWER");
    expect(codes).toContain("UNSUPPORTED_TYPE");
    expect(codes).toContain("BAD_ROW");

    for (const warning of result.warnings) {
      expect(["info", "warning", "error"]).toContain(warning.severity);
      expect(warning.locator).toMatch(/^row \d+$/);
    }
  });

  it("từ chối tệp CSV vượt quá 10 MB với severity error", () => {
    const oversized = new Uint8Array(MAX_CSV_BYTES + 1);
    const result = importCsv(oversized, "too-big.csv");

    expect(result.questions).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.code).toBe("FILE_TOO_LARGE");
    expect(result.warnings[0]?.severity).toBe("error");
  });

  it("mixExam tất định theo seed, giữ locked_tail ở cuối, answerKey dùng nhãn in và tôn trọng keep_option_order", () => {
    const { questions } = importCsv(new TextEncoder().encode(SAMPLE_CSV_TEXT), SAMPLE_CSV_NAME);
    const keepQuestion = questions.find((q) => q.keep_option_order);
    const lastTwo = questions.slice(-2).map((q) => q.id);

    expect(keepQuestion).toBeDefined();

    const config = {
      variant_count: 3,
      seed: "gk1-vatly-12",
      question_ids: questions.map((q) => q.id),
      locked_tail: lastTwo,
      shuffle_options: true,
      balance_topics: true,
    };

    const run1 = mixExam(questions, config);
    const run2 = mixExam(questions, config);

    expect(JSON.stringify(run1)).toBe(JSON.stringify(run2));
    expect(run1.variants).toHaveLength(3);

    const labels = "ABCDEF";
    const byId = new Map(questions.map((q) => [q.id, q]));

    for (const variant of run1.variants) {
      const tailIds = variant.items.slice(-2).map((item) => item.question_id);
      expect(tailIds).toEqual(lastTwo);

      const keepItem = variant.items.find((item) => item.question_id === keepQuestion?.id);
      expect(keepItem?.option_order).toEqual(keepQuestion?.options.map((o) => o.id));

      const key = run1.answerKey.variants[variant.variant_code] ?? [];
      expect(key).toHaveLength(variant.items.length);
      for (const item of variant.items) {
        const q = byId.get(item.question_id);
        const expectedIdx = item.option_order.indexOf(q?.correct[0] ?? "");
        expect(key[item.position - 1]).toBe(labels[expectedIdx]);
      }
    }
  });

  it("escapeCsvCell chặn formula injection và bao ngoặc kép", () => {
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe(`"'=SUM(A1:A2)"`);
    expect(escapeCsvCell("+1+1")).toBe(`"'+1+1"`);
    expect(escapeCsvCell("-10")).toBe(`"'-10"`);
    expect(escapeCsvCell("@cmd")).toBe(`"'@cmd"`);
    expect(escapeCsvCell("\tlead")).toBe(`"'\tlead"`);
  });

  it("exportExam xuất CSV thoát ô nguy hiểm và không kèm đáp án", () => {
    const csv = [
      "type,topic,question,A,B,C,D,answer,keep_order",
      'single,Test,"=1+1","=A","B","C","D",A,true',
    ].join("\n");
    const { questions } = importCsv(new TextEncoder().encode(csv), "danger.csv");
    const { variants } = mixExam(questions, {
      variant_count: 1,
      seed: "s1",
      question_ids: questions.map((q) => q.id),
      locked_tail: [],
      shuffle_options: false,
      balance_topics: false,
    });
    const variant = variants[0];
    expect(variant).toBeDefined();
    if (!variant) return;

    const text = new TextDecoder().decode(exportExam(variant, questions, "csv"));
    expect(text).toContain(`"'=1+1"`);
    expect(text).toContain(`"'=A"`);
    expect(text).not.toContain("correct_label");
  });
});
