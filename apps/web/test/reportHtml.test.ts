import { describe, expect, it } from "vitest";
import type { AnalysisReport } from "@vietexam/core/schema";
import { buildReportHtml, escapeHtml, formatMetric, formatWilson, isPaperReport } from "../src/teacher/report/reportHtml";

const SAMPLE_REPORT: AnalysisReport = {
  items: [
    {
      question_id: "q<script>1",
      n: 20,
      blank_count: 0,
      correct_count: 10,
      option_counts: { A: 10, B: 6, C: 4, D: 0 },
      p: { value: 0.5 },
      p_low: { value: 0.2993 },
      p_high: { value: 0.7007 },
      r_pb: { value: -0.15 },
      stable: true,
      flags: [{ code: "NEGATIVE_RPB", reason: "Câu có dấu hiệu <b>cần xem lại</b>" }],
    },
    {
      question_id: "q2",
      n: 5,
      blank_count: 0,
      correct_count: 5,
      option_counts: { A: 5, B: 0, C: 0, D: 0 },
      p: { value: null, reason_if_null: "INSUFFICIENT_N" },
      p_low: { value: null, reason_if_null: "INSUFFICIENT_N" },
      p_high: { value: null, reason_if_null: "INSUFFICIENT_N" },
      r_pb: { value: null, reason_if_null: "ZERO_VARIANCE" },
      stable: false,
      flags: [],
    },
  ],
  attempts: [
    {
      attempt_id: "secret-uuid-should-not-appear",
      student_code: 'HS<img src=x onerror="alert(1)">',
      variant_code: "101",
      score: 1,
      answered: 2,
      h_t: { value: null, reason_if_null: "INSUFFICIENT_N" },
      rapid_share: { value: null, reason_if_null: "NO_TIMING" },
      needs_review: true,
      reasons: [{ code: "LOW_HT", reason: "Kiểu đúng sai khác nhiều so với cả lớp." }],
    },
  ],
  warnings: [
    {
      code: "ZERO_VARIANCE",
      question_id: "q2",
      message: "Mọi học sinh cùng đúng hoặc cùng sai.",
    },
  ],
};

describe("reportHtml helpers", () => {
  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<script>"a"&'b'</script>`)).toBe("&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;");
  });

  it("formats metrics without ever producing NaN", () => {
    expect(formatMetric({ value: 0.5 })).toBe("0.50");
    expect(formatMetric({ value: -0.1234 }, 3)).toBe("-0.123");
    expect(formatMetric({ value: null, reason_if_null: "INSUFFICIENT_N" })).toBe("không đủ dữ liệu");
    expect(formatMetric({ value: null, reason_if_null: "ZERO_VARIANCE" })).toBe("không phân biệt được");
    expect(formatMetric({ value: null, reason_if_null: "NO_TIMING" })).toBe("không có dữ liệu thời gian");
    expect(formatMetric({ value: Number.NaN })).toBe("không có dữ liệu");
    expect(formatWilson({ value: 0.2 }, { value: 0.8 })).toBe("[0.20; 0.80]");
    expect(
      formatWilson(
        { value: null, reason_if_null: "INSUFFICIENT_N" },
        { value: null, reason_if_null: "INSUFFICIENT_N" },
      ),
    ).toBe("không đủ dữ liệu");
  });

  it("detects paper reports with no timing", () => {
    expect(isPaperReport(SAMPLE_REPORT)).toBe(true);
    expect(
      isPaperReport({
        items: [],
        warnings: [],
        attempts: [],
      }),
    ).toBe(false);
  });

  it("builds safe self-contained HTML without XSS, attempt_id, NaN, or gian lận", () => {
    const bytes = buildReportHtml(SAMPLE_REPORT, {
      title: "Báo cáo <KT 15'>",
      sourceLabel: "Bài giấy (CSV)",
      generatedAt: "2026-12-23T07:00:00.000Z",
    });
    const html = new TextDecoder().decode(bytes);

    expect(html).toContain("<!doctype html>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;1");
    expect(html).toContain("HS&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("Báo cáo &lt;KT 15&#39;&gt;");
    expect(html).not.toContain("secret-uuid-should-not-appear");
    expect(html).not.toContain("NaN");
    expect(html.toLowerCase()).not.toContain("gian lận");
    expect(html.toLowerCase()).toContain("cần xem lại");
    expect(html.toLowerCase()).toContain("không có dữ liệu thời gian");
  });

  it("escapes option labels in distribution column exactly once", () => {
    const report: AnalysisReport = {
      items: [
        {
          question_id: "q1",
          n: 2,
          blank_count: 0,
          correct_count: 2,
          option_counts: { "A&<B>": 2 },
          p: { value: 1 },
          p_low: { value: 0.34 },
          p_high: { value: 1 },
          r_pb: { value: null, reason_if_null: "ZERO_VARIANCE" },
          stable: false,
          flags: [],
        },
      ],
      attempts: [],
      warnings: [],
    };
    const html = new TextDecoder().decode(
      buildReportHtml(report, {
        title: "Test",
        sourceLabel: "CSV",
        generatedAt: "2026-12-23T07:00:00.000Z",
      }),
    );
    expect(html).toContain("<td>A&amp;&lt;B&gt;: 2</td>");
    expect(html).not.toContain("&amp;amp;");
    expect(html).not.toContain("&amp;lt;");
  });
});
