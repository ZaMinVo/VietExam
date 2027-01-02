import { createElement as h, useEffect, useMemo, useState } from "react";
import { Popconfirm } from "antd";
import type { Question, QuestionId, SearchHit } from "@vietexam/core/schema";
import { buildIndex, search } from "../coreAdapter";
import { renderIcon } from "../icons";
import { formatLevelLabel } from "../bank/levels";
import {
  chapterKey,
  levelKey,
  UNASSIGNED,
  type BankSummary,
} from "../bank/bankSummary";

export interface BankViewProps {
  loading: boolean;
  bankId: string;
  questions: Question[];
  summary: BankSummary;
  topicFilter: string;
  onTopicFilterChange: (next: string) => void;
  chapterFilter: string;
  onChapterFilterChange: (next: string) => void;
  levelFilter: string;
  onLevelFilterChange: (next: string) => void;
  query: string;
  onQueryChange: (next: string) => void;
  pendingDuplicateCount: number;
  duplicatesScanning: boolean;
  onGoToDuplicates: () => void;
  onToggleKeepOrder: (id: QuestionId) => Promise<void>;
  onDeleteQuestion: (id: QuestionId) => Promise<void>;
  onClearBank: () => Promise<void>;
  onGoToImport: () => void;
  onGoToMix: () => void;
}

