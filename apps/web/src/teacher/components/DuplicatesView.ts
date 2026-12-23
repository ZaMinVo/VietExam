import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DuplicatePair, Question, QuestionId } from "@vietexam/core/schema";
import { findDuplicates } from "../coreAdapter";
import { formatLocator, similarityLabel } from "../labels";
import type { DuplicateDecisionsMap } from "../storage";

export interface DuplicatesViewProps {
  questions: Question[];
  decisions: DuplicateDecisionsMap;
  onDecisionChange: (key: string, decision: DuplicatePair["decision"]) => Promise<void>;
  onDeleteQuestion: (id: QuestionId) => Promise<void>;
  onGoToImport: () => void;
}

type PairDecision = DuplicatePair["decision"];

function pairKey(pair: Pick<DuplicatePair, "a" | "b">): string {
  return `${pair.a}::${pair.b}`;
}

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
  const [maxHamming, setMaxHamming] = useState(3);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [pairs, setPairs] = useState<DuplicatePair[]>([]);
  const [hasScanned, setHasScanned] = useState(false);
  const timerRef = useRef<number | null>(null);

  const byId = useMemo(() => {
    const map = new Map<QuestionId, Question>();
    for (const q of props.questions) map.set(q.id, q);
    return map;
  }, [props.questions]);

  const runScan = useCallback(
    (threshold: number) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (props.questions.length < 2) {
        setPairs([]);
        setHasScanned(true);
        setScanning(false);
        setScanError(null);
        return;
      }
      setScanning(true);
      setScanError(null);
      // Nhường một nhịp cho trình duyệt vẽ trạng thái "Đang quét…" vì findDuplicates là O(n²).
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        try {
          const found = findDuplicates(props.questions, { maxHamming: threshold });
          setPairs(found);
          setHasScanned(true);
        } catch (err) {
          setScanError(err instanceof Error ? err.message : "Không thể quét câu gần trùng.");
        } finally {
          setScanning(false);
        }
      }, 0);
    },
    [props.questions],
  );

  // Tự quét một lần sau khi mở màn (nếu có câu hỏi trong kho).
  useEffect(() => {
    runScan(maxHamming);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    // Chỉ chạy lại khi số câu hỏi thay đổi; khi người dùng đổi ngưỡng sẽ bấm "Quét lại".
  }, [props.questions.length]);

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
        h("h1", { id: "duplicates-heading", className: "page-title" }, "Duyệt câu gần trùng"),
        h(
          "p",
          { className: "page-desc" },
          "Tự động phát hiện các câu gần giống nhau, kể cả khi khác dấu câu hoặc thứ tự đáp án.",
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
                    setMaxHamming(next);
                  },
                }),
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary",
                    disabled: scanning,
                    onClick: () => runScan(maxHamming),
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
                    ? `Tìm thấy ${pairs.length} cặp nghi trùng.`
                    : "Chưa quét.",
              ),
            ),
            scanError ? h("div", { className: "banner banner-error", role: "alert" }, h("span", null, scanError)) : null,
            scanning
              ? h("p", { className: "page-desc", style: { padding: "16px 0" } }, "Đang so sánh các câu hỏi trong kho…")
              : pairs.length === 0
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
                    pairs.map((pair) => {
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
