import { createElement as h, useMemo, useState } from "react";
import type { Question, QuestionId } from "@vietexam/core/schema";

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
  const [confirmClear, setConfirmClear] = useState(false);

  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const q of props.questions) set.add(q.topic);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [props.questions]);

  const visible = useMemo(
    () => (topicFilter === "all" ? props.questions : props.questions.filter((q) => q.topic === topicFilter)),
    [props.questions, topicFilter],
  );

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
        h("strong", null, "Duyệt câu gần trùng (SimHash)"),
        h("span", null, "Chừa chỗ — chờ bước 1.2 (@vietexam/core findDuplicates)."),
      ),
      h(
        "div",
        { className: "placeholder-card" },
        h("strong", null, "Tìm kiếm nâng cao (BM25)"),
        h("span", null, "Chừa chỗ — chờ bước 1.3 (@vietexam/core buildIndex/search)."),
      ),
      h(
        "div",
        { className: "placeholder-card" },
        h("strong", null, "Nhập/xuất đề .docx"),
        h("span", null, "Chừa chỗ — chờ bước 1.5 (@vietexam/core importDocx/exportExam)."),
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
                { className: "filter-bar" },
                h("strong", null, `Hiển thị ${visible.length} / ${props.questions.length} câu`),
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", gap: "8px" } },
                  h("label", { htmlFor: "topic-filter", style: { fontSize: "13px", fontWeight: 600 } }, "Chủ đề:"),
                  h(
                    "select",
                    {
                      id: "topic-filter",
                      className: "inline-select",
                      value: topicFilter,
                      onChange: (e: Event) => setTopicFilter((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, `Tất cả (${props.questions.length})`),
                    topics.map((topic) => h("option", { key: topic, value: topic }, topic)),
                  ),
                ),
              ),
              h(
                "div",
                { className: "question-list" },
                visible.map((q) =>
                  h(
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
                        q.keep_option_order
                          ? h("span", { className: "badge badge-warning" }, "Giữ thứ tự phương án")
                          : null,
                        q.has_media || q.has_ole_equation
                          ? h("span", { className: "badge badge-neutral" }, q.has_ole_equation ? "Có công thức OLE" : "Có hình")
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
                  ),
                ),
              ),
            ),
    ),
  );
}
