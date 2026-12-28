import { describe, expect, it } from "vitest";
import { getBackupExportNotice } from "../src/teacher/bank/BackupModal";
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
