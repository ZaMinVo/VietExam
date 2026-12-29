import { describe, expect, it } from "vitest";
import { importCsv } from "@vietexam/core/import/csv";
import { importPaperAnswers } from "@vietexam/core/import/paper";
import { mixExam } from "@vietexam/core/mix";
import {
  SAMPLE_CSV,
  SAMPLE_EXAM_ID,
  SAMPLE_Q1_ID,
  SAMPLE_Q2_ID,
  SAMPLE_Q3_ID,
} from "./helpers.ts";

const enc = new TextEncoder();

describe("spreadsheet-import", () => {
  describe("Từ chối tệp CSV không đọc được", () => {
    it("Tệp hợp lệ mau.csv trả 3 câu, warnings rỗng", () => {
      const res = importCsv(enc.encode(SAMPLE_CSV), "mau.csv");
      expect(res.questions).toHaveLength(3);
      expect(res.warnings).toEqual([]);
    });

    it("Đúng 10 MB hợp lệ không bị từ chối vì cỡ", () => {
      const header = "question,A,B,answer\n";
      const row = "Câu hỏi hợp lệ?,1,2,A\n";
      const target = 10 * 1024 * 1024;
      const body = header + row;
      const padded = new Uint8Array(target);
      padded.set(enc.encode(body));
      padded.fill(0x20, enc.encode(body).length); // padding whitespace
      const res = importCsv(padded, "exact-10mb.csv");
      expect(res.warnings.some((w) => w.code === "FILE_TOO_LARGE")).toBe(false);
    });

    it("Quá 10 MB trả FILE_TOO_LARGE, không câu nào", () => {
      const bytes = new Uint8Array(10 * 1024 * 1024 + 1);
      bytes.fill(0x61);
      const res = importCsv(bytes, "big.csv");
      expect(res.questions).toEqual([]);
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0]).toMatchObject({
        code: "FILE_TOO_LARGE",
        severity: "error",
        locator: "big.csv",
      });
    });

    it("Không phải UTF-8 hoặc có byte NUL trả UNKNOWN_FORMAT", () => {
      const badUtf8 = new Uint8Array([0xff, 0xfe, 0x00]);
      const r1 = importCsv(badUtf8, "bad.csv");
      expect(r1.questions).toEqual([]);
      expect(r1.warnings).toHaveLength(1);
      expect(r1.warnings[0]).toMatchObject({ code: "UNKNOWN_FORMAT", severity: "error", locator: "bad.csv" });

      const withNul = enc.encode("question,A,B,answer\nQ\0,1,2,A\n");
      const r2 = importCsv(withNul, "nul.csv");
      expect(r2.questions).toEqual([]);
      expect(r2.warnings).toHaveLength(1);
      expect(r2.warnings[0]).toMatchObject({ code: "UNKNOWN_FORMAT", severity: "error", locator: "nul.csv" });
    });

    it("Thiếu cột answer trả một lỗi UNKNOWN_FORMAT, không câu nào", () => {
      const res = importCsv(enc.encode("question,A,B\nQ1,1,2\n"), "no-ans.csv");
      expect(res.questions).toEqual([]);
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0]).toMatchObject({
        code: "UNKNOWN_FORMAT",
        severity: "error",
        locator: "no-ans.csv",
      });
    });
  });

  describe("Nhận cột", () => {
    it("Tiêu đề tiếng Việt phân tách bằng chấm phẩy", () => {
      const csv = "Câu hỏi;A;B;Đáp án\n1+1=?;1;2;B\n";
      const res = importCsv(enc.encode(csv), "vi.csv");
      expect(res.questions).toHaveLength(1);
      expect(res.warnings).toEqual([]);
    });

    it("Cột lạ vẫn nhập và có cảnh báo info UNKNOWN_FORMAT ở row 1", () => {
      const csv = "question,A,B,answer,ghi chú\n1+1=?,1,2,B,note\n";
      const res = importCsv(enc.encode(csv), "extra.csv");
      expect(res.questions).toHaveLength(1);
      expect(
        res.warnings.some(
          (w) => w.code === "UNKNOWN_FORMAT" && w.severity === "info" && w.locator === "row 1",
        ),
      ).toBe(true);
    });

    it("Cột trùng nghĩa ('question' và 'Câu hỏi') bị từ chối", () => {
      const csv = "question,Câu hỏi,A,B,answer\nQ1,Q1,1,2,A\n";
      const res = importCsv(enc.encode(csv), "dup-col.csv");
      expect(res.questions).toEqual([]);
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0]).toMatchObject({ code: "UNKNOWN_FORMAT", severity: "error" });
    });
  });

  describe("Bỏ dòng sai, giữ dòng đúng", () => {
    it("Dòng đúng và sai lẫn nhau: dòng 3 thiếu đáp án bị bỏ với MISSING_ANSWER ở row 3", () => {
      const csv = [
        "question,A,B,answer",
        "Q1,1,2,A",
        "Q2,1,2,",
        "Q3,1,2,B",
      ].join("\n");
      const res = importCsv(enc.encode(csv), "mix.csv");
      expect(res.questions).toHaveLength(2);
      expect(res.warnings).toEqual([
        expect.objectContaining({
          code: "MISSING_ANSWER",
          severity: "warning",
          locator: "row 3",
        }),
      ]);
    });

    it("Đủ sáu phương án A–F, đáp án chữ thường 'f' -> correct=['F']", () => {
      const csv = "question,A,B,C,D,E,F,answer\nQ?,1,2,3,4,5,6,f\n";
      const res = importCsv(enc.encode(csv), "six.csv");
      expect(res.questions).toHaveLength(1);
      expect(res.questions[0]?.options).toHaveLength(6);
      expect(res.questions[0]?.correct).toEqual(["F"]);
    });

    it("Hổng phương án (có A, B, D mà thiếu C) -> BAD_ROW", () => {
      const csv = "question,A,B,C,D,answer\nQ?,1,2,,4,A\n";
      const res = importCsv(enc.encode(csv), "gap.csv");
      expect(res.questions).toEqual([]);
      expect(res.warnings[0]).toMatchObject({ code: "BAD_ROW", severity: "warning", locator: "row 2" });
    });

    it("Ánh xạ level và cảnh báo info khi level lạ", () => {
      const csv = [
        "question,A,B,answer,level",
        "Q1,1,2,A,nb",
        "Q2,1,2,A,thông hiểu",
        "Q3,1,2,A,vận dụng cao",
        "Q4,1,2,A,khong_ro",
      ].join("\n");
      const res = importCsv(enc.encode(csv), "levels.csv");
      expect(res.questions.map((q) => q.level)).toEqual([
        "nhan_biet",
        "thong_hieu",
        "van_dung",
        undefined,
      ]);
      expect(res.warnings.some((w) => w.severity === "info" && w.locator === "row 5")).toBe(true);
    });

    it("Nhiều đáp án và type không hỗ trợ -> UNSUPPORTED_TYPE; keep_order sai -> BAD_ROW", () => {
      const csv = [
        "question,A,B,answer,type,keep_order",
        "Q1,1,2,A,true_false,",
        'Q2,1,2,"A,B",single,',
        "Q3,1,2,A,single,maybe",
        "Q4,1,2,A,single,có",
      ].join("\n");
      const res = importCsv(enc.encode(csv), "types.csv");
      expect(res.questions).toHaveLength(1);
      expect(res.questions[0]?.keep_option_order).toBe(true);
      expect(res.warnings.find((w) => w.locator === "row 2")?.code).toBe("UNSUPPORTED_TYPE");
      expect(res.warnings.find((w) => w.locator === "row 3")?.code).toBe("UNSUPPORTED_TYPE");
      expect(res.warnings.find((w) => w.locator === "row 4")?.code).toBe("BAD_ROW");
    });
  });

  describe("Dạng câu hỏi và id ổn định", () => {
    it("Vector: mau.csv cho ba id cố định và low_confidence_hash false, true, true", () => {
      const res = importCsv(enc.encode(SAMPLE_CSV), "mau.csv");
      expect(res.questions.map((q) => q.id)).toEqual([
        SAMPLE_Q1_ID,
        SAMPLE_Q2_ID,
        SAMPLE_Q3_ID,
      ]);
      expect(res.questions.map((q) => q.low_confidence_hash)).toEqual([false, true, true]);
    });

    it("Hai câu giống hệt nội dung khác topic cho hậu tố -1 và -2 cùng hash", () => {
      const csv = [
        "question,A,B,answer,topic",
        "Câu trùng?,1,2,A,Toán",
        "Câu trùng?,1,2,A,Lý",
      ].join("\n");
      const res = importCsv(enc.encode(csv), "dup.csv");
      expect(res.questions).toHaveLength(2);
      const id1 = res.questions[0]!.id;
      const id2 = res.questions[1]!.id;
      expect(id1.endsWith("-1")).toBe(true);
      expect(id2.endsWith("-2")).toBe(true);
      expect(id1.slice(0, -2)).toBe(id2.slice(0, -2));
    });

    it("Không có lời giải, chương, mức thì đối tượng không có ba khoá đó", () => {
      const res = importCsv(enc.encode(SAMPLE_CSV), "mau.csv");
      const q = res.questions[0]!;
      expect("explanation" in q).toBe(false);
      expect("chapter" in q).toBe(false);
      expect("level" in q).toBe(false);
    });
  });

  describe("Nhập bài giấy", () => {
    function sampleMixed() {
      const bank = importCsv(enc.encode(SAMPLE_CSV), "mau.csv").questions;
      return mixExam(bank, {
        variant_count: 2,
        seed: "2026",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      });
    }

    it("Vector: HS01,101,A,B,C -> attempt_id và session_id đúng spec", () => {
      const { variants, answerKey } = sampleMixed();
      expect(answerKey.exam_id).toBe(SAMPLE_EXAM_ID);
      const csv = "student_code,variant_code,1,2,3\nHS01,101,A,B,C\n";
      const res = importPaperAnswers(enc.encode(csv), answerKey, variants);
      expect(res.events).toHaveLength(3);
      expect(res.events[0]?.attempt_id).toBe("3099d1b7-97f5-42a6-8d1b-12547cdfb57c");
      expect(res.events[0]?.session_id).toBe(`paper-${SAMPLE_EXAM_ID}`);
      expect(res.events[0]?.answered_at).toBe("1970-01-01T00:00:00.000Z");
      expect(res.events[0]?.time_spent_ms).toBeNull();
      // Kiểm thứ tự khoá sự kiện
      expect(Object.keys(res.events[0]!)).toEqual([
        "attempt_id",
        "session_id",
        "student_code",
        "variant_code",
        "question_id",
        "position",
        "selected",
        "time_spent_ms",
        "answered_at",
      ]);
      expect(
        res.warnings.some(
          (w) =>
            w.code === "UNKNOWN_FORMAT" &&
            w.severity === "info" &&
            w.message === "Bài giấy: không có dữ liệu thời gian.",
        ),
      ).toBe(true);
    });

    it("Mã trùng: giữ dòng đầu, dòng sau có BAD_ROW", () => {
      const { variants, answerKey } = sampleMixed();
      const csv = [
        "student_code,variant_code,1,2,3",
        "HS01,101,A,A,A",
        "HS01,101,B,B,B",
      ].join("\n");
      const res = importPaperAnswers(enc.encode(csv), answerKey, variants);
      expect(res.events).toHaveLength(3);
      // Mã 101 câu 1 là Q1 với option_order CBAD => chọn A là phương án gốc C.
      expect(res.events[0]?.selected).toBe("C");
      expect(res.warnings.some((w) => w.code === "BAD_ROW" && w.locator === "row 3")).toBe(true);
    });

    it("Dòng không dùng được: mã đề lạ, mã học sinh trống hoặc > 64 ký tự", () => {
      const { variants, answerKey } = sampleMixed();
      const csv = [
        "student_code,variant_code,1,2,3",
        "HS01,999,A,B,C",
        ",101,A,B,C",
        `${"H".repeat(65)},101,A,B,C`,
      ].join("\n");
      const res = importPaperAnswers(enc.encode(csv), answerKey, variants);
      expect(res.events).toEqual([]);
      expect(res.warnings.filter((w) => w.code === "BAD_ROW")).toHaveLength(3);
    });
  });
});
