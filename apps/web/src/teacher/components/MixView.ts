import { Suspense, createElement as h, lazy, useEffect, useMemo, useRef, useState } from "react";
import type { BlueprintCell, MixConfig, Question, QuestionId } from "@vietexam/core/schema";
import { exportAnswerKey, exportExam, mixExam, type MixResult } from "../coreAdapter";
import type { StoredExam } from "../storage";
import { toUserMessage } from "../userError";

const BlueprintPanel = lazy(() =>
  import("../bank/BlueprintPanel").then((mod) => ({ default: mod.BlueprintPanel })),
);

/** Ma trận đã rút: chỉ còn đúng khi ở cùng kho và bộ câu đang chọn vẫn là bộ đã rút. */
export interface MatrixDraw {
  bankId: string;
  ids: QuestionId[];
  cells: BlueprintCell[];
}

export interface MixViewProps {
  bankId: string;
  questions: Question[];
  media: Record<string, Uint8Array>;
  config: MixConfig;
  result: MixResult | null;
  exams: StoredExam[];
  draw: MatrixDraw | null;
  onDrawChange: (next: MatrixDraw | null) => void;
  onResultChange: (next: MixResult | null) => void;
  onConfigChange: (next: MixConfig) => void;
  onSaveExam: (exam: StoredExam) => Promise<void>;
  onDeleteExam: (examId: string) => Promise<void>;
  onGoToImport: () => void;
}

export const DESKTOP_SAVE_NOTICE = "Đã tạo tệp. Chọn nơi lưu trong hộp thoại.";

export type MixExportNoticeOptions =
  | { kind: "csv"; variantCode: string }
  | { kind: "docx"; variantCode: string; missingMedia?: boolean }
  | { kind: "answer-key"; examId: string };

export function getMixExportNotice(options: MixExportNoticeOptions, protocol?: string): string {
  const current = protocol ?? (typeof window !== "undefined" ? window.location.protocol : "");
  const isDesktop = current === "app:";
  if (options.kind === "csv") {
    return isDesktop
      ? DESKTOP_SAVE_NOTICE
      : `Đã tải xuống tệp CSV mã đề ${options.variantCode} (đã chặn formula injection).`;
  }
  if (options.kind === "answer-key") {
    return isDesktop ? DESKTOP_SAVE_NOTICE : `Đã tải xuống bảng đáp án (${options.examId}).`;
  }
  if (options.missingMedia) {
    return isDesktop
      ? `${DESKTOP_SAVE_NOTICE} Lưu ý: kho thiếu tệp hình/công thức gốc. Vui lòng nhập lại tệp .docx gốc để giữ hình.`
      : `Đã tải xuống .docx mã đề ${options.variantCode}, nhưng kho thiếu tệp hình/công thức gốc. Vui lòng nhập lại tệp .docx gốc để giữ hình.`;
  }
  return isDesktop
    ? DESKTOP_SAVE_NOTICE
    : `Đã tải xuống tệp .docx mã đề ${options.variantCode} (không kèm đáp án).`;
}

function downloadBytes(bytes: Uint8Array, fileName: string, mimeType: string) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function findMissingMedia(variantQuestions: Question[], media: Record<string, Uint8Array>): string[] {
  const missing = new Set<string>();
  for (const q of variantQuestions) {
    const blocks = [...q.stem, ...q.options.flatMap((o) => o.content), ...(q.explanation ?? [])];
    for (const block of blocks) {
      for (const name of block.media ?? []) {
        if (!media[name]) missing.add(name);
      }
    }
  }
  return Array.from(missing);
}

