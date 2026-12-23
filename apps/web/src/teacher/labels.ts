import type { ParseWarning } from "@vietexam/core/schema";

const WARNING_CODE_LABELS: Record<ParseWarning["code"], string> = {
  BAD_ROW: "Dòng sai định dạng",
  MISSING_ANSWER: "Chưa có đáp án đúng",
  UNSUPPORTED_TYPE: "Loại câu chưa hỗ trợ",
  UNREADABLE_MEDIA: "Không đọc được ảnh hoặc tệp đính kèm",
  FILE_TOO_LARGE: "Tệp vượt quá dung lượng cho phép",
  ZIP_BOMB: "Tệp nén bất thường",
  UNKNOWN_FORMAT: "Định dạng tệp không hợp lệ",
  OPTION_COUNT: "Số phương án khác 4",
  NUMBERING_GAP: "Đánh số câu bị lặp hoặc nhảy",
  AUTO_NUMBERING: "Đánh số tự động trong Word",
  UNSUPPORTED_SECTION: "Phần chưa hỗ trợ",
  UNSUPPORTED_ANSWER_MARK: "Cách đánh dấu đáp án chưa hỗ trợ",
  ANSWER_TABLE_MISMATCH: "Bảng đáp án không khớp",
  FLOATING_MEDIA: "Ảnh hoặc khung văn bản nổi",
  OLE_OBJECT: "Công thức hoặc đối tượng nhúng",
  DUPLICATE_EXAM_COPY: "Tệp lặp lại đề trong phần đáp án",
  MULTIPLE_VARIANTS: "Nhiều mã đề trong một tệp",
};

export function warningSeverityLabel(severity: ParseWarning["severity"]): string {
  switch (severity) {
    case "error":
      return "Nghiêm trọng";
    case "warning":
      return "Cần xem lại";
    case "info":
      return "Thông tin";
  }
}

export function warningCodeLabel(code: ParseWarning["code"]): string {
  return WARNING_CODE_LABELS[code] ?? code;
}

export function formatLocator(locator: string): string {
  const trimmed = locator.trim();
  if (trimmed === "file") return "Toàn tệp";
  const rowMatch = /^row\s+(\d+)$/i.exec(trimmed);
  if (rowMatch) return `Dòng ${rowMatch[1]}`;
  const paraMatch = /^para\s+(\d+)$/i.exec(trimmed);
  if (paraMatch) return `Đoạn ${paraMatch[1]}`;
  return trimmed;
}

export function similarityLabel(distance: number): string {
  if (distance === 0) return "Giống hệt (0)";
  if (distance <= 2) return `Rất giống (${distance})`;
  if (distance <= 5) return `Khá giống (${distance})`;
  return `Gần giống (${distance})`;
}

export function questionNumberLabel(index: number): string {
  return `Câu ${index + 1}`;
}

/**
 * Định dạng số thập phân và loại bỏ dấu âm của giá trị làm tròn về 0 (tránh hiển thị "-0.00").
 */
export function formatSignedZero(value: number, digits = 2): string {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  const normalized = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  return normalized.toFixed(digits);
}
