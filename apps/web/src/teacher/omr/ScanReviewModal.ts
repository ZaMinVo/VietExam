import { createElement as h, useEffect, useMemo, useState } from "react";
import { Alert, Button, Input, Modal, Space, Tag } from "antd";
import { ANSWER_LABELS } from "@vietexam/core/omr/layout";
import type { AnswerLabel, ConfirmedSheet, DoubtReason, ScannedSheet } from "@vietexam/core/omr/types";
import { normalizeStudentCode } from "./omrClient";
import { renderIcon } from "../icons";

export interface ScanReviewModalProps {
  open: boolean;
  fileName: string;
  sheet: ScannedSheet | null;
  initialConfirmed: ConfirmedSheet | null;
  thumbnailUrl: string;
  validVariantCodes: string[];
  ambiguousVariantCodes?: string[];
  expectedStudentCodes: string[] | null;
  gradingExamTitle?: string;
  examSwitched?: boolean;
  onCancel: () => void;
  onConfirm: (confirmed: ConfirmedSheet) => void;
}

const REASON_LABELS: Record<DoubtReason, string> = {
  faint: "Tô mờ",
  multiple: "Tô nhiều ô",
  erased: "Có vết tẩy",
  missing: "Để trống",
  unaligned: "Lệch ô",
};

const DIGITS = /^\d{1,64}$/;

/** Câu cần giáo viên xem lại: bộ đọc báo không chắc HOẶC câu bỏ trống (tránh đọc sai im lặng). */
export function answerNeedsReview(ans: ScannedSheet["answers"][number]): boolean {
  return ans.uncertain || ans.selected === null;
}

