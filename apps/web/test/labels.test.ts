import { describe, expect, it } from "vitest";
import { formatLocator, similarityLabel, warningCodeLabel, warningSeverityLabel } from "../src/teacher/labels";

describe("teacher labels", () => {
  it("translates warning severities to plain Vietnamese", () => {
    expect(warningSeverityLabel("error")).toBe("Nghiêm trọng");
    expect(warningSeverityLabel("warning")).toBe("Cảnh báo");
    expect(warningSeverityLabel("info")).toBe("Thông tin");
  });

  it("translates warning codes to plain Vietnamese", () => {
    expect(warningCodeLabel("MISSING_ANSWER")).toBe("Thiếu đáp án");
    expect(warningCodeLabel("BAD_ROW")).toBe("Dòng sai định dạng");
    expect(warningCodeLabel("UNSUPPORTED_TYPE")).toBe("Loại câu chưa hỗ trợ");
    expect(warningCodeLabel("OLE_OBJECT")).toBe("Công thức / đối tượng nhúng");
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
});
