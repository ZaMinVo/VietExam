import type { AnalysisReport, ExamVariant, Metric, NullReason } from "@vietexam/core/schema";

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

export interface QuestionPositionEntry {
  variantCode: string;
  position: number;
}

export interface QuestionPositionMap {
  /** Danh sách mã đề duy nhất có mặt trong nguồn báo cáo (đã sắp xếp). */
  variantCodes: string[];
  /** Ánh xạ question_id -> vị trí trong từng mã đề đang có mặt. */
  byQuestion: Record<string, QuestionPositionEntry[]>;
}

export interface QuestionLabelInfo {
  number?: number;
  positions?: QuestionPositionEntry[];
  variantCount?: number;
  stem?: string;
}

export interface QuestionDisplayLabel {
  /** Dòng chính: "Câu n: <stem>", "<stem>", hoặc mã gốc nếu câu bị xóa khỏi kho. */
  text: string;
  /** Dòng phụ khi có nhiều mã đề: "101: câu 13 · 102: câu 5". */
  subline?: string;
  /** True khi phải lùi về question_id gốc (thiếu stem hoặc stub stem === question_id). */
  isFallbackId: boolean;
}

export function buildQuestionPositions(
  variants: readonly ExamVariant[],
  activeVariantCodes: readonly string[],
): QuestionPositionMap {
  const variantCodes = Array.from(new Set(activeVariantCodes.filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  const byQuestion: Record<string, QuestionPositionEntry[]> = {};
  for (const code of variantCodes) {
    const variant = variants.find((v) => v.variant_code === code);
    if (!variant) continue;
    for (const item of variant.items) {
      const list = byQuestion[item.question_id] ?? [];
      list.push({ variantCode: code, position: item.position });
      byQuestion[item.question_id] = list;
    }
  }
  return { variantCodes, byQuestion };
}

function sameQuestionSet(variant: ExamVariant, qIds: ReadonlySet<string>): boolean {
  if (variant.items.length !== qIds.size) return false;
  return variant.items.every((item) => qIds.has(item.question_id));
}

function variantOrderSignature(variant: ExamVariant): string {
  return [...variant.items]
    .sort((a, b) => a.position - b.position)
    .map((item) => `${item.position}:${item.question_id}`)
    .join("|");
}

/**
 * Tìm đúng ExamVariant tương ứng với phiên trực tiếp đã lưu (không đoán nếu mơ hồ).
 * Ưu tiên: exam_id -> mixResult đang mở (khớp tập câu hỏi) -> exams đã lưu (duy nhất 1 thứ tự).
 */
export function findMatchingLiveVariants(
  session: { variant_code: string; exam_id?: string },
  sessionQuestionIds: readonly string[],
  mixResult: { variants: readonly ExamVariant[] } | null,
  exams: readonly { id: string; variants: readonly ExamVariant[] }[],
): ExamVariant[] {
  if (session.exam_id) {
    const byId = exams
      .find((e) => e.id === session.exam_id)
      ?.variants.find((v) => v.variant_code === session.variant_code);
    if (byId) return [byId];
  }

  const qSet = new Set(sessionQuestionIds);
  if (qSet.size === 0) return [];

  const fromMix = mixResult?.variants.find(
    (v) => v.variant_code === session.variant_code && sameQuestionSet(v, qSet),
  );
  if (fromMix) return [fromMix];

  const matchingStored: ExamVariant[] = [];
  for (const exam of exams) {
    for (const v of exam.variants) {
      if (v.variant_code === session.variant_code && sameQuestionSet(v, qSet)) {
        matchingStored.push(v);
      }
    }
  }
  if (matchingStored.length === 0) return [];
  const firstSig = variantOrderSignature(matchingStored[0]!);
  if (matchingStored.every((v) => variantOrderSignature(v) === firstSig)) {
    return [matchingStored[0]!];
  }
  return [];
}

export function formatQuestionDisplay(
  questionId: string,
  info?: QuestionLabelInfo,
  maxLen = 80,
): QuestionDisplayLabel {
  const normalized = info?.stem?.replace(/\s+/g, " ").trim() ?? "";
  if (!normalized || normalized === questionId.trim()) {
    return { text: questionId, isFallbackId: true };
  }
  const preview =
    normalized.length <= maxLen ? normalized : `${normalized.slice(0, maxLen).trimEnd()}…`;

  const positions = info?.positions;
  if (positions && positions.length > 0) {
    const effectiveVariantCount = info?.variantCount ?? positions.length;
    if (effectiveVariantCount === 1 && positions.length === 1) {
      return { text: `Câu ${positions[0]!.position}: ${preview}`, isFallbackId: false };
    }
    const subline = positions.map((p) => `${p.variantCode}: câu ${p.position}`).join(" · ");
    return { text: preview, subline, isFallbackId: false };
  }

  if (info?.number) {
    return { text: `Câu ${info.number}: ${preview}`, isFallbackId: false };
  }
  return { text: preview, isFallbackId: false };
}

export function formatQuestionLabel(
  questionId: string,
  info?: QuestionLabelInfo,
  maxLen = 80,
): string {
  const display = formatQuestionDisplay(questionId, info, maxLen);
  return display.subline ? `${display.text} (${display.subline})` : display.text;
}

export interface ReportHtmlMeta {
  title: string;
  sourceLabel: string;
  generatedAt: string;
  questionStems?: Record<string, string>;
  questionPositions?: QuestionPositionMap;
}

export function buildReportHtml(report: AnalysisReport, meta: ReportHtmlMeta): Uint8Array {
  const paper = isPaperReport(report);
  const flaggedItems = report.items.filter((i) => i.flags.length > 0).length;
  const reviewAttempts = report.attempts.filter((a) => a.needs_review).length;
  const variantCount = meta.questionPositions?.variantCodes.length;

  const itemRows = report.items
    .map((item) => {
      const dist = Object.entries(item.option_counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([opt, count]) => `${opt}: ${count}`)
        .join(", ");
      const flags =
        item.flags.length === 0
          ? "—"
          : item.flags
              .map((f) => `${escapeHtml(formatFlagCode(f.code))}: ${escapeHtml(f.reason)}`)
              .join("<br>");
      const display = formatQuestionDisplay(item.question_id, {
        positions: meta.questionPositions?.byQuestion[item.question_id],
        variantCount,
        stem: meta.questionStems?.[item.question_id],
      });
      const cellContent = display.subline
        ? `${escapeHtml(display.text)}<div class="q-sub">${escapeHtml(display.subline)}</div>`
        : escapeHtml(display.text);
      return `<tr>
        <td class="${display.isFallbackId ? "mono" : ""}">${cellContent}</td>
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
              .map((w) => {
                const qLabel = w.question_id
                  ? formatQuestionLabel(w.question_id, {
                      positions: meta.questionPositions?.byQuestion[w.question_id],
                      variantCount,
                      stem: meta.questionStems?.[w.question_id],
                    })
                  : "";
                return `<li><strong>${escapeHtml(w.code)}</strong>${w.question_id ? ` (${escapeHtml(qLabel)})` : ""}: ${escapeHtml(w.message)}</li>`;
              })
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
    .q-sub { color: #526071; font-size: 12px; margin-top: 2px; }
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
