import { describe, expect, it } from "vitest";
import { getBackupExportNotice } from "../src/teacher/bank/BackupModal";
import { getMixExportNotice } from "../src/teacher/components/MixView";
import { getReportExportNotice } from "../src/teacher/report/ReportView";

const DESKTOP_MSG = "Đã tạo tệp. Chọn nơi lưu trong hộp thoại.";

describe("getBackupExportNotice", () => {
  it("trên app:// báo mở hộp thoại lưu, không báo đã tải", () => {
    expect(getBackupExportNotice(false, "app:")).toBe(DESKTOP_MSG);
    expect(getBackupExportNotice(true, "app:")).toBe(DESKTOP_MSG);
  });

  it("trên web giữ nguyên câu báo cũ", () => {
    expect(getBackupExportNotice(false, "https:")).toBe(
      "Đã tải tệp sao lưu kho, câu hỏi, ảnh và đề thi (không kèm kết quả học sinh hay khóa phiên thi).",
    );
    expect(getBackupExportNotice(true, "http:")).toBe(
      "Đã tải tệp sao lưu (có kèm kết quả học sinh; không chứa khóa phiên thi).",
    );
  });
});

describe("getReportExportNotice", () => {
  it("trên app:// báo mở hộp thoại lưu cho cả CSV và HTML", () => {
    expect(getReportExportNotice("csv-items", "app:")).toBe(DESKTOP_MSG);
    expect(getReportExportNotice("csv-attempts", "app:")).toBe(DESKTOP_MSG);
    expect(getReportExportNotice("html", "app:")).toBe(DESKTOP_MSG);
  });

  it("trên web giữ nguyên câu báo cũ", () => {
    expect(getReportExportNotice("csv-items", "https:")).toBe("Đã tải tệp CSV (theo câu).");
    expect(getReportExportNotice("csv-attempts", "http:")).toBe("Đã tải tệp CSV (theo học sinh).");
    expect(getReportExportNotice("html", "https:")).toBe("Đã tải tệp HTML tự chứa.");
  });
});

describe("getMixExportNotice", () => {
  it("trên app:// báo mở hộp thoại lưu, không báo đã tải", () => {
    expect(getMixExportNotice({ kind: "csv", variantCode: "101" }, "app:")).toBe(DESKTOP_MSG);
    expect(getMixExportNotice({ kind: "docx", variantCode: "101" }, "app:")).toBe(DESKTOP_MSG);
    expect(getMixExportNotice({ kind: "answer-key", examId: "EXAM-1" }, "app:")).toBe(DESKTOP_MSG);
  });

  it("trên app:// xuất .docx thiếu hình gốc giữ cảnh báo thiếu hình và lời nhắc nhập lại .docx gốc", () => {
    const msg = getMixExportNotice({ kind: "docx", variantCode: "101", missingMedia: true }, "app:");
    expect(msg).toContain(DESKTOP_MSG);
    expect(msg).toContain("thiếu tệp hình/công thức gốc");
    expect(msg).toContain("Vui lòng nhập lại tệp .docx gốc để giữ hình.");
    expect(msg.toLowerCase()).not.toContain("đã tải");
  });

  it("trên web giữ nguyên câu báo cũ", () => {
    expect(getMixExportNotice({ kind: "csv", variantCode: "101" }, "https:")).toBe(
      "Đã tải xuống tệp CSV mã đề 101 (đã chặn formula injection).",
    );
    expect(getMixExportNotice({ kind: "docx", variantCode: "101", missingMedia: true }, "http:")).toBe(
      "Đã tải xuống .docx mã đề 101, nhưng kho thiếu tệp hình/công thức gốc. Vui lòng nhập lại tệp .docx gốc để giữ hình.",
    );
    expect(getMixExportNotice({ kind: "docx", variantCode: "101", missingMedia: false }, "https:")).toBe(
      "Đã tải xuống tệp .docx mã đề 101 (không kèm đáp án).",
    );
    expect(getMixExportNotice({ kind: "answer-key", examId: "EXAM-1" }, "http:")).toBe(
      "Đã tải xuống bảng đáp án (EXAM-1).",
    );
  });
});
