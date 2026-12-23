import type { AnalysisReport, Metric, NullReason } from "@vietexam/core/schema";

const NULL_TEXT: Record<NullReason, string> = {
  INSUFFICIENT_N: "không đủ dữ liệu",
  ZERO_VARIANCE: "không phân biệt được",
  NO_TIMING: "không có dữ liệu thời gian",
};

const FLAG_LABELS: Record<string, string> = {
  LOW_P: "Quá khó",
  NEGATIVE_RPB: "r_pb âm",
  DISTRACTOR_OVER_KEY: "Nhiễu > đáp án",
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatMetric(metric: Metric, digits = 2): string {
  if (metric.value === null) {
    return metric.reason_if_null ? NULL_TEXT[metric.reason_if_null] : "không có dữ liệu";
  }
  if (!Number.isFinite(metric.value)) {
    return "không có dữ liệu";
  }
  return metric.value.toFixed(digits);
}

export function formatWilson(low: Metric, high: Metric, digits = 2): string {
  if (low.value === null || high.value === null || !Number.isFinite(low.value) || !Number.isFinite(high.value)) {
    const reason = low.reason_if_null ?? high.reason_if_null;
    return reason ? NULL_TEXT[reason] : "không có dữ liệu";
  }
  return `[${low.value.toFixed(digits)}; ${high.value.toFixed(digits)}]`;
}

export function formatFlagCode(code: string): string {
  return FLAG_LABELS[code] ?? code;
}

export function isPaperReport(report: AnalysisReport): boolean {
  return (
    report.attempts.length > 0 &&
    report.attempts.every((a) => a.rapid_share.reason_if_null === "NO_TIMING")
  );
}

export interface ReportHtmlMeta {
  title: string;
  sourceLabel: string;
  generatedAt: string;
}

export function buildReportHtml(report: AnalysisReport, meta: ReportHtmlMeta): Uint8Array {
  const paper = isPaperReport(report);
  const flaggedItems = report.items.filter((i) => i.flags.length > 0).length;
  const reviewAttempts = report.attempts.filter((a) => a.needs_review).length;

  const itemRows = report.items
    .map((item) => {
      const dist = Object.entries(item.option_counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([opt, count]) => `${escapeHtml(opt)}: ${count}`)
        .join(", ");
      const flags =
        item.flags.length === 0
          ? "—"
          : item.flags
              .map((f) => `${escapeHtml(formatFlagCode(f.code))}: ${escapeHtml(f.reason)}`)
              .join("<br>");
      return `<tr>
        <td class="mono">${escapeHtml(item.question_id)}</td>
        <td>${item.n} / ${item.blank_count} / ${item.correct_count}</td>
        <td>${escapeHtml(formatMetric(item.p))}</td>
        <td>${escapeHtml(formatWilson(item.p_low, item.p_high))}</td>
        <td>${escapeHtml(formatMetric(item.r_pb))}</td>
        <td>${escapeHtml(dist || "—")}</td>
        <td>${item.stable ? "Tạm ổn định" : "Chưa ổn định"}</td>
        <td>${flags}</td>
      </tr>`;
    })
    .join("\n");

  const attemptRows = report.attempts
    .map((a) => {
      const reasons =
        a.reasons.length === 0
          ? "—"
          : a.reasons.map((r) => escapeHtml(r.reason)).join("<br>");
      return `<tr>
        <td class="mono">${escapeHtml(a.student_code)}</td>
        <td class="mono">${escapeHtml(a.variant_code)}</td>
        <td>${a.score}</td>
        <td>${a.answered}</td>
        <td>${escapeHtml(formatMetric(a.h_t))}</td>
        <td>${escapeHtml(formatMetric(a.rapid_share))}</td>
        <td>${a.needs_review ? "Cần xem lại" : "Bình thường"}</td>
        <td>${reasons}</td>
      </tr>`;
    })
    .join("\n");

  const warningSection =
    report.warnings.length > 0
      ? `<section class="card">
          <h2>Cảnh báo dữ liệu</h2>
          <ul>
            ${report.warnings
              .map(
                (w) =>
                  `<li><strong>${escapeHtml(w.code)}</strong>${w.question_id ? ` (${escapeHtml(w.question_id)})` : ""}: ${escapeHtml(w.message)}</li>`,
              )
              .join("\n")}
          </ul>
        </section>`
      : "";

  const paperNote = paper
    ? `<p class="note">Bài giấy: không có dữ liệu thời gian — không xét trả lời quá nhanh.</p>`
    : "";

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(meta.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1b2430; background: #fff; margin: 24px auto; max-width: 1080px; padding: 0 16px; line-height: 1.5; }
    h1 { font-size: 22px; margin: 0 0 6px; }
    h2 { font-size: 16px; margin: 20px 0 10px; }
    .meta { color: #526071; font-size: 13px; margin: 0 0 16px; }
    .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .stat { border: 1px solid #dfdcd3; border-radius: 8px; padding: 10px 12px; }
    .stat-label { font-size: 12px; color: #526071; margin: 0; }
    .stat-value { font-size: 20px; font-weight: 700; margin: 2px 0 0; }
    .note { background: #eff8ff; border: 1px solid #b2ddff; color: #175cd3; padding: 10px 12px; border-radius: 6px; font-size: 13.5px; }
    .card { border: 1px solid #dfdcd3; border-radius: 8px; padding: 12px 16px; margin: 16px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 18px; }
    th, td { border: 1px solid #dfdcd3; padding: 7px 8px; text-align: left; vertical-align: top; }
    th { background: #faf9f5; font-weight: 600; }
    tr { break-inside: avoid; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    @media print {
      body { margin: 0; max-width: none; padding: 0; }
      .stat, .card { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(meta.title)}</h1>
    <p class="meta">Nguồn: ${escapeHtml(meta.sourceLabel)} · Xuất lúc: ${escapeHtml(meta.generatedAt)}</p>
  </header>

  <section class="summary">
    <div class="stat"><p class="stat-label">Số học sinh</p><p class="stat-value">${report.attempts.length}</p></div>
    <div class="stat"><p class="stat-label">Số câu hỏi</p><p class="stat-value">${report.items.length}</p></div>
    <div class="stat"><p class="stat-label">Câu có cờ cần xem lại</p><p class="stat-value">${flaggedItems}</p></div>
    <div class="stat"><p class="stat-label">Bài cần xem lại</p><p class="stat-value">${reviewAttempts}</p></div>
  </section>

  ${paperNote}
  ${warningSection}

  <h2>Phân tích theo câu hỏi</h2>
  <table>
    <thead>
      <tr>
        <th>Câu</th>
        <th>Trả lời / Trống / Đúng</th>
        <th>Độ khó p</th>
        <th>Wilson 95%</th>
        <th>r_pb (item-rest)</th>
        <th>Phương án chọn</th>
        <th>Ổn định</th>
        <th>Cờ &amp; lý do</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows || '<tr><td colspan="8">Không có dữ liệu câu hỏi.</td></tr>'}
    </tbody>
  </table>

  <h2>Kết quả theo học sinh</h2>
  <table>
    <thead>
      <tr>
        <th>student_code</th>
        <th>Mã đề</th>
        <th>Điểm</th>
        <th>Số câu trả lời</th>
        <th>H^T</th>
        <th>Tỉ lệ trả lời quá nhanh</th>
        <th>Đánh giá</th>
        <th>Lý do</th>
      </tr>
    </thead>
    <tbody>
      ${attemptRows || '<tr><td colspan="8">Không có dữ liệu học sinh.</td></tr>'}
    </tbody>
  </table>

  <p class="meta">Lưu ý: Mọi cờ chỉ là gợi ý kỹ thuật để giáo viên xem lại câu hỏi hoặc bài làm, không phải kết luận vi phạm.</p>
</body>
</html>`;

  return new TextEncoder().encode(html);
}