export function BankView(props: BankViewProps) {
  const {
    summary,
    topicFilter,
    chapterFilter,
    levelFilter,
    query,
  } = props;
  const [confirmClear, setConfirmClear] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<QuestionId>>(() => new Set());

  // Đổi kho thì thu gọn lại và tắt hộp xác nhận xóa.
  useEffect(() => {
    setExpandedIds(new Set());
    setConfirmClear(false);
  }, [props.bankId]);

  const toggleExpand = (id: QuestionId) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const topics = useMemo(() => {
    const set = new Set<string>();
    for (const q of props.questions) set.add(q.topic);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
  }, [props.questions]);

  // Nếu giá trị lọc không còn trong kho thì coi như không lọc.
  const activeTopicFilter =
    topicFilter !== "all" && topics.includes(topicFilter) ? topicFilter : "all";
  const activeChapterFilter =
    chapterFilter !== "all" && summary.chapters.some((c) => c.key === chapterFilter)
      ? chapterFilter
      : "all";
  const activeLevelFilter =
    levelFilter !== "all" && summary.levels.some((l) => l.key === levelFilter && l.count > 0)
      ? levelFilter
      : "all";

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
    if (!trimmed && activeTopicFilter === "all") {
      base = props.questions;
    } else {
      const hits = search(searchIndex, trimmed, activeTopicFilter === "all" ? {} : { topic: activeTopicFilter });
      base = [];
      for (const hit of hits) {
        map.set(hit.question_id, hit);
        const q = byId.get(hit.question_id);
        if (q) base.push(q);
      }
    }
    const list = base.filter((q) => {
      if (activeChapterFilter !== "all" && chapterKey(q) !== activeChapterFilter) return false;
      if (activeLevelFilter !== "all" && levelKey(q) !== activeLevelFilter) return false;
      return true;
    });
    return { visible: list, hitMap: map };
  }, [activeChapterFilter, activeLevelFilter, activeTopicFilter, byId, props.questions, query, searchIndex]);

  const hasFilters =
    Boolean(query.trim()) || activeTopicFilter !== "all" || activeChapterFilter !== "all" || activeLevelFilter !== "all";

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
          "Lưu ngay trên máy thầy cô, mở lại hoặc mất mạng vẫn còn đủ câu hỏi",
        ),
      ),
      !props.loading && props.questions.length > 0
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
              summary.hasChapters
                ? h(
                    "div",
                    {
                      className: "ve-chapter-strip",
                      role: "group",
                      "aria-label": "Dải màu phân bố câu theo chương",
                      "data-testid": "chapter-color-strip",
                    },
                    summary.chapters.map((ch) => {
                      const isActive = activeChapterFilter === ch.key;
                      const isDimmed = activeChapterFilter !== "all" && !isActive;
                      return h(
                        "button",
                        {
                          key: ch.key,
                          type: "button",
                          className: `ve-chapter-seg${isActive ? " is-active" : ""}${isDimmed ? " is-dimmed" : ""}`,
                          style: {
                            flexGrow: ch.count,
                            backgroundColor: ch.color,
                          },
                          "aria-pressed": isActive,
                          "aria-label": `${ch.label}: ${ch.count} câu`,
                          title: `${ch.label}: ${ch.count} câu`,
                          "data-chapter-key": ch.key,
                          onClick: () => props.onChapterFilterChange(isActive ? "all" : ch.key),
                        },
                        h("span", { className: "ve-chapter-seg-label" }, `${ch.label} (${ch.count})`),
                      );
                    }),
                  )
                : null,

              props.pendingDuplicateCount > 0
                ? h(
                    "div",
                    {
                      className: "ve-dup-banner",
                      role: "status",
                      "data-testid": "bank-dup-banner",
                    },
                    h(
                      "span",
                      { className: "ve-dup-banner-text" },
                      `Phát hiện ${props.pendingDuplicateCount} cặp câu gần trùng chưa duyệt`,
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-sm",
                        onClick: props.onGoToDuplicates,
                      },
                      "Xem câu bị trùng",
                    ),
                  )
                : null,

              h(
                "div",
                { className: "ve-bank-toolbar" },
                h(
                  "div",
                  { className: "ve-bank-count" },
                  h("strong", null, `${summary.total} câu`),
                  visible.length !== summary.total
                    ? h("span", { className: "ve-muted-inline" }, ` (đang hiện ${visible.length} câu)`)
                    : null,
                  props.duplicatesScanning
                    ? h("span", { className: "ve-muted-inline", role: "status" }, " · Đang dò câu gần trùng…")
                    : null,
                ),
                h(
                  "div",
                  { className: "ve-bank-controls" },
                  h(
                    "div",
                    { className: "ve-search-inline" },
                    renderIcon("search", { size: 16, className: "ve-search-icon" }),
                    h("input", {
                      id: "bank-search",
                      type: "search",
                      "aria-label": "Tìm câu hỏi",
                      className: "ve-search-input",
                      value: query,
                      placeholder: "Tìm câu hỏi…",
                      onChange: (e: Event) => props.onQueryChange((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h("span", { className: "ve-toolbar-sep", "aria-hidden": "true" }),
                  h(
                    "select",
                    {
                      id: "topic-filter",
                      "aria-label": "Lọc theo chủ đề",
                      className: "ve-select-inline",
                      value: activeTopicFilter,
                      onChange: (e: Event) => props.onTopicFilterChange((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, `Tất cả chủ đề (${summary.total})`),
                    topics.map((topic) => h("option", { key: topic, value: topic }, topic)),
                  ),
                  h(
                    "select",
                    {
                      id: "chapter-filter",
                      "aria-label": "Lọc theo chương",
                      className: "ve-select-inline",
                      value: activeChapterFilter,
                      onChange: (e: Event) => props.onChapterFilterChange((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, "Mọi chương"),
                    summary.chapters.map((ch) =>
                      h("option", { key: ch.key, value: ch.key }, `${ch.label} (${ch.count})`),
                    ),
                  ),
                  h(
                    "select",
                    {
                      id: "level-filter",
                      "aria-label": "Lọc theo mức độ",
                      className: "ve-select-inline",
                      value: activeLevelFilter,
                      onChange: (e: Event) => props.onLevelFilterChange((e.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "all" }, "Mọi mức độ"),
                    summary.levels.map((lv) =>
                      h("option", { key: lv.key, value: lv.key }, `${lv.label} (${lv.count})`),
                    ),
                  ),
                  hasFilters
                    ? h(
                        "button",
                        {
                          type: "button",
                          className: "ve-link-btn",
                          onClick: () => {
                            props.onQueryChange("");
                            props.onTopicFilterChange("all");
                            props.onChapterFilterChange("all");
                            props.onLevelFilterChange("all");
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
                        : "Không có câu hỏi theo bộ lọc đã chọn",
                    ),
                  )
                : h(
                    "div",
                    { className: "ve-surface-sheet ve-q-list", "data-testid": "bank-question-list" },
                    visible.map((q, idx) => {
                      const hit = hitMap.get(q.id);
                      const needsAttention = q.low_confidence_hash;
                      const isExpanded = expandedIds.has(q.id);
                      const cKey = chapterKey(q);
                      const lKey = levelKey(q);
                      const chapterColor = summary.colors.get(cKey);
                      const chapterLabel = cKey === UNASSIGNED ? null : cKey;
                      const levelLabel = lKey === UNASSIGNED ? null : formatLevelLabel(q.level);
                      const stemText = q.stem.map((b) => b.text).join(" ");
                      const panelId = `bank-q-panel-${idx}`;

                      return h(
                        "article",
                        {
                          key: q.id,
                          className: `ve-q-row${needsAttention ? " is-warn" : ""}${isExpanded ? " is-expanded" : ""}`,
                          "data-question-id": q.id,
                        },
                        h(
                          "button",
                          {
                            type: "button",
                            className: "ve-q-toggle",
                            "aria-expanded": isExpanded,
                            "aria-controls": panelId,
                            onClick: () => toggleExpand(q.id),
                          },
                          h(
                            "span",
                            { className: "ve-q-toggle-main" },
                            h(
                              "span",
                              { className: "ve-q-num-wrap" },
                              summary.hasChapters && chapterColor
                                ? h("span", {
                                    className: "ve-q-chapter-dot",
                                    style: { backgroundColor: chapterColor },
                                    "aria-hidden": "true",
                                  })
                                : null,
                              h("span", { className: "ve-q-num" }, `Câu ${idx + 1}`),
                            ),
                            h("span", { className: "ve-q-stem-preview" }, stemText),
                          ),
                          h(
                            "span",
                            { className: "ve-q-toggle-meta" },
                            chapterLabel
                              ? h("span", { className: "ve-q-chip" }, chapterLabel)
                              : null,
                            levelLabel
                              ? h("span", { className: "ve-q-chip is-level" }, levelLabel)
                              : null,
                            needsAttention
                              ? h("span", { className: "ve-q-status is-warn" }, "Cần xem lại")
                              : q.keep_option_order
                                ? h("span", { className: "ve-q-status" }, "Giữ thứ tự")
                                : null,
                            h(
                              "span",
                              { className: "ve-q-chevron", "aria-hidden": "true" },
                              isExpanded ? "▾" : "▸",
                            ),
                          ),
                        ),
                        isExpanded
                          ? h(
                              "div",
                              {
                                id: panelId,
                                className: "ve-q-detail",
                              },
                              h("p", { className: "ve-q-stem" }, stemText),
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
                                    h(
                                      "span",
                                      null,
                                      `${opt.id}. ${opt.content.map((b) => b.text).join(" ")}`,
                                    ),
                                    isCorrect
                                      ? h("span", { className: "ve-q-correct-tag" }, " (đáp án đúng)")
                                      : null,
                                  );
                                }),
                              ),
                              h(
                                "div",
                                { className: "ve-q-detail-foot" },
                                h(
                                  "div",
                                  { className: "ve-q-flags" },
                                  h("span", { className: "ve-q-topic" }, q.topic),
                                  q.has_media
                                    ? h("span", { className: "ve-q-flag-ok" }, "Có hình")
                                    : null,
                                  q.has_ole_equation
                                    ? h("span", { className: "ve-q-flag-ok" }, "có công thức")
                                    : null,
                                  hit && query.trim()
                                    ? h("span", { className: "ve-q-flag-ok mono" }, `Khớp ${hit.score.toFixed(2)}`)
                                    : null,
                                ),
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
                                    renderIcon("edit", { size: 16 }),
                                    q.keep_option_order ? "Cho đảo" : "Khóa thứ tự",
                                  ),
                                  h(
                                    Popconfirm,
                                    {
                                      icon: renderIcon("warning", { size: 16 }),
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
                            )
                          : null,
                      );
                    }),
                  ),
            ),
    ),
  );
}
