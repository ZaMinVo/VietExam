import { createElement as h, useMemo, useState } from "react";
import type { Question, QuestionId, SearchHit } from "@vietexam/core/schema";
import { buildIndex, search } from "../coreAdapter";
import { renderIcon } from "../icons";

export interface BankViewProps {
  loading: boolean;
  questions: Question[];
  onToggleKeepOrder: (id: QuestionId) => Promise<void>;
  onDeleteQuestion: (id: QuestionId) => Promise<void>;
  onClearBank: () => Promise<void>;
  onGoToImport: () => void;
  onGoToDuplicates: () => void;
  onGoToMix: () => void;
}

export function BankView(props: BankViewProps) {
  const [topicFilter, setTopicFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const q of props.questions) set.add(q.topic);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [props.questions]);

  const byId = useMemo(() => {
    const map = new Map<QuestionId, Question>();
    for (const q of props.questions) map.set(q.id, q);
    return map;
  }, [props.questions]);

  const searchIndex = useMemo(() => buildIndex(props.questions), [props.questions]);

  const { visible, hitMap } = useMemo(() => {
    const trimmed = query.trim();
    const map = new Map<QuestionId, SearchHit>();
    if (!trimmed && topicFilter === "all") {
      return { visible: props.questions, hitMap: map };
    }
    const hits = search(searchIndex, trimmed, topicFilter === "all" ? {} : { topic: topicFilter });
    const list: Question[] = [];
    for (const hit of hits) {
      map.set(hit.question_id, hit);
      const q = byId.get(hit.question_id);
      if (q) list.push(q);
    }
    return { visible: list, hitMap: map };
  }, [byId, props.questions, query, searchIndex, topicFilter]);

  return h(
    "section",
    { "aria-labelledby": "bank-heading" },
    h(
      "div",
      { className: "page-header" },
      h(
        "div",
        null,
        h("h1", { id: "bank-heading", className: "page-title" }, "Kho câu hỏi"),
        h(
          "p",
          { className: "page-desc" },
          "Lưu ngay trên máy thầy cô, mở lại hoặc mất mạng vẫn còn đủ câu hỏi.",
        ),
      ),
      props.questions.length > 0
        ? h(
            "div",
            { className: "btn-row" },
            h("button", { type: "button", className: "btn", onClick: props.onGoToDuplicates }, "Câu bị trùng"),
            h("button", { type: "button", className: "btn btn-primary", onClick: props.onGoToMix }, "Trộn đề"),
            confirmClear
              ? h(
                  "div",
                  { className: "btn-row" },
                  h(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-danger btn-sm",
                      onClick: () => {
                        setConfirmClear(false);
                        void props.onClearBank();
                      },
                    },
                    "Xác nhận xóa hết",
                  ),
                  h(
                    "button",
                    { type: "button", className: "btn btn-sm", onClick: () => setConfirmClear(false) },
                    "Hủy",
                  ),
                )
              : h(
                  "button",
                  { type: "button", className: "btn btn-danger", onClick: () => setConfirmClear(true) },
                  "Xóa kho",
                ),
          )
        : null,
    ),

    h(
      "div",
      { className: "ve-bank-wrap" },
      props.loading
        ? h("p", { className: "page-desc", role: "status" }, "Đang tải kho câu hỏi…")
        : props.questions.length === 0
          ? h(
              "div",
              { className: "ve-surface-sheet empty-state" },
              h("p", { className: "empty-state-title" }, "Kho câu hỏi đang trống"),
              h(
                "p",
                { className: "empty-state-desc" },
                "Chưa có câu hỏi nào. Thầy cô hãy tải đề lên hoặc dùng bộ câu hỏi mẫu để bắt đầu.",
              ),
              h(
                "button",
                { type: "button", className: "btn btn-primary", onClick: props.onGoToImport },
                renderIcon("upload", { size: 16 }),
                "Tải đề lên",
              ),
            )
          : h(
              "div",
              null,
              h(
                "div",
                { className: "ve-bank-toolbar" },
                h(
                  "div",
                  { className: "ve-bank-count" },
                  h("strong", null, `${props.questions.length} câu`),
                  visible.length !== props.questions.length
                    ? h("span", { className: "ve-muted-inline" }, ` (đang hiện ${visible.length} câu)`)
                    : null,
                ),
                h(
                  "div",
                  { className: "ve-bank-controls" },
                  h(
                    "div",
                    { className: "ve-search-inline" },
                    renderIcon("search", { size: 15, className: "ve-search-icon" }),
                    h("input", {
                      id: "bank-search",
                      type: "search",
                      "aria-label": "Tìm câu hỏi",
                      className: "ve-search-input",
                      value: query,
                      placeholder: "Tìm câu hỏi…",
                      onChange: (e: Event) => setQuery((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h("span", { className: "ve-toolbar-sep", "aria-hidden": "true" }),
                  h(
                    "select",
                    {
                      id: "topic-filter",
                      "aria-label": "Lọc theo chủ đề",
                      className: "ve-select-inline",
                      value: topicFilter,
                      onChange: (e: Event) => setTopicFilter((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, `Tất cả (${props.questions.length})`),
                    topics.map((topic) => h("option", { key: topic, value: topic }, topic)),
                  ),
                  query.trim() || topicFilter !== "all"
                    ? h(
                        "button",
                        {
                          type: "button",
                          className: "ve-link-btn",
                          onClick: () => {
                            setQuery("");
                            setTopicFilter("all");
                          },
                        },
                        "Xóa lọc",
                      )
                    : null,
                ),
              ),
              visible.length === 0
                ? h(
                    "div",
                    { className: "ve-surface-sheet empty-state" },
                    h("p", { className: "empty-state-title" }, "Không tìm thấy câu hỏi phù hợp"),
                    h(
                      "p",
                      { className: "empty-state-desc" },
                      query.trim()
                        ? `Không có câu khớp với “${query.trim()}”. Thầy cô thử kiểm tra lại dấu tiếng Việt hoặc chọn Tất cả.`
                        : "Không có câu hỏi trong chủ đề đã chọn.",
                    ),
                  )
                : h(
                    "div",
                    { className: "ve-surface-sheet ve-q-list" },
                    visible.map((q, idx) => {
                      const hit = hitMap.get(q.id);
                      const needsAttention = q.low_confidence_hash;
                      return h(
                        "article",
                        {
                          key: q.id,
                          className: `ve-q-row${needsAttention ? " is-warn" : ""}`,
                        },
                        h(
                          "div",
                          { className: "ve-q-left" },
                          h("div", { className: "ve-q-num" }, `Câu ${idx + 1}`),
                          h("div", { className: "ve-q-topic" }, q.topic),
                        ),
                        h(
                          "div",
                          { className: "ve-q-mid" },
                          h("p", { className: "ve-q-stem" }, q.stem.map((b) => b.text).join(" ")),
                          h(
                            "ul",
                            { className: "ve-q-options" },
                            q.options.map((opt) => {
                              const isCorrect = q.correct.includes(opt.id);
                              return h(
                                "li",
                                {
                                  key: opt.id,
                                  className: `ve-q-opt${isCorrect ? " is-correct" : ""}`,
                                },
                                `${opt.id}. ${opt.content.map((b) => b.text).join(" ")}`,
                              );
                            }),
                          ),
                          (hit && query.trim()) || q.has_ole_equation
                            ? h(
                                "div",
                                { className: "ve-q-flags" },
                                q.has_ole_equation
                                  ? h("span", { className: "ve-q-flag-ok" }, "có công thức")
                                  : null,
                                hit && query.trim()
                                  ? h("span", { className: "ve-q-flag-ok mono" }, `Khớp ${hit.score.toFixed(2)}`)
                                  : null,
                              )
                            : null,
                        ),
                        h(
                          "div",
                          { className: "ve-q-right" },
                          needsAttention
                            ? h("span", { className: "ve-q-status is-warn" }, "Cần xem lại")
                            : q.keep_option_order
                              ? h("span", { className: "ve-q-status" }, "Giữ thứ tự")
                              : h("span", { className: "ve-q-status" }, q.has_media ? "Có hình" : "Sẵn sàng"),
                          h(
                            "div",
                            { className: "ve-q-actions" },
                            h(
                              "button",
                              {
                                type: "button",
                                className: "ve-link-btn",
                                onClick: () => void props.onToggleKeepOrder(q.id),
                              },
                              renderIcon("edit", { size: 13 }),
                              q.keep_option_order ? "Cho đảo" : "Khóa thứ tự",
                            ),
                            h(
                              "button",
                              {
                                type: "button",
                                className: "ve-link-btn is-danger",
                                "aria-label": `Xóa câu ${q.id}`,
                                onClick: () => void props.onDeleteQuestion(q.id),
                              },
                              "Xóa",
                            ),
                          ),
                        ),
                      );
                    }),
                  ),
            ),
    ),
  );
}
