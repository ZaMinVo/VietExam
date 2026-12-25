import { describe, expect, it } from "vitest";
import type { AnalysisReport, ExamVariant } from "@vietexam/core/schema";
import {
  buildQuestionPositions,
  buildReportHtml,
  escapeHtml,
  findMatchingLiveVariants,
  formatMetric,
  formatQuestionDisplay,
  formatQuestionLabel,
  formatWilson,
  isPaperReport,
} from "../src/teacher/report/reportHtml";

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

  it("formats question labels with number and truncated stem, falling back to id when deleted", () => {
    const longStem =
      "Một vật dao động điều hòa với phương trình x = 5cos(2πt + π/3) cm trên quỹ đạo thẳng có chiều dài bằng bao nhiêu?";
    expect(formatQuestionLabel("q1", { number: 1, stem: "  Chu kỳ  dao động?  " })).toBe(
      "Câu 1: Chu kỳ dao động?",
    );
    const truncated = formatQuestionLabel("q1", { number: 2, stem: longStem }, 40);
    expect(truncated.startsWith("Câu 2: ")).toBe(true);
    expect(truncated.endsWith("…")).toBe(true);
    // Câu bị xóa khỏi kho: stub có stem === qId hoặc không có stem.
    expect(formatQuestionLabel("q-deleted", { number: 3, stem: "q-deleted" })).toBe("q-deleted");
    expect(formatQuestionLabel("q-missing", { number: 4 })).toBe("q-missing");
  });

  it("renders question stems in HTML items table and warnings, escaping XSS and keeping deleted ids", () => {
    const bytes = buildReportHtml(SAMPLE_REPORT, {
      title: "Báo cáo có nội dung câu",
      sourceLabel: "Bài giấy (CSV)",
      generatedAt: "2026-12-25T07:00:00.000Z",
      questionStems: {
        "q<script>1": "Nội dung câu 1 <script>alert(1)</script> có thẻ HTML",
        q2: "q2", // Mô phỏng stub câu bị xóa khỏi kho (stem = qId).
      },
      questionPositions: {
        variantCodes: ["101"],
        byQuestion: {
          "q<script>1": [{ variantCode: "101", position: 1 }],
          q2: [{ variantCode: "101", position: 2 }],
        },
      },
    });
    const html = new TextDecoder().decode(bytes);
    expect(html).toContain("Câu 1: Nội dung câu 1 &lt;script&gt;alert(1)&lt;/script&gt; có thẻ HTML");
    expect(html).not.toContain("<script>alert(1)</script>");
    // Câu bị xóa (stem === qId) phải giữ mã q2 ở cả bảng và danh sách cảnh báo.
    expect(html).toContain(">q2<");
    expect(html).toContain("(q2)");
  });

  it("shows formatted question label in HTML warnings when stem exists", () => {
    const bytes = buildReportHtml(SAMPLE_REPORT, {
      title: "Báo cáo cảnh báo",
      sourceLabel: "Bài giấy (CSV)",
      generatedAt: "2026-12-25T07:00:00.000Z",
      questionStems: {
        q2: "Đơn vị của cảm kháng là gì?",
      },
      questionPositions: {
        variantCodes: ["101"],
        byQuestion: {
          q2: [{ variantCode: "101", position: 9 }],
        },
      },
    });
    const html = new TextDecoder().decode(bytes);
    expect(html).toContain("(Câu 9: Đơn vị của cảm kháng là gì?)");
  });

  it("drops question number when position info is missing", () => {
    const bytes = buildReportHtml(SAMPLE_REPORT, {
      title: "Báo cáo thiếu vị trí",
      sourceLabel: "Phiên trực tiếp",
      generatedAt: "2026-12-25T07:00:00.000Z",
      questionStems: {
        "q<script>1": "Nội dung câu không rõ mã đề",
        q2: "Đơn vị của cảm kháng là gì?",
      },
    });
    const html = new TextDecoder().decode(bytes);
    expect(html).toContain(">Nội dung câu không rõ mã đề<");
    expect(html).not.toContain("Câu 1: Nội dung câu không rõ mã đề");
    expect(html).toContain("(Đơn vị của cảm kháng là gì?)");
    expect(html).not.toContain("Câu 2: Đơn vị của cảm kháng là gì?");
  });

  it("uses variant positions for a 12-question shuffled single-variant report instead of row index", () => {
    // Thứ tự question_id (sắp theo bảng chữ cái như core/analyze) khác hoàn toàn thứ tự vị trí trên mã đề 101.
    const sortedIds = Array.from({ length: 12 }, (_, i) => `q-${String(i + 1).padStart(2, "0")}`);
    const shuffledOrder = [
      "q-08", "q-03", "q-12", "q-01",
      "q-06", "q-10", "q-02", "q-09",
      "q-04", "q-11", "q-07", "q-05",
    ];
    const variant101: ExamVariant = {
      variant_code: "101",
      seed: "thu-vi-tri",
      items: shuffledOrder.map((id, idx) => ({
        position: idx + 1,
        question_id: id,
        option_order: ["A", "B", "C", "D"],
      })),
    };
    const stems: Record<string, string> = {};
    for (const id of sortedIds) stems[id] = `Nội dung của ${id}`;

    const report: AnalysisReport = {
      items: sortedIds.map((id) => ({
        question_id: id,
        n: 20,
        blank_count: 0,
        correct_count: 10,
        option_counts: { A: 10, B: 5, C: 5, D: 0 },
        p: { value: 0.5 },
        p_low: { value: 0.3 },
        p_high: { value: 0.7 },
        r_pb: { value: 0.2 },
        stable: true,
        flags: [],
      })),
      attempts: [
        {
          attempt_id: "a1",
          student_code: "HS01",
          variant_code: "101",
          score: 6,
          answered: 12,
          h_t: { value: null, reason_if_null: "INSUFFICIENT_N" },
          rapid_share: { value: null, reason_if_null: "NO_TIMING" },
          needs_review: false,
          reasons: [],
        },
      ],
      warnings: [
        { code: "ZERO_VARIANCE", question_id: "q-02", message: "Cảnh báo câu 7 trên đề 101" },
      ],
    };

    const positions = buildQuestionPositions([variant101], ["101"]);
    const html = new TextDecoder().decode(
      buildReportHtml(report, {
        title: "Báo cáo 1 mã trộn",
        sourceLabel: "Bài giấy (CSV)",
        generatedAt: "2026-12-25T07:00:00.000Z",
        questionStems: stems,
        questionPositions: positions,
      }),
    );

    // q-01 nằm ở vị trí 4 trên đề 101 (không phải Câu 1); q-02 nằm ở vị trí 7 (không phải Câu 2).
    expect(html).toContain(">Câu 4: Nội dung của q-01<");
    expect(html).not.toContain("Câu 1: Nội dung của q-01");
    expect(html).toContain(">Câu 7: Nội dung của q-02<");
    expect(html).toContain("(Câu 7: Nội dung của q-02)");
    expect(html).toContain(">Câu 1: Nội dung của q-08<");
    expect(html).toContain(">Câu 3: Nội dung của q-12<");
  });

  it("shows per-variant subline only for active variants when report has multiple variants", () => {
    const sortedIds = Array.from({ length: 10 }, (_, i) => `q-${String(i + 1).padStart(2, "0")}`);
    const order101 = ["q-05", "q-01", "q-10", "q-02", "q-08", "q-03", "q-09", "q-04", "q-07", "q-06"];
    const order102 = ["q-10", "q-04", "q-01", "q-07", "q-02", "q-09", "q-06", "q-03", "q-05", "q-08"];
    const order103 = ["q-01", "q-02", "q-03", "q-04", "q-05", "q-06", "q-07", "q-08", "q-09", "q-10"];
    const makeVariant = (code: string, order: string[]): ExamVariant => ({
      variant_code: code,
      seed: `seed-${code}`,
      items: order.map((id, idx) => ({
        position: idx + 1,
        question_id: id,
        option_order: ["A", "B", "C", "D"],
      })),
    });
    const variants = [
      makeVariant("101", order101),
      makeVariant("102", order102),
      makeVariant("103", order103), // không có trong attempts
    ];
    const stems: Record<string, string> = {};
    for (const id of sortedIds) stems[id] = `Câu hỏi ${id}`;

    const positions = buildQuestionPositions(variants, ["101", "102"]);
    const displayQ01 = formatQuestionDisplay("q-01", {
      stem: stems["q-01"],
      positions: positions.byQuestion["q-01"],
      variantCount: positions.variantCodes.length,
    });
    expect(displayQ01.text).toBe("Câu hỏi q-01");
    expect(displayQ01.subline).toBe("101: câu 2 · 102: câu 3");
    expect(displayQ01.subline).not.toContain("103:");

    const report: AnalysisReport = {
      items: sortedIds.map((id) => ({
        question_id: id,
        n: 20,
        blank_count: 0,
        correct_count: 10,
        option_counts: { A: 10, B: 10 },
        p: { value: 0.5 },
        p_low: { value: 0.3 },
        p_high: { value: 0.7 },
        r_pb: { value: 0.1 },
        stable: true,
        flags: [],
      })),
      attempts: [],
      warnings: [{ code: "ZERO_VARIANCE", question_id: "q-05", message: "Kiểm tra cảnh báo" }],
    };

    const html = new TextDecoder().decode(
      buildReportHtml(report, {
        title: "Báo cáo 2 mã đề",
        sourceLabel: "Bài giấy (CSV)",
        generatedAt: "2026-12-25T07:00:00.000Z",
        questionStems: stems,
        questionPositions: positions,
      }),
    );

    expect(html).toContain('Câu hỏi q-01<div class="q-sub">101: câu 2 · 102: câu 3</div>');
    expect(html).toContain('Câu hỏi q-05<div class="q-sub">101: câu 1 · 102: câu 9</div>');
    expect(html).toContain("(Câu hỏi q-05 (101: câu 1 · 102: câu 9))");
    expect(html).not.toContain("103: câu");
    expect(html).not.toContain("Câu 1: Câu hỏi q-01");
  });

  it("matches live session variants safely by exam_id, mixResult, or unique stored exam", () => {
    const v101: ExamVariant = {
      variant_code: "101",
      seed: "s1",
      items: [
        { position: 1, question_id: "qB", option_order: ["A", "B"] },
        { position: 2, question_id: "qA", option_order: ["A", "B"] },
      ],
    };
    const v101Alt: ExamVariant = {
      variant_code: "101",
      seed: "s2",
      items: [
        { position: 1, question_id: "qA", option_order: ["A", "B"] },
        { position: 2, question_id: "qB", option_order: ["A", "B"] },
      ],
    };
    const vOther: ExamVariant = {
      variant_code: "101",
      seed: "other",
      items: [
        { position: 1, question_id: "qX", option_order: ["A", "B"] },
        { position: 2, question_id: "qY", option_order: ["A", "B"] },
      ],
    };

    // Match by exam_id
    expect(
      findMatchingLiveVariants(
        { variant_code: "101", exam_id: "exam-2" },
        ["qA", "qB"],
        null,
        [
          { id: "exam-1", variants: [v101] },
          { id: "exam-2", variants: [v101Alt] },
        ],
      ),
    ).toEqual([v101Alt]);

    // Match by mixResult with exact question set
    expect(
      findMatchingLiveVariants(
        { variant_code: "101" },
        ["qA", "qB"],
        { variants: [v101] },
        [],
      ),
    ).toEqual([v101]);

    // Do not match mixResult with different question set
    expect(
      findMatchingLiveVariants(
        { variant_code: "101" },
        ["qA", "qB"],
        { variants: [vOther] },
        [],
      ),
    ).toEqual([]);

    // Match unique stored exam
    expect(
      findMatchingLiveVariants(
        { variant_code: "101" },
        ["qA", "qB"],
        null,
        [
          { id: "exam-other", variants: [vOther] },
          { id: "exam-match", variants: [v101] },
        ],
      ),
    ).toEqual([v101]);

    // Return [] when multiple stored exams match with different orders (ambiguous)
    expect(
      findMatchingLiveVariants(
        { variant_code: "101" },
        ["qA", "qB"],
        null,
        [
          { id: "exam-1", variants: [v101] },
          { id: "exam-2", variants: [v101Alt] },
        ],
      ),
    ).toEqual([]);
  });
});
