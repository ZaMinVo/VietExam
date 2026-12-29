import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { encodeCsv, escapeCsvCell, toCsv } from "@vietexam/core/export/csv";
import { exportExam } from "@vietexam/core/export/exam";
import { exportReport } from "@vietexam/core/export/report";
import { exportAnswerKey, writeExamDocx } from "@vietexam/core/export/docx";
import { importCsv } from "@vietexam/core/import/csv";
import { importDocx } from "@vietexam/core/import/docx";
import { mixExam } from "@vietexam/core/mix";
import { analyze } from "@vietexam/core/analyze";
import type { AttemptEvent, Question } from "@vietexam/core/schema";
import {
  SAMPLE_CSV,
  SAMPLE_Q1_ID,
  SAMPLE_Q2_ID,
  SAMPLE_Q3_ID,
} from "./helpers.ts";

function sampleMixed() {
  const bank = importCsv(new TextEncoder().encode(SAMPLE_CSV), "mau.csv").questions;
  const mixed = mixExam(bank, {
    variant_count: 2,
    seed: "2026",
    question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
    locked_tail: [],
    shuffle_options: true,
    balance_topics: false,
  });
  return { bank, ...mixed };
}

describe("file-export", () => {
  describe("CSV an toàn", () => {
    it("Ô thường bọc ngoặc kép, nhân đôi ngoặc kép trong ô, CRLF", () => {
      expect(toCsv([["a", 'b"c']])).toBe('"a","b""c"\r\n');
    });

    it("Công thức =1+1 được thêm nháy đơn đầu ô", () => {
      expect(escapeCsvCell("=1+1")).toBe('"\'=1+1"');
      expect(toCsv([["=1+1"]])).toBe('"\'=1+1"\r\n');
    });

    it("Toán học A(1; -2) giữ nguyên nội dung", () => {
      expect(toCsv([["A(1; -2)"]])).toBe('"A(1; -2)"\r\n');
    });

    it("encodeCsv có BOM UTF-8 ở đầu", () => {
      const bytes = encodeCsv([["x"]]);
      expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      expect(new TextDecoder().decode(bytes.slice(3))).toBe('"x"\r\n');
    });
  });

  describe("Xuất đề", () => {
    it("CSV mã 101 có dòng tiêu đề và 3 dòng câu theo đúng thứ tự phương án trên mã", () => {
      const { bank, variants } = sampleMixed();
      const v101 = variants[0]!;
      const bytes = exportExam(v101, bank, "csv");
      const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, "");
      const lines = text.trimEnd().split("\r\n");
      expect(lines).toHaveLength(4);
      expect(lines[0]).toBe('"variant_code","position","question","A","B","C","D"');
      // Mã 101 câu 1 là Q1 option_order CBAD => A="Đà Nẵng", B="Hà Nội", C="Huế", D="Cần Thơ"
      expect(lines[1]).toContain('"101","1","Thủ đô của Việt Nam là thành phố nào?","Đà Nẵng","Hà Nội","Huế","Cần Thơ"');
    });

    it("Số phương án khác nhau (4 và 2): tiêu đề tới D, ô thừa rỗng", () => {
      const csv = [
        "question,A,B,C,D,answer",
        "Q4 phương án?,1,2,3,4,A",
        "Q2 phương án?,Đúng,Sai,,,A",
      ].join("\n");
      const bank = importCsv(new TextEncoder().encode(csv), "mixed-opt.csv").questions;
      const variant = {
        variant_code: "101",
        seed: "test",
        items: bank.map((q, i) => ({
          position: i + 1,
          question_id: q.id,
          option_order: q.options.map((o) => o.id),
        })),
      };
      const text = new TextDecoder().decode(exportExam(variant, bank, "csv")).replace(/^\uFEFF/, "");
      const lines = text.trimEnd().split("\r\n");
      expect(lines[0]).toBe('"variant_code","position","question","A","B","C","D"');
      expect(lines[2]).toMatch(/,"",""$/);
    });

    it("Định dạng lạ pdf ném Error", () => {
      const { bank, variants } = sampleMixed();
      expect(() => exportExam(variants[0]!, bank, "pdf" as "csv")).toThrow(
        'export format "pdf" is not supported',
      );
    });
  });

  describe("Xuất báo cáo", () => {
    function buildReport(studentCount: number, withTiming = true) {
      const bank = importCsv(new TextEncoder().encode(SAMPLE_CSV), "mau.csv").questions;
      const v101 = {
        variant_code: "101",
        seed: "test",
        items: [{ position: 1, question_id: SAMPLE_Q1_ID, option_order: ["A", "B", "C", "D"] }],
      };
      const answerKey = { exam_id: "e1", variants: { "101": ["B"] } };
      const events: AttemptEvent[] = Array.from({ length: studentCount }, (_, i) => ({
        attempt_id: `S${String(i).padStart(2, "0")}`,
        session_id: "sess",
        student_code: `HS${i}`,
        variant_code: "101",
        question_id: SAMPLE_Q1_ID,
        position: 1,
        selected: i < Math.round(studentCount * 0.6) ? "B" : "A",
        time_spent_ms: withTiming ? 10000 : null,
        answered_at: "2026-12-29T00:00:00.000Z",
      }));
      return analyze(events, answerKey, bank, { variants: [v101] });
    }

    it("Bảng câu đủ 20 lượt: p là 0.6, p thấp là 0.3866 (tối đa 4 chữ số, bỏ số 0 cuối)", () => {
      const report = buildReport(20, true);
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
        exportReport(report, "csv", { table: "items" }),
      );
      expect(text.startsWith("\uFEFF")).toBe(true);
      expect(text).toContain("\r\n");
      const [header, row] = text.slice(1).split("\r\n").map((line) => line.split(","));
      const cell = (name: string) => row![header!.indexOf(`"${name}"`)];
      expect(cell("p")).toBe('"0.6"');
      expect(cell("p thấp")).toBe('"0.3866"');
    });

    it("Ô số âm bọc ngoặc kép, không thêm nháy đơn", () => {
      const report = buildReport(20, true);
      report.items[0]!.r_pb = { value: -0.25 };
      const text = new TextDecoder().decode(exportReport(report, "csv", { table: "items" }));
      expect(text).toContain('"-0.25"');
      expect(text).not.toContain("'-0.25");
    });

    it("Lớp nhỏ dưới 20 lượt ghi 'không đủ dữ liệu'", () => {
      const report = buildReport(10, true);
      const text = new TextDecoder().decode(exportReport(report, "csv", { table: "items" }));
      expect(text).toContain("không đủ dữ liệu");
    });

    it("Bảng lượt bài giấy (mọi lượt NO_TIMING) có dòng ghi chú", () => {
      const report = buildReport(20, false);
      const text = new TextDecoder().decode(exportReport(report, "csv", { table: "attempts" }));
      expect(text).toContain(
        "Ghi chú: không có dữ liệu thời gian (bài giấy), không xét trả lời quá nhanh.",
      );
    });

    it("Định dạng html ném RangeError", () => {
      const report = buildReport(20, true);
      expect(() => exportReport(report, "html" as "csv", { table: "items" })).toThrow(RangeError);
    });
  });

  describe("Đề DOCX", () => {
    it("Xuất rồi đọc lại bằng exportExam: questions rỗng, 3 cảnh báo MISSING_ANSWER", () => {
      const { bank, variants } = sampleMixed();
      const withExplanation = bank.map((q) => ({
        ...q,
        explanation: [{ kind: "text" as const, text: "LỜI-GIẢI-BÍ-MẬT" }],
      }));
      const bytes = exportExam(variants[0]!, withExplanation, "docx");
      const docText = strFromU8(unzipSync(bytes)["word/document.xml"]!);
      expect(docText).toContain("Mã đề: 101");
      expect(docText).toContain("Câu 1. ");
      expect(docText).not.toContain("LỜI-GIẢI-BÍ-MẬT");

      const back = importDocx(bytes, "101.docx");
      expect(back.questions).toEqual([]);
      expect(back.media).toEqual({});
      expect(back.warnings).toHaveLength(3);
      back.warnings.forEach((w, i) => {
        expect(w).toMatchObject({
          code: "MISSING_ANSWER",
          severity: "warning",
          message: `Câu ${i + 1}: không xác định được đáp án đúng.`,
        });
      });
    });

    it("writeExamDocx: đủ tệp trong gói zip, có 'Mã đề: 101', 'Câu 1.', '----- HẾT -----'", () => {
      const { bank, variants } = sampleMixed();
      const v101 = variants[0]!;
      const byId = new Map(bank.map((q) => [q.id, q]));
      const items = v101.items.map((it) => {
        const q = byId.get(it.question_id)!;
        const optMap = new Map(q.options.map((o) => [o.id, o.content]));
        return {
          position: it.position,
          question: q,
          options: it.option_order.map((oid) => optMap.get(oid)!),
        };
      });
      const bytes = writeExamDocx("101", items, {});
      const unzipped = unzipSync(bytes);
      expect(Object.keys(unzipped)).toEqual(
        expect.arrayContaining([
          "[Content_Types].xml",
          "_rels/.rels",
          "word/document.xml",
          "word/_rels/document.xml.rels",
        ]),
      );
      const docText = strFromU8(unzipped["word/document.xml"]!);
      expect(docText).toContain("Mã đề: 101");
      expect(docText).toContain("Câu 1.");
      expect(docText).toContain("----- HẾT -----");
    });

    it("Các câu khác chủ đề thì không có dòng 'Môn:'", () => {
      const { bank, variants } = sampleMixed();
      const v101 = variants[0]!;
      const byId = new Map(bank.map((q) => [q.id, q]));
      const items = v101.items.map((it) => {
        const q = byId.get(it.question_id)!;
        const optMap = new Map(q.options.map((o) => [o.id, o.content]));
        return {
          position: it.position,
          question: q,
          options: it.option_order.map((oid) => optMap.get(oid)!),
        };
      });
      const docText = strFromU8(unzipSync(writeExamDocx("101", items, {}))["word/document.xml"]!);
      expect(docText).not.toContain("Môn:");
    });

    it("Nội dung cấm (OOXML không hợp lệ hoặc media thiếu) ném Error tiếng Việt", () => {
      const badQ: Question = {
        ...sampleMixed().bank[0]!,
        stem: [
          {
            kind: "ooxml",
            text: "x",
            ooxml: '<!DOCTYPE x><w:p/>',
            media: ["word/media/missing.png"],
          },
        ],
      };
      expect(() =>
        writeExamDocx(
          "101",
          [{ position: 1, question: badQ, options: badQ.options.map((o) => o.content) }],
          {},
        ),
      ).toThrow();
    });
  });

  describe("Đáp án DOCX", () => {
    it("Hai mã 101 và 102: có hai tiêu đề, không chứa nội dung câu hỏi", () => {
      const { answerKey } = sampleMixed();
      const bytes = exportAnswerKey(answerKey);
      const docText = strFromU8(unzipSync(bytes)["word/document.xml"]!);
      expect(docText).toContain("Mã đề: 101");
      expect(docText).toContain("Mã đề: 102");
      expect(docText).not.toContain("Thủ đô của Việt Nam");
    });

    it("Đề một câu có bảng một hàng dữ liệu", () => {
      const bytes = exportAnswerKey({ exam_id: "one", variants: { "101": ["C"] } });
      const docText = strFromU8(unzipSync(bytes)["word/document.xml"]!);
      expect(docText).toContain("Mã đề: 101");
      const rows = docText.match(/<w:tr\b/g) ?? [];
      expect(rows.length).toBe(2); // 1 header + 1 data row
    });
  });
});