export function ScanReviewModal(props: ScanReviewModalProps) {
  const { sheet, initialConfirmed } = props;
  const [studentCode, setStudentCode] = useState("");
  const [variantCode, setVariantCode] = useState("");
  const [answers, setAnswers] = useState<(AnswerLabel | null)[]>([]);
  const [settled, setSettled] = useState<boolean[]>([]);

  useEffect(() => {
    if (!props.open || !sheet) return;
    if (initialConfirmed) {
      setStudentCode(initialConfirmed.studentCode);
      setVariantCode(initialConfirmed.variantCode);
      setAnswers([...initialConfirmed.answers]);
      setSettled(initialConfirmed.answers.map(() => true));
      return;
    }
    setStudentCode(sheet.studentCode.value ?? "");
    setVariantCode(sheet.variantCode.value ?? "");
    setAnswers(sheet.answers.map((a) => a.selected));
    setSettled(sheet.answers.map((a) => !answerNeedsReview(a)));
  }, [props.open, sheet, initialConfirmed]);

  const uncertainIndexes = useMemo(() => {
    if (!sheet) return [];
    return sheet.answers
      .map((a, idx) => (answerNeedsReview(a) ? idx : -1))
      .filter((idx) => idx >= 0);
  }, [sheet]);

  const unsettledBlankIndexes = useMemo(() => {
    if (!sheet) return [];
    return uncertainIndexes.filter((idx) => {
      const orig = sheet.answers[idx]!;
      // Chỉ tính câu bỏ trống thật (selected === null và bộ đọc KHÔNG gắn cờ uncertain).
      // Các câu tô 2 ô, lệch ô, mờ, có vết tẩy luôn phải chọn tay từng câu.
      return (
        orig.selected === null &&
        !orig.uncertain &&
        answers[idx] === null &&
        !(settled[idx] ?? false)
      );
    });
  }, [sheet, uncertainIndexes, answers, settled]);

  const unresolvedCount = useMemo(
    () => settled.filter((ok) => !ok).length,
    [settled],
  );

  const sbdValid = DIGITS.test(studentCode.trim());
  const variantValid = DIGITS.test(variantCode.trim());
  const variantAmbiguous =
    Boolean(props.ambiguousVariantCodes?.includes(variantCode.trim()));
  const variantKnown =
    !variantAmbiguous &&
    props.validVariantCodes.length > 0 &&
    props.validVariantCodes.includes(variantCode.trim());

  const normalizedSbd = normalizeStudentCode(studentCode);
  const rosterMatched = useMemo(() => {
    if (!props.expectedStudentCodes || props.expectedStudentCodes.length === 0 || !sbdValid) {
      return null;
    }
    const set = new Set(props.expectedStudentCodes.map(normalizeStudentCode));
    return set.has(normalizedSbd);
  }, [props.expectedStudentCodes, normalizedSbd, sbdValid]);

  const canConfirm = Boolean(sheet) && sbdValid && variantValid && variantKnown && unresolvedCount === 0;
  const trimmedVariant = variantCode.trim();
  const variantNotInSelectedExam = Boolean(
    props.gradingExamTitle &&
      variantValid &&
      !variantAmbiguous &&
      props.validVariantCodes.length > 0 &&
      !props.validVariantCodes.includes(trimmedVariant),
  );
  const examWarningText = (() => {
    const parts: string[] = [];
    if (props.examSwitched) {
      parts.push(
        `Đề đã đổi — phiếu này cần xác nhận lại. Nếu bấm xác nhận, phiếu sẽ được chấm theo đề đang chọn: "${props.gradingExamTitle ?? "Chưa chọn đề"}".`,
      );
    }
    if (variantNotInSelectedExam) {
      parts.push(
        `Mã đề ${trimmedVariant} trên phiếu không thuộc đề đang chọn "${props.gradingExamTitle}". Vui lòng kiểm tra lại đề chấm hoặc mã đề trước khi xác nhận.`,
      );
    }
    return parts.join(" ");
  })();

  const pickAnswer = (idx: number, value: AnswerLabel | null) => {
    setAnswers((prev) => {
      const next = [...prev];
      next[idx] = value;
      return next;
    });
    setSettled((prev) => {
      const next = [...prev];
      next[idx] = true;
      return next;
    });
  };

  const confirmAllBlanks = () => {
    if (unsettledBlankIndexes.length === 0) return;
    setSettled((prev) => {
      const next = [...prev];
      for (const idx of unsettledBlankIndexes) {
        next[idx] = true;
      }
      return next;
    });
  };

  const handleConfirm = () => {
    if (!canConfirm) return;
    props.onConfirm({
      studentCode: studentCode.trim(),
      variantCode: variantCode.trim(),
      answers: [...answers],
    });
  };

  return h(
    Modal,
    {
      open: props.open,
      title: `Xác nhận phiếu: ${props.fileName}`,
      onCancel: props.onCancel,
      width: 780,
      footer: [
        h(Button, { key: "cancel", onClick: props.onCancel, style: { minHeight: 44 } }, "Hủy"),
        h(
          Button,
          {
            key: "confirm",
            type: "primary",
            disabled: !canConfirm,
            onClick: handleConfirm,
            style: { minHeight: 44 },
          },
          unresolvedCount > 0
            ? `Còn ${unresolvedCount} câu chưa xác nhận`
            : "Xác nhận phiếu",
        ),
      ],
    },
    !sheet
      ? null
      : h(
          Space,
          { direction: "vertical", size: 16, style: { width: "100%" } },
          props.gradingExamTitle
            ? h(
                "div",
                { "data-testid": "omr-review-grading-exam" },
                h(Alert, {
                  type: "info",
                  showIcon: true,
                  icon: renderIcon("info", { size: 16 }),
                  title: `Đang chấm theo đề: ${props.gradingExamTitle} · Mã đề: ${trimmedVariant || "—"}`,
                }),
              )
            : null,
          examWarningText
            ? h(
                "div",
                { "data-testid": "omr-review-exam-warning" },
                h(Alert, {
                  type: "warning",
                  showIcon: true,
                  icon: renderIcon("warning", { size: 16 }),
                  title: examWarningText,
                }),
              )
            : null,
          sheet.blocked
            ? h(Alert, {
                type: "warning",
                showIcon: true,
                icon: renderIcon("warning", { size: 16 }),
                title: "SBD hoặc mã đề đọc chưa chắc — phiếu đang bị chặn. Vui lòng kiểm tra và xác nhận trước khi chấm.",
              })
            : null,
          h(
            "div",
            { className: "ve-omr-review-top" },
            h(
              "div",
              { className: "ve-omr-review-codes" },
              h(
                "div",
                { className: "ve-omr-field" },
                h(
                  "label",
                  { htmlFor: "ve-omr-sbd-input", className: "ve-omr-label" },
                  "Số báo danh (SBD) ",
                  sheet.studentCode.uncertain
                    ? h(Tag, { color: "warning" }, "Cần xác nhận")
                    : h(Tag, { color: "success" }, "Đọc rõ"),
                ),
                h(Input, {
                  id: "ve-omr-sbd-input",
                  value: studentCode,
                  inputMode: "numeric",
                  placeholder: "Ví dụ: 000123",
                  onChange: (e) => setStudentCode(e.target.value),
                  style: { minHeight: 44 },
                }),
                sbdValid && normalizedSbd !== studentCode.trim()
                  ? h("span", { className: "ve-omr-hint" }, `Chuẩn hóa để khớp: ${normalizedSbd}`)
                  : null,
                rosterMatched === false
                  ? h(
                      "span",
                      { className: "ve-omr-hint is-warn" },
                      `SBD "${studentCode.trim()}" (chuẩn hóa: "${normalizedSbd}") không khớp danh sách đã nhập`,
                    )
                  : rosterMatched === true
                    ? h("span", { className: "ve-omr-hint is-ok" }, "Khớp danh sách SBD")
                    : null,
                !sbdValid && studentCode.trim().length > 0
                  ? h("span", { className: "ve-omr-hint is-warn" }, "SBD chỉ gồm chữ số")
                  : null,
              ),
              h(
                "div",
                { className: "ve-omr-field" },
                h(
                  "label",
                  { htmlFor: "ve-omr-variant-input", className: "ve-omr-label" },
                  "Mã đề ",
                  sheet.variantCode.uncertain
                    ? h(Tag, { color: "warning" }, "Cần xác nhận")
                    : h(Tag, { color: "success" }, "Đọc rõ"),
                ),
                h(Input, {
                  id: "ve-omr-variant-input",
                  value: variantCode,
                  inputMode: "numeric",
                  placeholder: "Ví dụ: 101",
                  onChange: (e) => setVariantCode(e.target.value),
                  style: { minHeight: 44 },
                }),
                props.validVariantCodes.length === 0 && !variantAmbiguous
                  ? h(
                      "span",
                      { className: "ve-omr-hint is-warn" },
                      `Chưa có đề đã trộn nào được lưu. Không tìm thấy đáp án cho mã đề ${variantCode.trim() || "?"} — hãy mở đúng đề đã trộn.`,
                    )
                  : variantAmbiguous
                    ? h(
                        "span",
                        { className: "ve-omr-hint is-warn" },
                        `Mã đề ${variantCode.trim()} có ở nhiều đề đã lưu — hãy chọn đúng đề ở mục "Chấm theo đề" trước khi xác nhận`,
                      )
                    : !variantKnown && variantValid
                      ? h(
                          "span",
                          { className: "ve-omr-hint is-warn" },
                          `Không tìm thấy đáp án cho mã đề ${variantCode.trim()} — hãy mở đúng đề đã trộn (${props.validVariantCodes.join(", ")})`,
                        )
                      : null,
              ),
            ),
            props.thumbnailUrl
              ? h("img", {
                  src: props.thumbnailUrl,
                  alt: `Ảnh xem trước ${props.fileName}`,
                  className: "ve-omr-review-thumb",
                })
              : null,
          ),

          uncertainIndexes.length > 0
            ? h(
                "section",
                { className: "ve-omr-uncertain-section", "aria-label": "Các câu cần xác nhận" },
                h(
                  "div",
                  { style: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 8 } },
                  h("h3", { className: "ve-omr-subtitle", style: { margin: 0 } }, `Câu cần xác nhận (${uncertainIndexes.length})`),
                  unsettledBlankIndexes.length > 0
                    ? h(
                        Button,
                        {
                          size: "small",
                          "data-testid": "omr-confirm-all-blanks",
                          onClick: confirmAllBlanks,
                          style: { minHeight: 44 },
                        },
                        `Xác nhận tất cả câu trống (${unsettledBlankIndexes.length})`,
                      )
                    : null,
                ),
                uncertainIndexes.map((idx) => {
                  const ans = sheet.answers[idx]!;
                  const picked = answers[idx] ?? null;
                  const isSettled = settled[idx] ?? false;
                  const reasonText = ans.reason
                    ? REASON_LABELS[ans.reason]
                    : ans.selected === null
                      ? "Bỏ trống — cần xác nhận"
                      : "Không chắc";
                  return h(
                    "div",
                    {
                      key: ans.position,
                      className: `ve-omr-uncertain-row${isSettled ? " is-settled" : ""}`,
                      "data-testid": `omr-uncertain-q-${ans.position}`,
                    },
                    h(
                      "div",
                      { className: "ve-omr-uncertain-head" },
                      h("strong", null, `Câu ${ans.position}`),
                      h(Tag, { color: isSettled ? "success" : "warning" }, isSettled ? "Đã chọn" : reasonText),
                    ),
                    h(
                      "div",
                      { className: "ve-omr-fill-bars", "aria-label": "Độ đậm các ô" },
                      ANSWER_LABELS.map((label, k) => {
                        const pct = Math.round(Math.max(0, Math.min(1, ans.fills[k] ?? 0)) * 100);
                        return h(
                          "div",
                          { key: label, className: "ve-omr-fill-bar-item" },
                          h("span", null, `${label} ${pct}%`),
                          h(
                            "div",
                            { className: "ve-omr-fill-track" },
                            h("div", { className: "ve-omr-fill-value", style: { width: `${pct}%` } }),
                          ),
                        );
                      }),
                    ),
                    h(
                      "div",
                      { className: "ve-omr-choice-group", role: "group", "aria-label": `Chọn đáp án câu ${ans.position}` },
                      ANSWER_LABELS.map((label) =>
                        h(
                          Button,
                          {
                            key: label,
                            type: isSettled && picked === label ? "primary" : "default",
                            onClick: () => pickAnswer(idx, label),
                            style: { minHeight: 44, minWidth: 48 },
                          },
                          label,
                        ),
                      ),
                      h(
                        Button,
                        {
                          type: isSettled && picked === null ? "primary" : "default",
                          onClick: () => pickAnswer(idx, null),
                          style: { minHeight: 44 },
                        },
                        "Bỏ trống",
                      ),
                    ),
                  );
                }),
              )
            : null,

          h(
            "section",
            { className: "ve-omr-all-answers", "aria-label": "Toàn bộ đáp án" },
            h("h3", { className: "ve-omr-subtitle" }, `Tất cả đáp án (${sheet.questionCount} câu)`),
            h(
              "div",
              { className: "ve-omr-answer-grid" },
              sheet.answers.map((ans, idx) => {
                const val = answers[idx] ?? null;
                const isSettled = settled[idx] ?? false;
                return h(
                  "div",
                  {
                    key: ans.position,
                    className: `ve-omr-answer-cell${!isSettled ? " is-uncertain" : ""}`,
                  },
                  h("span", { className: "ve-omr-q-num" }, `${ans.position}.`),
                  h("strong", null, isSettled ? (val ?? "—") : "?"),
                );
              }),
            ),
          ),
        ),
  );
}
