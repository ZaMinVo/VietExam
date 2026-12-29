import { createElement as h, useMemo } from "react";
import type { DuplicatePair, Question, QuestionId } from "@vietexam/core/schema";
import { pairKey } from "../bank/bankSummary";
import { formatLocator, similarityLabel } from "../labels";
import type { DuplicateDecisionsMap } from "../storage";

export interface DuplicatesViewProps {
  questions: Question[];
  decisions: DuplicateDecisionsMap;
  pairs: DuplicatePair[];
  scanning: boolean;
  scanned: boolean;
  scanError: string | null;
  maxHamming: number;
  onThresholdChange: (next: number) => void;
  onRescan: (threshold: number) => void;
  onDecisionChange: (key: string, decision: DuplicatePair["decision"]) => Promise<void>;
  onDeleteQuestion: (id: QuestionId) => Promise<void>;
  onGoToImport: () => void;
}

type PairDecision = DuplicatePair["decision"];

function decisionLabel(decision: PairDecision): string {
  switch (decision) {
    case "keep_both":
      return "Giữ cả hai";
    case "drop_a":
      return "Đã bỏ câu A";
    case "drop_b":
      return "Đã bỏ câu B";
    default:
      return "Chờ duyệt";
  }
}

export function DuplicatesView(props: DuplicatesViewProps) {
  const { pairs, scanning, scanned: hasScanned, scanError, maxHamming } = props;

  const byId = useMemo(() => {
    const map = new Map<QuestionId, Question>();
    for (const q of props.questions) map.set(q.id, q);
    return map;
  }, [props.questions]);

  const visiblePairs = useMemo(
    () => pairs.filter((pair) => byId.has(pair.a) && byId.has(pair.b)),
    [byId, pairs],
  );

  const handleDecision = async (pair: DuplicatePair, decision: PairDecision) => {
    const key = pairKey(pair);
    if (decision === "drop_a" && byId.has(pair.a)) {
      await props.onDeleteQuestion(pair.a);
    } else if (decision === "drop_b" && byId.has(pair.b)) {
      await props.onDeleteQuestion(pair.b);
    }
    await props.onDecisionChange(key, decision);
  };

  const renderSide = (label: "A" | "B", id: QuestionId, question: Question | undefined, dropped: boolean) =>
    h(
      "div",
      { className: dropped ? "dup-side dup-side-dropped" : "dup-side" },
      h(
        "div",
        { className: "question-meta" },
        h(
          "div",
          { className: "question-badges" },
          h("span", { className: "badge badge-neutral" }, `Câu ${label}`),
          h("span", { className: "badge badge-neutral mono", title: id }, id),
          question ? h("span", { className: "badge badge-info" }, question.topic) : null,
          question
            ? h(
                "span",
                { className: "badge badge-neutral", title: question.source.locator },
                `${question.source.file} · ${formatLocator(question.source.locator)}`,
              )
            : null,
        ),
      ),
      question
        ? h(
            "div",
            null,
            h("p", { className: "question-stem" }, question.stem.map((b) => b.text).join(" ")),
            h(
              "ul",
              { className: "options-grid" },
              question.options.map((opt) => {
                const isCorrect = question.correct.includes(opt.id);
                return h(
                  "li",
                  {
                    key: opt.id,
                    className: isCorrect ? "option-item option-item-correct" : "option-item",
                  },
                  `${opt.id}. ${opt.content.map((b) => b.text).join(" ")}${isCorrect ? " (đáp án đúng)" : ""}`,
                );
              }),
            ),
          )
        : h("p", { className: "page-desc" }, "Câu hỏi này đã được xóa khỏi kho."),
    );

  return h(
    "section",
    { "aria-labelledby": "duplicates-heading" },
    h(
      "div",
      { className: "page-header" },
      h(
        "div",
        null,
        h("h1", { id: "duplicates-heading", className: "page-title" }, "Câu bị trùng"),
        h(
          "p",
          { className: "page-desc" },
          "Tự động tìm các câu giống hoặc gần giống nhau, kể cả khi khác dấu câu hay thứ tự đáp án.",
        ),
      ),
    ),

    h(
      "div",
      { className: "card" },
      props.questions.length === 0
        ? h(
            "div",
            { className: "empty-state" },
            h("p", { className: "empty-state-title" }, "Chưa có câu hỏi để quét trùng"),
            h("p", { className: "empty-state-desc" }, "Hãy nhập dữ liệu mẫu hoặc tệp CSV ở màn Nhập tệp."),
            h("button", { type: "button", className: "btn btn-primary", onClick: props.onGoToImport }, "Đi tới Nhập tệp"),
          )
        : h(
            "div",
            null,
            h(
              "div",
              { className: "filter-bar" },
              h(
                "div",
                { className: "btn-row" },
                h(
                  "label",
                  {
                    htmlFor: "hamming-threshold",
                    style: { fontSize: "13px", fontWeight: 600 },
                    title: "Số càng nhỏ thì chỉ bắt các câu càng sát nhau (mặc định 3).",
                  },
                  "Độ giống (0–16):",
                ),
                h("input", {
                  id: "hamming-threshold",
                  type: "number",
                  className: "inline-select",
                  min: 0,
                  max: 16,
                  value: maxHamming,
                  style: { width: "74px" },
                  onChange: (e: Event) => {
                    const raw = Number((e.target as HTMLInputElement).value);
                    const next = Number.isFinite(raw) ? Math.max(0, Math.min(16, Math.floor(raw))) : 3;
                    props.onThresholdChange(next);
                  },
                }),
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary",
                    disabled: scanning,
                    onClick: () => props.onRescan(maxHamming),
                  },
                  scanning ? "Đang quét…" : "Quét lại",
                ),
              ),
              h(
                "span",
                { className: "page-desc", role: "status", "aria-live": "polite" },
                scanning
                  ? `Đang quét ${props.questions.length} câu hỏi…`
                  : hasScanned
                    ? `Tìm thấy ${visiblePairs.length} cặp nghi trùng.`
                    : "Chưa quét.",
              ),
            ),
            scanError ? h("div", { className: "banner banner-error", role: "alert" }, h("span", null, scanError)) : null,
            scanning
              ? h("p", { className: "page-desc", style: { padding: "16px 0" } }, "Đang so sánh các câu hỏi trong kho…")
              : visiblePairs.length === 0
                ? h(
                    "div",
                    { className: "empty-state" },
                    h("p", { className: "empty-state-title" }, "Không có cặp câu gần trùng"),
                    h(
                      "p",
                      { className: "empty-state-desc" },
                      `Không phát hiện cặp câu gần giống trong ${props.questions.length} câu hiện có.`,
                    ),
                  )
                : h(
                    "div",
                    { className: "question-list", "data-testid": "duplicate-list" },
                    visiblePairs.map((pair) => {
                      const key = pairKey(pair);
                      const decision = props.decisions[key] ?? pair.decision;
                      const qa = byId.get(pair.a);
                      const qb = byId.get(pair.b);
                      return h(
                        "article",
                        { key, className: "dup-pair-card", "data-testid": "duplicate-pair" },
                        h(
                          "div",
                          { className: "question-meta" },
                          h(
                            "div",
                            { className: "question-badges" },
                            h(
                              "span",
                              {
                                className: "badge badge-info",
                                "data-distance": String(pair.distance),
                                title: `Khoảng cách Hamming: ${pair.distance}`,
                              },
                              similarityLabel(pair.distance),
                            ),
                            pair.low_confidence
                              ? h(
                                  "span",
                                  { className: "badge badge-warning" },
                                  "Câu ngắn, dễ trùng nhầm",
                                )
                              : null,
                            h(
                              "span",
                              {
                                className:
                                  decision === "pending"
                                    ? "badge badge-neutral"
                                    : decision === "keep_both"
                                      ? "badge badge-success"
                                      : "badge badge-error",
                              },
                              decisionLabel(decision),
                            ),
                          ),
                          h(
                            "div",
                            { className: "btn-row" },
                            h(
                              "button",
                              {
                                type: "button",
                                className: "btn btn-sm",
                                disabled: decision === "keep_both",
                                onClick: () => void handleDecision(pair, "keep_both"),
                              },
                              "Giữ cả hai",
                            ),
                            h(
                              "button",
                              {
                                type: "button",
                                className: "btn btn-sm btn-danger",
                                disabled: !qa || decision === "drop_a",
                                onClick: () => void handleDecision(pair, "drop_a"),
                              },
                              "Bỏ câu A",
                            ),
                            h(
                              "button",
                              {
                                type: "button",
                                className: "btn btn-sm btn-danger",
                                disabled: !qb || decision === "drop_b",
                                onClick: () => void handleDecision(pair, "drop_b"),
                              },
                              "Bỏ câu B",
                            ),
                          ),
                        ),
                        h(
                          "div",
                          { className: "dup-pair-grid" },
                          renderSide("A", pair.a, qa, !qa || decision === "drop_a"),
                          renderSide("B", pair.b, qb, !qb || decision === "drop_b"),
                        ),
                      );
                    }),
                  ),
          ),
    ),
  );
}
