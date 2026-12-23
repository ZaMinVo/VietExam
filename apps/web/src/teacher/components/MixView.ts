import { createElement as h, useMemo, useState } from "react";
import type { MixConfig, Question, QuestionId } from "@vietexam/core/schema";
import { exportExam, mixExam, type MixResult } from "../coreAdapter";

export interface MixViewProps {
  questions: Question[];
  config: MixConfig;
  onConfigChange: (next: MixConfig) => void;
  onGoToImport: () => void;
}

export function MixView(props: MixViewProps) {
  const [result, setResult] = useState<MixResult | null>(null);
  const [mixError, setMixError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const byId = useMemo(() => {
    const map = new Map<QuestionId, Question>();
    for (const q of props.questions) map.set(q.id, q);
    return map;
  }, [props.questions]);

  const selectedSet = useMemo(() => new Set(props.config.question_ids), [props.config.question_ids]);
  const lockedSet = useMemo(() => new Set(props.config.locked_tail), [props.config.locked_tail]);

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

  const handleMix = () => {
    setMixError(null);
    setNotice(null);
    try {
      const mixed = mixExam(props.questions, props.config);
      setResult(mixed);
      setNotice(
        `Đã tạo ${mixed.variants.length} mã đề tất định với seed "${props.config.seed}" (qua adapter dùng createRng của @vietexam/core).`,
      );
    } catch (err) {
      setResult(null);
      setMixError(err instanceof Error ? err.message : "Không thể trộn đề.");
    }
  };

  const handleExportCsv = (variantIndex: number) => {
    const variant = result?.variants[variantIndex];
    if (!variant) return;
    const bytes = exportExam(variant, props.questions, "csv");
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `vietexam-ma-de-${variant.variant_code}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setNotice(`Đã tải xuống tệp CSV mã đề ${variant.variant_code} (đã chặn formula injection).`);
  };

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
          "Thiết lập số mã đề, seed tất định, cân bằng chủ đề và nhóm câu khóa cuối. Đang gọi qua adapter ADR 0002 trong khi chờ Lin hoàn thiện bước 1.4.",
        ),
      ),
    ),

    h(
      "div",
      { className: "banner banner-info" },
      h(
        "span",
        null,
        "Ghi chú: Cùng kho câu hỏi, cấu hình và seed (chuẩn hóa NFC) sẽ luôn sinh ra cùng thứ tự câu và đáp án.",
      ),
    ),

    mixError ? h("div", { className: "banner banner-error", role: "alert" }, h("span", null, mixError)) : null,
    notice ? h("div", { className: "banner banner-success", role: "status", "aria-live": "polite" }, h("span", null, notice)) : null,

    h(
      "div",
      { className: "card" },
      h("h2", { className: "card-title" }, "Thông số chung"),
      h(
        "div",
        { className: "field-grid" },
        h(
          "div",
          { className: "field" },
          h("label", { htmlFor: "mix-variant-count" }, "Số mã đề"),
          h("input", {
            id: "mix-variant-count",
            type: "number",
            min: 1,
            max: 20,
            value: props.config.variant_count,
            onChange: (e: Event) => {
              const raw = Number((e.target as HTMLInputElement).value);
              const clamped = Number.isFinite(raw) ? Math.max(1, Math.min(20, Math.floor(raw))) : 1;
              updateConfig({ variant_count: clamped });
            },
          }),
        ),
        h(
          "div",
          { className: "field" },
          h("label", { htmlFor: "mix-seed" }, "Seed tất định"),
          h("input", {
            id: "mix-seed",
            type: "text",
            value: props.config.seed,
            placeholder: "Ví dụ: gk1-vatly-12",
            onChange: (e: Event) => updateConfig({ seed: (e.target as HTMLInputElement).value }),
          }),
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
          h("span", null, "Đảo thứ tự phương án (tự bỏ qua câu có keep_option_order = true)"),
        ),
        h(
          "label",
          { className: "checkbox-row" },
          h("input", {
            type: "checkbox",
            checked: props.config.balance_topics,
            onChange: (e: Event) => updateConfig({ balance_topics: (e.target as HTMLInputElement).checked }),
          }),
          h("span", null, "Cân bằng chủ đề (xen kẽ vòng tròn các chủ đề đã chọn)"),
        ),
      ),
      h(
        "div",
        { className: "btn-row" },
        h(
          "button",
          { type: "button", className: "btn btn-primary", onClick: handleMix },
          "Trộn đề thử",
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
          h("h2", { className: "card-title" }, `Kết quả trộn đề (${result.answerKey.exam_id})`),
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
                    { type: "button", className: "btn btn-sm", disabled: true, title: "Chờ bước 1.5" },
                    "Xuất .docx (đợt sau)",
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
                      h("th", null, "Đáp án đúng (id gốc)"),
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