export function MixView(props: MixViewProps) {
  const [mixError, setMixError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [variantMode, setVariantMode] = useState<"2" | "4" | "other">(() =>
    props.config.variant_count === 2 ? "2" : props.config.variant_count === 4 ? "4" : "other",
  );
  const [customVariantText, setCustomVariantText] = useState<string>(() =>
    props.config.variant_count === 2 || props.config.variant_count === 4
      ? ""
      : String(props.config.variant_count),
  );
  const [variantError, setVariantError] = useState<string | null>(null);
  const customVariantInputRef = useRef<HTMLInputElement | null>(null);
  const variantErrorRef = useRef<HTMLDivElement | null>(null);
  const mixErrorRef = useRef<HTMLDivElement | null>(null);
  const shouldFocusCustomRef = useRef(false);
  const savingRef = useRef(false);
  const result = props.result;

  useEffect(() => {
    if (props.config.variant_count === 2) {
      setVariantMode("2");
    } else if (props.config.variant_count === 4) {
      setVariantMode("4");
    } else {
      setVariantMode("other");
      setCustomVariantText(String(props.config.variant_count));
    }
  }, [props.config.variant_count]);

  useEffect(() => {
    if (mixError) {
      mixErrorRef.current?.scrollIntoView({ block: "center" });
    }
  }, [mixError]);

  useEffect(() => {
    if (variantError) {
      variantErrorRef.current?.scrollIntoView({ block: "center" });
    }
  }, [variantError]);

  useEffect(() => {
    if (variantMode === "other" && shouldFocusCustomRef.current) {
      shouldFocusCustomRef.current = false;
      customVariantInputRef.current?.focus();
    }
  }, [variantMode]);

  const byId = useMemo(() => {
    const map = new Map<QuestionId, Question>();
    for (const q of props.questions) map.set(q.id, q);
    return map;
  }, [props.questions]);

  const selectedSet = useMemo(() => new Set(props.config.question_ids), [props.config.question_ids]);
  const lockedSet = useMemo(() => new Set(props.config.locked_tail), [props.config.locked_tail]);
  const { draw } = props;
  const activeBlueprint =
    draw && draw.bankId === props.bankId && draw.ids.length === selectedSet.size && draw.ids.every((id) => selectedSet.has(id))
      ? draw.cells
      : undefined;
  const setDraw = (ids: QuestionId[], cells: BlueprintCell[] | undefined) =>
    props.onDrawChange(cells ? { bankId: props.bankId, ids, cells } : null);

  const updateConfig = (patch: Partial<MixConfig>) => {
    props.onConfigChange({ ...props.config, ...patch });
  };

  const toggleQuestion = (id: QuestionId) => {
    const nextIds = selectedSet.has(id)
      ? props.config.question_ids.filter((item) => item !== id)
      : [...props.config.question_ids, id];
    const nextLocked = props.config.locked_tail.filter((item) => nextIds.includes(item));
    updateConfig({ question_ids: nextIds, locked_tail: nextLocked });
  };

  const toggleLocked = (id: QuestionId) => {
    if (!selectedSet.has(id)) return;
    const nextLocked = lockedSet.has(id)
      ? props.config.locked_tail.filter((item) => item !== id)
      : [...props.config.locked_tail, id];
    updateConfig({ locked_tail: nextLocked });
  };

  const moveLocked = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= props.config.locked_tail.length) return;
    const next = [...props.config.locked_tail];
    const a = next[index];
    const b = next[target];
    if (a === undefined || b === undefined) return;
    next[index] = b;
    next[target] = a;
    updateConfig({ locked_tail: next });
  };

  const handleMix = async () => {
    if (savingRef.current) return;
    setMixError(null);
    setNotice(null);
    setVariantError(null);
    let effectiveConfig = props.config;
    if (variantMode === "other") {
      const trimmed = customVariantText.trim();
      const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
        setVariantError("Nhập số mã đề từ 1 đến 20.");
        customVariantInputRef.current?.focus({ preventScroll: true });
        return;
      }
      effectiveConfig = { ...props.config, variant_count: parsed };
    }
    let mixed: MixResult;
    try {
      mixed = mixExam(props.questions, effectiveConfig);
    } catch (err) {
      props.onResultChange(null);
      setMixError(toUserMessage(err, "tron-de"));
      return;
    }
    const saved: StoredExam = {
      id: crypto.randomUUID(),
      bank_id: props.bankId,
      title: activeBlueprint ? `Đề ma trận (${effectiveConfig.seed})` : `Đề trộn (${effectiveConfig.seed})`,
      ...(activeBlueprint ? { blueprint: activeBlueprint } : {}),
      mix_config: effectiveConfig,
      variants: mixed.variants,
      answer_key: mixed.answerKey,
      created_at: new Date().toISOString(),
    };
    props.onResultChange(mixed);
    savingRef.current = true;
    setSaving(true);
    try {
      await props.onSaveExam(saved);
      setNotice(`Đã tạo và lưu ${mixed.variants.length} mã đề với mã trộn "${effectiveConfig.seed}".`);
    } catch (err) {
      setMixError(toUserMessage(err, "luu-de"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleExportCsv = (variantIndex: number) => {
    const variant = result?.variants[variantIndex];
    if (!variant) return;
    const bytes = exportExam(variant, props.questions, "csv");
    downloadBytes(bytes, `vietexam-ma-de-${variant.variant_code}.csv`, "text/csv;charset=utf-8");
    setNotice(getMixExportNotice({ kind: "csv", variantCode: variant.variant_code }));
  };

  const handleExportDocx = (variantIndex: number) => {
    const variant = result?.variants[variantIndex];
    if (!variant) return;
    setMixError(null);
    const usedQuestions = variant.items
      .map((item) => byId.get(item.question_id))
      .filter((q): q is Question => q !== undefined);
    const missingMedia = findMissingMedia(usedQuestions, props.media);
    const needsMedia = usedQuestions.some((q) => q.has_media || q.has_ole_equation) && Object.keys(props.media).length === 0;
    try {
      const bytes = exportExam(variant, props.questions, "docx", { media: props.media });
      downloadBytes(
        bytes,
        `vietexam-ma-de-${variant.variant_code}.docx`,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      if (missingMedia.length > 0 || needsMedia) {
        setNotice(getMixExportNotice({ kind: "docx", variantCode: variant.variant_code, missingMedia: true }));
      } else {
        setNotice(getMixExportNotice({ kind: "docx", variantCode: variant.variant_code, missingMedia: false }));
      }
    } catch (err) {
      setMixError(toUserMessage(err, "xuat-tep"));
    }
  };

  const handleExportAnswerKey = () => {
    if (!result) return;
    setMixError(null);
    try {
      const bytes = exportAnswerKey(result.answerKey);
      downloadBytes(
        bytes,
        `vietexam-dap-an-${result.answerKey.exam_id}.docx`,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      setNotice(getMixExportNotice({ kind: "answer-key", examId: result.answerKey.exam_id }));
    } catch (err) {
      setMixError(toUserMessage(err, "xuat-tep"));
    }
  };

  const blueprintPanel = (onLoadExam: (exam: StoredExam) => void) =>
    h(
      Suspense,
      { fallback: h("div", { className: "card" }, h("p", { className: "muted" }, "Đang tải ma trận đề…")) },
      h(BlueprintPanel, {
        questions: props.questions,
        seed: props.config.seed,
        exams: props.exams,
        onApplyDraw: (ids, blueprint) => {
          setDraw(ids, blueprint);
          updateConfig({ question_ids: ids, locked_tail: [] });
        },
        onLoadExam,
        onDeleteExam: props.onDeleteExam,
      }),
    );

  if (props.questions.length === 0) {
    return h(
      "section",
      { "aria-labelledby": "mix-heading" },
      h(
        "div",
        { className: "page-header" },
        h(
          "div",
          null,
          h("h1", { id: "mix-heading", className: "page-title" }, "Cấu hình trộn đề"),
          h("p", { className: "page-desc" }, "Cần có câu hỏi trong kho IndexedDB trước khi cấu hình trộn mã đề."),
        ),
      ),
      h(
        "div",
        { className: "card" },
        h(
          "div",
          { className: "empty-state" },
          h("p", { className: "empty-state-title" }, "Chưa có câu hỏi để trộn"),
          h("p", { className: "empty-state-desc" }, "Hãy nhập dữ liệu mẫu hoặc tệp CSV ở màn Nhập tệp."),
          h("button", { type: "button", className: "btn btn-primary", onClick: props.onGoToImport }, "Đi tới Nhập tệp"),
        ),
      ),
      notice ? h("div", { className: "banner banner-info", role: "status" }, h("span", null, notice)) : null,
      props.exams.length > 0
        ? blueprintPanel(() => setNotice("Kho đang trống, hãy nhập lại câu hỏi trước khi mở đề."))
        : null,
    );
  }

  return h(
    "section",
    { "aria-labelledby": "mix-heading" },
    h(
      "div",
      { className: "page-header" },
      h(
        "div",
        null,
        h("h1", { id: "mix-heading", className: "page-title" }, "Cấu hình trộn đề"),
        h(
          "p",
          { className: "page-desc" },
          "Chọn số mã đề, câu hỏi cần dùng và trộn thành nhiều đề khác nhau.",
        ),
      ),
    ),

    blueprintPanel((exam) => {
      const vc = exam.mix_config.variant_count;
      setVariantError(null);
      setMixError(null);
      if (vc === 2) {
        setVariantMode("2");
      } else if (vc === 4) {
        setVariantMode("4");
      } else {
        setVariantMode("other");
        setCustomVariantText(String(vc));
      }
      props.onConfigChange(exam.mix_config);
      setDraw(exam.mix_config.question_ids, exam.blueprint);
      props.onResultChange({
        variants: exam.variants,
        answerKey: exam.answer_key ?? { exam_id: exam.id, variants: {} },
      });
      setNotice(`Đã mở lại đề "${exam.title}".`);
    }),

    h(
      "div",
      { className: "card" },
      h("h2", { className: "card-title" }, "Cần mấy mã đề?"),
      h(
        "div",
        { className: "field-grid" },
        h(
          "div",
          { className: "field" },
          h(
            "div",
            {
              className: "variant-choice-group",
              role: "radiogroup",
              "aria-label": "Cần mấy mã đề?",
              style: { display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: variantMode === "other" ? "10px" : "0" },
            },
            (["2", "4", "other"] as const).map((mode) => {
              const label = mode === "other" ? "Số khác" : mode;
              const selected = variantMode === mode;
              return h(
                "label",
                {
                  key: mode,
                  className: `btn${selected ? " is-selected" : ""}`,
                  style: {
                    minWidth: "76px",
                    justifyContent: "center",
                    fontWeight: selected ? 700 : 500,
                    borderColor: selected ? "var(--accent)" : undefined,
                    background: selected ? "var(--accent-soft)" : undefined,
                    color: selected ? "var(--accent-strong, var(--accent))" : undefined,
                    cursor: "pointer",
                  },
                },
                h("input", {
                  type: "radio",
                  name: "mix-variant-mode",
                  value: mode,
                  checked: selected,
                  className: "sr-only",
                  onChange: () => {
                    setVariantError(null);
                    setMixError(null);
                    setVariantMode(mode);
                    if (mode === "2" || mode === "4") {
                      updateConfig({ variant_count: Number(mode) });
                    } else {
                      shouldFocusCustomRef.current = true;
                      if (customVariantText === "" && props.config.variant_count !== 2 && props.config.variant_count !== 4) {
                        setCustomVariantText(String(props.config.variant_count));
                      }
                    }
                  },
                }),
                label,
              );
            }),
          ),
          variantMode === "other"
            ? h(
                "div",
                { style: { marginTop: "6px" } },
                h("label", { htmlFor: "mix-variant-count", className: "sr-only" }, "Nhập số mã đề (từ 1 đến 20)"),
                h("input", {
                  ref: customVariantInputRef,
                  id: "mix-variant-count",
                  type: "text",
                  inputMode: "numeric",
                  placeholder: "Nhập số từ 1 đến 20",
                  value: customVariantText,
                  "aria-invalid": variantError ? "true" : undefined,
                  "aria-describedby": variantError ? "mix-variant-error" : undefined,
                  onChange: (e: Event) => {
                    const raw = (e.target as HTMLInputElement).value;
                    setCustomVariantText(raw);
                    const trimmed = raw.trim();
                    const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
                    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 20) {
                      setVariantError(null);
                      updateConfig({ variant_count: parsed });
                    }
                  },
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleMix();
                    }
                  },
                }),
                variantError
                  ? h(
                      "div",
                      {
                        ref: variantErrorRef,
                        id: "mix-variant-error",
                        className: "banner banner-error",
                        role: "alert",
                        style: { marginTop: "8px", marginBottom: 0 },
                      },
                      h("span", null, variantError),
                    )
                  : null,
              )
            : null,
        ),
        h(
          "div",
          { className: "field" },
          h("label", { htmlFor: "mix-seed" }, "Mã trộn"),
          h("input", {
            id: "mix-seed",
            type: "text",
            value: props.config.seed,
            placeholder: "Ví dụ: gk1-vatly-12",
            onChange: (e: Event) => updateConfig({ seed: (e.target as HTMLInputElement).value }),
          }),
          h(
            "p",
            { style: { fontSize: "12.5px", color: "var(--text-muted)", margin: "4px 0 0" } },
            "Cùng bộ câu hỏi và mã trộn sẽ luôn cho ra cùng thứ tự đề.",
          ),
        ),
      ),
      h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: "8px", marginBottom: "16px" } },
        h(
          "label",
          { className: "checkbox-row" },
          h("input", {
            type: "checkbox",
            checked: props.config.shuffle_options,
            onChange: (e: Event) => updateConfig({ shuffle_options: (e.target as HTMLInputElement).checked }),
          }),
          h("span", null, "Đảo thứ tự phương án (giữ nguyên các câu đã khóa thứ tự)"),
        ),
        h(
          "label",
          { className: "checkbox-row" },
          h("input", {
            type: "checkbox",
            checked: props.config.balance_topics,
            onChange: (e: Event) => updateConfig({ balance_topics: (e.target as HTMLInputElement).checked }),
          }),
          h("span", null, "Xen kẽ đều các chủ đề đã chọn"),
        ),
      ),
      h(
        "div",
        { className: "btn-row" },
        h(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            disabled: saving,
            "aria-busy": saving || undefined,
            onClick: () => {
              void handleMix();
            },
          },
          saving ? "Đang lưu…" : "Trộn đề thử",
        ),
        h(
          "button",
          {
            type: "button",
            className: "btn",
            onClick: () => updateConfig({ question_ids: props.questions.map((q) => q.id) }),
          },
          "Chọn tất cả câu",
        ),
        h(
          "button",
          {
            type: "button",
            className: "btn",
            onClick: () => updateConfig({ question_ids: [], locked_tail: [] }),
          },
          "Bỏ chọn tất cả",
        ),
      ),
      mixError
        ? h("div", { ref: mixErrorRef, className: "banner banner-error", role: "alert", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, mixError))
        : null,
      notice && !mixError
        ? h("div", { className: "banner banner-success", role: "status", "aria-live": "polite", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, notice))
        : null,
    ),

    h(
      "div",
      { className: "card" },
      h("h2", { className: "card-title" }, `Chọn câu hỏi (${props.config.question_ids.length}/${props.questions.length})`),
      h(
        "div",
        { className: "pick-list" },
        props.questions.map((q) => {
          const isSelected = selectedSet.has(q.id);
          const isLocked = lockedSet.has(q.id);
          return h(
            "div",
            { key: q.id, className: "pick-item" },
            h(
              "label",
              { className: "pick-item-main" },
              h("input", {
                type: "checkbox",
                checked: isSelected,
                onChange: () => toggleQuestion(q.id),
                style: { marginTop: "3px" },
              }),
              h(
                "div",
                null,
                h("p", { className: "pick-item-text" }, q.stem.map((b) => b.text).join(" ")),
                h(
                  "p",
                  { className: "pick-item-meta" },
                  `${q.id} · ${q.topic}${q.keep_option_order ? " · Giữ thứ tự phương án" : ""}`,
                ),
              ),
            ),
            h(
              "button",
              {
                type: "button",
                className: "btn btn-sm",
                disabled: !isSelected,
                onClick: () => toggleLocked(q.id),
              },
              isLocked ? "Bỏ khóa cuối" : "Khóa ở cuối",
            ),
          );
        }),
      ),

      props.config.locked_tail.length > 0
        ? h(
            "div",
            { style: { marginTop: "16px" } },
            h("strong", { style: { fontSize: "13.5px" } }, "Nhóm câu khóa ở cuối đề (giữ đúng thứ tự này):"),
            h(
              "div",
              { className: "locked-list" },
              props.config.locked_tail.map((qid, idx) => {
                const q = byId.get(qid);
                return h(
                  "div",
                  { key: qid, className: "locked-item" },
                  h(
                    "span",
                    null,
                    `${idx + 1}. ${q?.stem.map((b) => b.text).join(" ") ?? qid}`,
                  ),
                  h(
                    "div",
                    { className: "btn-row" },
                    h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-sm",
                        disabled: idx === 0,
                        "aria-label": `Đưa câu khóa ${idx + 1} lên`,
                        onClick: () => moveLocked(idx, -1),
                      },
                      "↑",
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-sm",
                        disabled: idx === props.config.locked_tail.length - 1,
                        "aria-label": `Đưa câu khóa ${idx + 1} xuống`,
                        onClick: () => moveLocked(idx, 1),
                      },
                      "↓",
                    ),
                  ),
                );
              }),
            ),
          )
        : null,
    ),

    result
      ? h(
          "div",
          { className: "card", "data-testid": "mix-result" },
          h(
            "div",
            { className: "filter-bar" },
            h("h2", { className: "card-title", style: { margin: 0 } }, `Kết quả trộn đề (${result.answerKey.exam_id})`),
            h(
              "button",
              { type: "button", className: "btn btn-primary btn-sm", onClick: handleExportAnswerKey },
              "Tải bảng đáp án (.docx)",
            ),
          ),
          result.variants.map((variant, vIdx) =>
            h(
              "div",
              { key: variant.variant_code, className: "variant-card" },
              h(
                "div",
                { className: "variant-header" },
                h(
                  "div",
                  null,
                  h("strong", null, `Mã đề ${variant.variant_code}`),
                  h(
                    "span",
                    { className: "mono", style: { marginLeft: "8px", color: "var(--text-muted)" } },
                    `seed: ${variant.seed}`,
                  ),
                ),
                h(
                  "div",
                  { className: "btn-row" },
                  h(
                    "button",
                    { type: "button", className: "btn btn-sm", onClick: () => handleExportCsv(vIdx) },
                    `Xuất CSV mã ${variant.variant_code}`,
                  ),
                  h(
                    "button",
                    { type: "button", className: "btn btn-sm", onClick: () => handleExportDocx(vIdx) },
                    `Xuất .docx mã ${variant.variant_code}`,
                  ),
                ),
              ),
              h(
                "div",
                { className: "table-wrap" },
                h(
                  "table",
                  { className: "data-table" },
                  h(
                    "thead",
                    null,
                    h(
                      "tr",
                      null,
                      h("th", null, "Vị trí"),
                      h("th", null, "Mã câu"),
                      h("th", null, "Chủ đề"),
                      h("th", null, "Thứ tự phương án"),
                      h("th", null, "Đáp án đúng (nhãn in)"),
                    ),
                  ),
                  h(
                    "tbody",
                    null,
                    variant.items.map((item) => {
                      const q = byId.get(item.question_id);
                      const correctOrig = result.answerKey.variants[variant.variant_code]?.[item.position - 1] ?? "";
                      return h(
                        "tr",
                        { key: `${variant.variant_code}-${item.position}` },
                        h("td", { className: "mono" }, String(item.position)),
                        h("td", { className: "mono" }, item.question_id),
                        h("td", null, q?.topic ?? "—"),
                        h("td", { className: "mono" }, item.option_order.join(", ")),
                        h("td", { className: "mono" }, correctOrig),
                      );
                    }),
                  ),
                ),
              ),
            ),
          ),
        )
      : null,
  );
}
