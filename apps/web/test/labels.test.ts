import { describe, expect, it } from "vitest";
import {
  formatLocator,
  formatSignedZero,
  questionNumberLabel,
  similarityLabel,
  warningCodeLabel,
  warningSeverityLabel,
} from "../src/teacher/labels";

describe("teacher labels", () => {
  it("translates warning severities to plain Vietnamese", () => {
    expect(warningSeverityLabel("error")).toBe("Nghiêm trọng");
    expect(warningSeverityLabel("warning")).toBe("Cần xem lại");
    expect(warningSeverityLabel("info")).toBe("Thông tin");
  });

  it("translates warning codes to plain Vietnamese", () => {
    expect(warningCodeLabel("MISSING_ANSWER")).toBe("Chưa có đáp án đúng");
    expect(warningCodeLabel("BAD_ROW")).toBe("Dòng sai định dạng");
    expect(warningCodeLabel("UNSUPPORTED_TYPE")).toBe("Loại câu chưa hỗ trợ");
    expect(warningCodeLabel("OLE_OBJECT")).toBe("Công thức hoặc đối tượng nhúng");
  });

  it("formats locators in Vietnamese", () => {
    expect(formatLocator("row 3")).toBe("Dòng 3");
    expect(formatLocator("para 27")).toBe("Đoạn 27");
    expect(formatLocator("file")).toBe("Toàn tệp");
    expect(formatLocator("header")).toBe("header");
  });

  it("formats duplicate similarity labels", () => {
    expect(similarityLabel(0)).toBe("Giống hệt (0)");
    expect(similarityLabel(1)).toBe("Rất giống (1)");
    expect(similarityLabel(3)).toBe("Khá giống (3)");
    expect(similarityLabel(7)).toBe("Gần giống (7)");
  });

  it("formats 1-based question numbers", () => {
    expect(questionNumberLabel(0)).toBe("Câu 1");
    expect(questionNumberLabel(14)).toBe("Câu 15");
  });

  it("normalizes negative zero when formatting numbers", () => {
    expect(formatSignedZero(-0)).toBe("0.00");
    expect(formatSignedZero(-0.001)).toBe("0.00");
    expect(formatSignedZero(-0.04)).toBe("-0.04");
    expect(formatSignedZero(0.756, 2)).toBe("0.76");
  });
});
