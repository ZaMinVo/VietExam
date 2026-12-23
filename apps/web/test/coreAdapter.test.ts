import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import type { Question } from "@vietexam/core/schema";
import {
  MAX_CSV_BYTES,
  MAX_DOCX_BYTES,
  SAMPLE_CSV_NAME,
  SAMPLE_CSV_TEXT,
  buildIndex,
  escapeCsvCell,
  exportExam,
  findDuplicates,
  importCsv,
  importDocx,
  mixExam,
  search,
} from "../src/teacher/coreAdapter";

function makeSyntheticQuestions(count: number): Question[] {
  const topics = ["Dao động cơ", "Sóng cơ", "Điện xoay chiều", "Quang học", "Vật lý hạt nhân"];
  return Array.from({ length: count }, (_, i) => {
    const topic = topics[i % topics.length] ?? "Dao động cơ";
    const stem = `Câu hỏi mẫu số ${i + 1} thuộc chủ đề ${topic} có giá trị đo bằng ${(i * 7) % 100} đơn vị.`;
    return {
      id: `syn_${i + 1}`,
      type: "single",
      stem: [{ kind: "text", text: stem }],
      options: [
        { id: "A", content: [{ kind: "text", text: `Giá trị ${i + 1}` }] },
        { id: "B", content: [{ kind: "text", text: `Giá trị ${i + 2}` }] },
        { id: "C", content: [{ kind: "text", text: `Giá trị ${i + 3}` }] },
        { id: "D", content: [{ kind: "text", text: `Giá trị ${i + 4}` }] },
      ],
      correct: ["A"],
      keep_option_order: false,
      topic,
      tags: ["benchmark"],
      source: { file: "synthetic.csv", locator: `row ${i + 2}` },
      simhash: "0000000000000000",
      low_confidence_hash: false,
      has_media: false,
      has_ole_equation: false,
    };
  });
}

describe("coreAdapter (@vietexam/core)", () => {
  it("nhập dữ liệu mẫu trả về 10 câu hợp lệ và các cảnh báo có severity + locator", () => {
    const bytes = new TextEncoder().encode(SAMPLE_CSV_TEXT);
    const result = importCsv(bytes, SAMPLE_CSV_NAME);

    expect(result.questions.length).toBe(10);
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

  it("findDuplicates phát hiện cặp gần trùng trong dữ liệu mẫu ở ngưỡng mặc định 3", () => {
    const { questions } = importCsv(new TextEncoder().encode(SAMPLE_CSV_TEXT), SAMPLE_CSV_NAME);
    const pairs = findDuplicates(questions, { maxHamming: 3 });

    expect(pairs.length).toBeGreaterThanOrEqual(1);
    expect(pairs[0]?.distance).toBe(0);
    expect(pairs[0]?.method).toBe("simhash");
    expect(pairs[0]?.decision).toBe("pending");
  });

  it("buildIndex và search phân biệt dấu tiếng Việt và lọc theo chủ đề", () => {
    const { questions } = importCsv(new TextEncoder().encode(SAMPLE_CSV_TEXT), SAMPLE_CSV_NAME);
    const index = buildIndex(questions);

    const accented = search(index, "sóng");
    const unaccented = search(index, "song");
    expect(accented.length).toBeGreaterThanOrEqual(1);
    expect(unaccented.length).toBe(0);

    const byTopic = search(index, "", { topic: "Quang học" });
    expect(byTopic.length).toBe(2);
  });

  it("importDocx nối hàm thật từ @vietexam/core/import/docx và báo OLE_OBJECT cho MathType", () => {
    const NS =
      'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
      'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"';
    const body =
      `<w:p><w:r><w:t xml:space="preserve">Câu 1. Tính giá trị của biểu thức </w:t></w:r>` +
      `<w:r><w:object><v:shape><v:imagedata r:id="rId1"/></v:shape>` +
      `<o:OLEObject ProgID="Equation.DSMT4" r:id="rId2"/></w:object></w:r></w:p>` +
      `<w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>A</w:t></w:r><w:r><w:t xml:space="preserve">. 1</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>B. 2</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>C. 3</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>D. 4</w:t></w:r></w:p>`;
    const bytes = zipSync({
      "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`),
      "word/_rels/document.xml.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="t" Target="media/image1.wmf"/>' +
          '<Relationship Id="rId2" Type="t" Target="embeddings/oleObject1.bin"/>' +
          "</Relationships>",
      ),
      "word/media/image1.wmf": new Uint8Array([1, 2, 3]),
      "word/embeddings/oleObject1.bin": new Uint8Array([4, 5]),
    });

    expect(MAX_DOCX_BYTES).toBe(20 * 1024 * 1024);
    const result = importDocx(bytes, "mau-ole.docx");
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0]?.has_ole_equation).toBe(true);
    expect(result.warnings.some((w) => w.code === "OLE_OBJECT" && w.severity === "info")).toBe(true);
  });

  it("đo thời gian findDuplicates trên kho giả 2.000 câu", () => {
    const bank = makeSyntheticQuestions(2000);
    const started = performance.now();
    const pairs = findDuplicates(bank, { maxHamming: 3 });
    const elapsedMs = performance.now() - started;

    console.log(
      `[bench] findDuplicates(2000 câu, maxHamming=3): ${elapsedMs.toFixed(1)} ms, pairs=${pairs.length}`,
    );
    expect(elapsedMs).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(pairs)).toBe(true);
  });
});
