import { createElement as h, useMemo, useState } from "react";
import type { Question, QuestionId, SearchHit } from "@vietexam/core/schema";
import { buildIndex, search } from "../coreAdapter";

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
          "Lưu cục bộ trong IndexedDB trên máy giáo viên. Tải lại trang hoặc mất mạng vẫn còn dữ liệu.",
        ),
      ),
      props.questions.length > 0
        ? h(
            "div",
            { className: "btn-row" },
            h("button", { type: "button", className: "btn", onClick: props.onGoToDuplicates }, "Duyệt câu gần trùng"),
            h("button", { type: "button", className: "btn btn-primary", onClick: props.onGoToMix }, "Cấu hình trộn đề"),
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
      { className: "placeholder-grid", "aria-label": "Tính năng dự kiến ở đợt sau" },
      h(
        "div",
        { className: "placeholder-card" },
        h("strong", null, "Xuất đề .docx"),
        h("span", null, "Chừa chỗ — đã có nhập .docx, chờ phần xuất .docx ở đợt sau."),
      ),
    ),

    h(
      "div",
      { className: "card" },
      props.loading
        ? h("p", { className: "page-desc", role: "status" }, "Đang tải kho câu hỏi từ IndexedDB…")
        : props.questions.length === 0
          ? h(
              "div",
              { className: "empty-state" },
              h("p", { className: "empty-state-title" }, "Kho câu hỏi đang trống"),
              h(
                "p",
                { className: "empty-state-desc" },
                "Chưa có câu hỏi nào trong IndexedDB. Hãy nhập dữ liệu mẫu hoặc tệp CSV để bắt đầu.",
              ),
              h(
                "button",
                { type: "button", className: "btn btn-primary", onClick: props.onGoToImport },
                "Nhập tệp ngay",
              ),
            )
          : h(
              "div",
              null,
              h(
                "div",
                { className: "search-bar" },
                h(
                  "div",
                  { className: "field", style: { flex: "1 1 260px" } },
                  h("label", { htmlFor: "bank-search" }, "Tìm kiếm (BM25)"),
                  h("input", {
                    id: "bank-search",
                    type: "search",
                    className: "search-input",
                    value: query,
                    placeholder: "Ví dụ: sóng cơ, biên độ, chu kỳ…",
                    onChange: (e: Event) => setQuery((e.target as HTMLInputElement).value),
                  }),
                ),
                h(
                  "div",
                  { className: "field", style: { minWidth: "180px" } },
                  h("label", { htmlFor: "topic-filter" }, "Chủ đề"),
                  h(
                    "select",
                    {
                      id: "topic-filter",
                      className: "inline-select",
                      style: { height: "38px" },
                      value: topicFilter,
                      onChange: (e: Event) => setTopicFilter((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, `Tất cả (${props.questions.length})`),
                    topics.map((topic) => h("option", { key: topic, value: topic }, topic)),
                  ),
                ),
              ),
              h(
                "p",
                { className: "filter-note" },
                "Lưu ý: Tìm kiếm phân biệt dấu tiếng Việt (ví dụ: “song” không khớp “sóng”). Để trống ô tìm khi chọn chủ đề để liệt kê cả chủ đề.",
              ),
              h(
                "div",
                { className: "filter-bar" },
                h("strong", null, `Hiển thị ${visible.length} / ${props.questions.length} câu`),
                query.trim() || topicFilter !== "all"
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-sm",
                        onClick: () => {
                          setQuery("");
                          setTopicFilter("all");
                        },
                      },
                      "Xóa bộ lọc",
                    )
                  : null,
              ),
              visible.length === 0
                ? h(
                    "div",
                    { className: "empty-state" },
                    h("p", { className: "empty-state-title" }, "Không tìm thấy câu hỏi phù hợp"),
                    h(
                      "p",
                      { className: "empty-state-desc" },
                      query.trim()
                        ? `Không có câu hỏi khớp với “${query.trim()}” (kiểm tra lại dấu tiếng Việt hoặc chủ đề đang lọc).`
                        : "Không có câu hỏi trong chủ đề đã chọn.",
                    ),
                  )
                : h(
                    "div",
                    { className: "question-list" },
                    visible.map((q) => {
                      const hit = hitMap.get(q.id);
                      return h(
                        "article",
                        { key: q.id, className: "question-card" },
                        h(
                          "div",
                          { className: "question-meta" },
                          h(
                            "div",
                            { className: "question-badges" },
                            h("span", { className: "badge badge-neutral mono", title: q.id }, q.id),
                            h("span", { className: "badge badge-info" }, q.topic),
                            h("span", { className: "badge badge-neutral mono" }, `${q.source.file} · ${q.source.locator}`),
                            hit && query.trim()
                              ? h(
                                  "span",
                                  { className: "badge badge-success mono" },
                                  `BM25 ${hit.score.toFixed(2)}`,
                                )
                              : null,
                            q.keep_option_order
                              ? h("span", { className: "badge badge-warning" }, "Giữ thứ tự phương án")
                              : null,
                            q.has_ole_equation
                              ? h("span", { className: "badge badge-info" }, "có công thức")
                              : null,
                            q.has_media
                              ? h("span", { className: "badge badge-neutral" }, "Có hình")
                              : null,
                            q.low_confidence_hash
                              ? h("span", { className: "badge badge-warning" }, "Hash độ tin cậy thấp")
                              : null,
                          ),
                          h(
                            "div",
                            { className: "btn-row" },
                            h(
                              "button",
                              {
                                type: "button",
                                className: "btn btn-sm",
                                onClick: () => void props.onToggleKeepOrder(q.id),
                              },
                              q.keep_option_order ? "Cho phép đảo" : "Khóa thứ tự",
                            ),
                            h(
                              "button",
                              {
                                type: "button",
                                className: "btn btn-sm btn-danger",
                                "aria-label": `Xóa câu ${q.id}`,
                                onClick: () => void props.onDeleteQuestion(q.id),
                              },
                              "Xóa",
                            ),
                          ),
                        ),
                        h("p", { className: "question-stem" }, q.stem.map((b) => b.text).join(" ")),
                        h(
                          "ul",
                          { className: "options-grid" },
                          q.options.map((opt) => {
                            const isCorrect = q.correct.includes(opt.id);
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
                      );
                    }),
                  ),
            ),
    ),
  );
}
