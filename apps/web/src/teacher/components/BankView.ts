import { createElement as h, useMemo, useState } from "react";
import { Popconfirm } from "antd";
import type { Question, QuestionId, SearchHit } from "@vietexam/core/schema";
import { buildIndex, search } from "../coreAdapter";
import { renderIcon } from "../icons";
import { formatLevelLabel } from "../bank/levels";

export interface BankViewProps {
  loading: boolean;
  questions: Question[];
  onToggleKeepOrder: (id: QuestionId) => Promise<void>;
  onDeleteQuestion: (id: QuestionId) => Promise<void>;
  onClearBank: () => Promise<void>;
  onGoToImport: () => void;
  onGoToMix: () => void;
}

export function BankView(props: BankViewProps) {
  const [topicFilter, setTopicFilter] = useState("all");
  const [chapterFilter, setChapterFilter] = useState("all");
  const [levelFilter, setLevelFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const q of props.questions) set.add(q.topic);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [props.questions]);

  const chapters = useMemo(() => {
    const set = new Set<string>();
    for (const q of props.questions) {
      if (q.chapter) set.add(q.chapter);
    }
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
    let base: Question[];
    if (!trimmed && topicFilter === "all") {
      base = props.questions;
    } else {
      const hits = search(searchIndex, trimmed, topicFilter === "all" ? {} : { topic: topicFilter });
      base = [];
      for (const hit of hits) {
        map.set(hit.question_id, hit);
        const q = byId.get(hit.question_id);
        if (q) base.push(q);
      }
    }
    const list = base.filter((q) => {
      if (chapterFilter !== "all") {
        if (chapterFilter === "__none__" ? Boolean(q.chapter) : q.chapter !== chapterFilter) return false;
      }
      if (levelFilter !== "all") {
        if (levelFilter === "__none__" ? Boolean(q.level) : q.level !== levelFilter) return false;
      }
      return true;
    });
    return { visible: list, hitMap: map };
  }, [byId, chapterFilter, levelFilter, props.questions, query, searchIndex, topicFilter]);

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
                    "Xác nhận xóa câu của kho này",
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
                    h("option", { value: "all" }, `Tất cả chủ đề (${props.questions.length})`),
                    topics.map((topic) => h("option", { key: topic, value: topic }, topic)),
                  ),
                  h(
                    "select",
                    {
                      id: "chapter-filter",
                      "aria-label": "Lọc theo chương",
                      className: "ve-select-inline",
                      value: chapterFilter,
                      onChange: (e: Event) => setChapterFilter((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, "Mọi chương"),
                    chapters.map((ch) => h("option", { key: ch, value: ch }, ch)),
                    h("option", { value: "__none__" }, "Chưa gán chương"),
                  ),
                  h(
                    "select",
                    {
                      id: "level-filter",
                      "aria-label": "Lọc theo mức độ",
                      className: "ve-select-inline",
                      value: levelFilter,
                      onChange: (e: Event) => setLevelFilter((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, "Mọi mức độ"),
                    h("option", { value: "nhan_biet" }, "Nhận biết"),
                    h("option", { value: "thong_hieu" }, "Thông hiểu"),
                    h("option", { value: "van_dung" }, "Vận dụng"),
                    h("option", { value: "__none__" }, "Chưa gán mức độ"),
                  ),
                  query.trim() || topicFilter !== "all" || chapterFilter !== "all" || levelFilter !== "all"
                    ? h(
                        "button",
                        {
                          type: "button",
                          className: "ve-link-btn",
                          onClick: () => {
                            setQuery("");
                            setTopicFilter("all");
                            setChapterFilter("all");
                            setLevelFilter("all");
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
                          q.chapter ? h("div", { className: "ve-q-topic", style: { fontSize: 11.5, opacity: 0.85 } }, q.chapter) : null,
                          q.level ? h("div", { className: "ve-q-topic", style: { fontSize: 11.5, fontWeight: 600 } }, formatLevelLabel(q.level)) : null,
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
                              Popconfirm,
                              {
                                title: "Xóa câu hỏi này?",
                                description: "Câu hỏi sẽ bị xóa khỏi kho. Bấm Hủy nếu thầy cô chưa muốn xóa.",
                                okText: "Xóa câu",
                                cancelText: "Hủy",
                                okButtonProps: { danger: true },
                                onConfirm: () => void props.onDeleteQuestion(q.id),
                              },
                              h(
                                "button",
                                {
                                  type: "button",
                                  className: "ve-link-btn is-danger",
                                  "aria-label": `Xóa câu ${q.id}`,
                                },
                                "Xóa",
                              ),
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
