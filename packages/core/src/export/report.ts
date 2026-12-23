// CSV export of the analysis report (ADR 0002 §2). One table per file, so each opens cleanly in a
// spreadsheet. Students are identified by student_code only.
import type { AnalysisReport, Metric, NullReason } from "../schema";
import { escapeCsvCell } from "./csv";

declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };

export interface ReportExportOptions {
  table: "items" | "attempts";
}

/** Strings are untrusted and escaped; numbers are ours and stay numbers, including negative ones. */
type Cell = string | number;

const NULL_TEXT: Record<NullReason, string> = {
  INSUFFICIENT_N: "không đủ dữ liệu",
  ZERO_VARIANCE: "không phân biệt được",
  NO_TIMING: "không có thời gian",
};

const metric = (m: Metric): Cell =>
  m.value === null || !Number.isFinite(m.value)
    ? (m.reason_if_null ? NULL_TEXT[m.reason_if_null] : "")
    : Number(m.value.toFixed(4));

function itemRows({ items }: AnalysisReport): Cell[][] {
  const options = [...new Set(items.flatMap((item) => Object.keys(item.option_counts)))].sort();
  return [
    [
      "Câu",
      "Số trả lời",
      "Bỏ trống",
      "Số đúng",
      ...options.map((id) => `Chọn ${id}`),
      "p",
      "p thấp",
      "p cao",
      "r_pb",
      "Tạm ổn định",
      "Cờ",
      "Lý do",
    ],
    ...items.map((item) => [
      item.question_id,
      item.n,
      item.blank_count,
      item.correct_count,
      ...options.map((id) => item.option_counts[id] ?? ""),
      metric(item.p),
      metric(item.p_low),
      metric(item.p_high),
      metric(item.r_pb),
      item.stable ? "có" : "",
      item.flags.map((f) => f.code).join("; "),
      item.flags.map((f) => f.reason).join(" "),
    ]),
  ];
}

function attemptRows({ attempts }: AnalysisReport): Cell[][] {
  const header = [
    "student_code",
    "Mã đề",
    "Điểm (số câu đúng)",
    "Số câu trả lời",
    "H^T",
    "Tỉ lệ trả lời quá nhanh",
    "Cần xem lại",
    "Lý do",
  ];
  const rows: Cell[][] = [
    header,
    ...attempts.map((a) => [
      a.student_code,
      a.variant_code,
      a.score,
      a.answered,
      metric(a.h_t),
      metric(a.rapid_share),
      a.needs_review ? "có" : "",
      a.reasons.map((r) => r.reason).join(" "),
    ]),
  ];
  if (attempts.length > 0 && attempts.every((a) => a.rapid_share.reason_if_null === "NO_TIMING")) {
    const note = "Ghi chú: không có dữ liệu thời gian (bài giấy), không xét trả lời quá nhanh.";
    rows.push([note, ...header.slice(1).map(() => "")]);
  }
  return rows;
}

/** UTF-8 with BOM. "html" from ADR 0002 is not implemented yet. */
export function exportReport(report: AnalysisReport, format: "csv", options: ReportExportOptions): Uint8Array {
  if (format !== "csv") throw new RangeError(`unsupported report format: ${String(format)}`);
  const rows = options.table === "items" ? itemRows(report) : attemptRows(report);
  const line = (row: Cell[]) =>
    row.map((cell) => (typeof cell === "number" ? `"${cell}"` : escapeCsvCell(cell))).join(",");
  return new TextEncoder().encode(`\uFEFF${rows.map((row) => `${line(row)}\r\n`).join("")}`);
}
