import { createElement as h, useEffect, useState } from "react";
import { Alert, Button, Input, InputNumber, Modal, Radio, Select, Space, Tag } from "antd";
import type { ConfirmedExamSheet } from "@vietexam/core/omr/grade";
import type { AnswerLabel, ScannedExamSheet, TrueFalse } from "@vietexam/core/omr/types";
import {
  STATEMENT_LABELS,
  examDoubtReasonLabel,
  getExamTemplate,
  validateShortAnswer,
} from "./paperExamValidation";

export interface PaperExamReviewModalProps {
  open: boolean;
  fileName: string;
  templateId: number;
  sheet: ScannedExamSheet | null;
  thumbnailUrl: string;
  validVariantCodes: string[];
  onCancel: () => void;
  onConfirm: (confirmed: ConfirmedExamSheet) => void;
}

const ANSWER_OPTIONS: AnswerLabel[] = ["A", "B", "C", "D"];

export function PaperExamReviewModal(props: PaperExamReviewModalProps) {
  const template = getExamTemplate(props.templateId);
  const [studentCode, setStudentCode] = useState("");
  const [variantCode, setVariantCode] = useState("");
  const [part1, setPart1] = useState<(AnswerLabel | null)[]>([]);
  const [part2, setPart2] = useState<(TrueFalse | null)[][]>([]);
  const [part3, setPart3] = useState<string[]>([]);
  const [essayPoints, setEssayPoints] = useState<number | null>(null);
  const [showAllQuestions, setShowAllQuestions] = useState(false);

  useEffect(() => {
    if (!props.open || !props.sheet) return;
    setStudentCode(props.sheet.studentCode.value ?? "");
    setVariantCode(props.sheet.variantCode.value ?? "");
    setPart1(props.sheet.part1.map((q) => q.value));
    setPart2(props.sheet.part2.map((q) => q.statements.map((s) => s.value)));
    setPart3(props.sheet.part3.map((q) => q.value ?? ""));
    setEssayPoints(props.sheet.essay?.points100 !== null && props.sheet.essay?.points100 !== undefined
      ? props.sheet.essay.points100 / 100
      : null);
    setShowAllQuestions(false);
  }, [props.open, props.sheet]);

  if (!props.sheet || !template) return null;

  const sbdClean = studentCode.trim();
  const varClean = variantCode.trim();
  const sbdOk = /^\d{6}$/.test(sbdClean);
  const varFormatOk = /^\d{3}$/.test(varClean);
  const varHasKey = props.validVariantCodes.includes(varClean);

  const part3Errors: string[] = [];
  const normalizedPart3: (string | null)[] = part3.map((raw, i) => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const check = validateShortAnswer(trimmed, props.templateId);
    if (!check.ok) {
      part3Errors.push(`Phần III câu ${i + 1}: ${check.reason}`);
      return null;
    }
    return check.normalized;
  });

  const essayInvalid =
    template.essay &&
    essayPoints !== null &&
    (typeof essayPoints !== "number" ||
      !Number.isFinite(essayPoints) ||
      essayPoints < 0 ||
      essayPoints > 3 ||
      Math.round(essayPoints * 100) % 25 !== 0);

  const uncertainPart1 = props.sheet.part1
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.uncertain);
  const uncertainPart2 = props.sheet.part2
    .flatMap((q, qi) =>
      q.statements
        .map((st, si) => ({ qPos: q.position, qi, si, st }))
        .filter(({ st }) => st.uncertain),
    );
  const uncertainPart3 = props.sheet.part3
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.uncertain);
  const uncertainEssay = Boolean(props.sheet.essay?.uncertain);

  const totalUncertain =
    uncertainPart1.length + uncertainPart2.length + uncertainPart3.length + (uncertainEssay ? 1 : 0);

  const blockers: string[] = [];
  if (!sbdOk) blockers.push("SBD phải gồm đúng 6 chữ số.");
  if (!varFormatOk) blockers.push("Mã đề phải gồm đúng 3 chữ số.");
  else if (!varHasKey) blockers.push(`Mã đề ${varClean} chưa có đáp án trong đề này.`);
  if (essayInvalid) blockers.push("Điểm tự luận phải từ 0 đến 3, bước 0.25.");
  blockers.push(...part3Errors);

  const handleConfirm = () => {
    if (blockers.length > 0) return;
    const essayPoints100 =
      template.essay && essayPoints !== null ? Math.round(essayPoints * 100) : null;
    props.onConfirm({
      studentCode: sbdClean,
      variantCode: varClean,
      part1,
      part2,
      part3: normalizedPart3,
      essayPoints100,
    });
  };

  return h(
    Modal,
    {
      open: props.open,
      title: `Xác nhận phiếu: ${props.fileName}`,
      onCancel: props.onCancel,
      width: 760,
      footer: [
        h(Button, { key: "cancel", onClick: props.onCancel, style: { minHeight: 44 } }, "Hủy"),
        h(
          Button,
          {
            key: "confirm",
            type: "primary",
            disabled: blockers.length > 0,
            onClick: handleConfirm,
            style: { minHeight: 44 },
            "data-testid": "paper-review-confirm-btn",
          },
          "Xác nhận & chấm điểm",
        ),
      ],
    },
    h(
      Space,
      { direction: "vertical", size: 12, style: { width: "100%" } },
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
              { htmlFor: "paper-review-sbd", className: "ve-omr-label" },
              "SBD (6 chữ số) ",
              props.sheet.studentCode.uncertain ? h(Tag, { color: "orange" }, "Cần kiểm tra") : null,
            ),
            h(Input, {
              id: "paper-review-sbd",
              value: studentCode,
              maxLength: 6,
              placeholder: "Ví dụ: 001209",
              onChange: (e) => setStudentCode(e.target.value.replace(/\D/g, "").slice(0, 6)),
              status: sbdOk ? undefined : "error",
              style: { minHeight: 44 },
              "data-testid": "paper-review-sbd",
            }),
          ),
          h(
            "div",
            { className: "ve-omr-field" },
            h(
              "label",
              { htmlFor: "paper-review-variant", className: "ve-omr-label" },
              "Mã đề (3 chữ số) ",
              props.sheet.variantCode.uncertain ? h(Tag, { color: "orange" }, "Cần kiểm tra") : null,
            ),
            h(Select, {
              id: "paper-review-variant",
              mode: undefined,
              showSearch: true,
              value: varClean || undefined,
              placeholder: "Chọn mã đề",
              options: props.validVariantCodes.map((c) => ({ value: c, label: c })),
              onChange: (val) => setVariantCode(String(val)),
              status: varFormatOk && varHasKey ? undefined : "error",
              style: { width: "100%", minHeight: 44 },
            }),
            !varFormatOk || !varHasKey
              ? h(Input, {
                  value: variantCode,
                  maxLength: 3,
                  placeholder: "Hoặc nhập 3 chữ số",
                  onChange: (e) => setVariantCode(e.target.value.replace(/\D/g, "").slice(0, 3)),
                  style: { marginTop: 6, minHeight: 40 },
                  "aria-label": "Nhập mã đề 3 chữ số",
                })
              : null,
          ),
        ),
        props.thumbnailUrl
          ? h("img", {
              src: props.thumbnailUrl,
              alt: `Ảnh xem trước phiếu ${props.fileName}`,
              className: "ve-omr-review-thumb",
            })
          : null,
      ),

      blockers.length > 0
        ? h(Alert, {
            type: "error",
            showIcon: true,
            title: "Chưa thể chấm phiếu này",
            description: h(
              "ul",
              { style: { margin: "4px 0 0", paddingLeft: 18 } },
              ...blockers.map((msg, i) => h("li", { key: i }, msg)),
            ),
          })
        : null,

      template.essay
        ? h(
            "div",
            {
              className: "ve-omr-uncertain-row",
              style: { borderColor: uncertainEssay ? "#d97706" : undefined },
              "data-testid": "paper-review-essay",
            },
            h(
              "div",
              { className: "ve-omr-uncertain-head" },
              h(
                "label",
                { htmlFor: "paper-review-essay-score", className: "ve-omr-label" },
                "Điểm tự luận (0 – 3, bước 0.25)",
              ),
              uncertainEssay
                ? h(Tag, { color: "orange" }, examDoubtReasonLabel(props.sheet.essay?.reason))
                : h(Tag, { color: "green" }, "Đã đọc"),
            ),
            h(InputNumber, {
              id: "paper-review-essay-score",
              min: 0,
              max: 3,
              step: 0.25,
              value: essayPoints,
              placeholder: "Để trống = 0 điểm",
              onChange: (val) => setEssayPoints(typeof val === "number" ? val : null),
              style: { width: 180, minHeight: 44 },
            }),
          )
        : null,

      totalUncertain > 0
        ? h(Alert, {
            type: "warning",
            showIcon: true,
            title: `Có ${totalUncertain} mục nghi ngờ cần bạn xác nhận bên dưới trước khi chấm.`,
          })
        : h(Alert, {
            type: "success",
            showIcon: true,
            title: "Các ô đều đọc rõ. Hãy kiểm tra lại SBD, mã đề (và điểm tự luận nếu có) rồi bấm xác nhận.",
          }),

      // Các mục nghi ngờ Phần I
      ...uncertainPart1.map(({ item, idx }) =>
        h(
          "div",
          { key: `up1-${idx}`, className: "ve-omr-uncertain-row", "data-testid": `paper-uncertain-p1-${item.position}` },
          h(
            "div",
            { className: "ve-omr-uncertain-head" },
            h("strong", null, `Phần I · Câu ${item.position}`),
            h(Tag, { color: "orange" }, examDoubtReasonLabel(item.reason)),
          ),
          h(
            Radio.Group,
            {
              value: part1[idx] ?? "__blank__",
              onChange: (e) => {
                const v = e.target.value;
                setPart1((prev) => prev.map((cur, i) => (i === idx ? (v === "__blank__" ? null : (v as AnswerLabel)) : cur)));
              },
              optionType: "button",
              buttonStyle: "solid",
            },
            ...ANSWER_OPTIONS.map((lbl) => h(Radio.Button, { key: lbl, value: lbl }, lbl)),
            h(Radio.Button, { value: "__blank__" }, "Bỏ trống"),
          ),
        ),
      ),

      // Các mục nghi ngờ Phần II
      ...uncertainPart2.map(({ qPos, qi, si, st }) =>
        h(
          "div",
          {
            key: `up2-${qi}-${si}`,
            className: "ve-omr-uncertain-row",
            "data-testid": `paper-uncertain-p2-${qPos}-${STATEMENT_LABELS[si]}`,
          },
          h(
            "div",
            { className: "ve-omr-uncertain-head" },
            h("strong", null, `Phần II · Câu ${qPos} ý ${STATEMENT_LABELS[si]}`),
            h(Tag, { color: "orange" }, examDoubtReasonLabel(st.reason)),
          ),
          h(
            Radio.Group,
            {
              value: part2[qi]?.[si] ?? "__blank__",
              onChange: (e) => {
                const v = e.target.value;
                const nextVal = v === "__blank__" ? null : (v as TrueFalse);
                setPart2((prev) => prev.map((row, ri) => (ri === qi ? row.map((c, ci) => (ci === si ? nextVal : c)) : row)));
              },
              optionType: "button",
              buttonStyle: "solid",
            },
            h(Radio.Button, { value: "D" }, "Đúng (Đ)"),
            h(Radio.Button, { value: "S" }, "Sai (S)"),
            h(Radio.Button, { value: "__blank__" }, "Bỏ trống"),
          ),
        ),
      ),

      // Các mục nghi ngờ Phần III
      ...uncertainPart3.map(({ item, idx }) =>
        h(
          "div",
          { key: `up3-${idx}`, className: "ve-omr-uncertain-row", "data-testid": `paper-uncertain-p3-${item.position}` },
          h(
            "div",
            { className: "ve-omr-uncertain-head" },
            h("strong", null, `Phần III · Câu ${item.position}`),
            h(Tag, { color: "orange" }, examDoubtReasonLabel(item.reason)),
          ),
          h(Input, {
            value: part3[idx] ?? "",
            placeholder: "Ví dụ: -1,5 hoặc để trống",
            onChange: (e) => setPart3((prev) => prev.map((c, i) => (i === idx ? e.target.value : c))),
            style: { maxWidth: 200, minHeight: 40 },
            "aria-label": `Phần III câu ${item.position}`,
          }),
        ),
      ),

      h(
        Button,
        {
          type: "link",
          onClick: () => setShowAllQuestions((v) => !v),
          style: { paddingLeft: 0 },
        },
        showAllQuestions ? "Ẩn danh sách toàn bộ câu" : "Xem / sửa toàn bộ câu đã đọc",
      ),

      showAllQuestions
        ? h(
            Space,
            { direction: "vertical", size: 10, style: { width: "100%" } },
            template.part1 > 0
              ? h(
                  "div",
                  null,
                  h("strong", null, `Phần I (${template.part1} câu)`),
                  h(
                    "div",
                    { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 6, marginTop: 6 } },
                    ...part1.map((val, idx) =>
                      h(
                        "div",
                        { key: idx, style: { display: "flex", alignItems: "center", gap: 6 } },
                        h("span", { style: { minWidth: 32, fontSize: 13 } }, `C${idx + 1}:`),
                        h(Select, {
                          size: "small",
                          value: val ?? "__blank__",
                          onChange: (val) => {
                            const v = String(val);
                            setPart1((prev) => prev.map((c, i) => (i === idx ? (v === "__blank__" ? null : (v as AnswerLabel)) : c)));
                          },
                          options: [
                            ...ANSWER_OPTIONS.map((a) => ({ value: a, label: a })),
                            { value: "__blank__", label: "Trống" },
                          ],
                          style: { width: 82 },
                          "aria-label": `Phần I câu ${idx + 1}`,
                        }),
                      ),
                    ),
                  ),
                )
              : null,
            template.part2 > 0
              ? h(
                  "div",
                  null,
                  h("strong", null, `Phần II (${template.part2} câu)`),
                  ...part2.map((row, qi) =>
                    h(
                      "div",
                      { key: qi, style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 6 } },
                      h("span", { style: { minWidth: 52, fontSize: 13, fontWeight: 600 } }, `Câu ${qi + 1}:`),
                      ...row.map((val, si) =>
                        h(Select, {
                          key: si,
                          size: "small",
                          value: val ?? "__blank__",
                          onChange: (val) => {
                            const v = String(val);
                            const next = v === "__blank__" ? null : (v as TrueFalse);
                            setPart2((prev) => prev.map((r, ri) => (ri === qi ? r.map((c, ci) => (ci === si ? next : c)) : r)));
                          },
                          options: [
                            { value: "D", label: `${STATEMENT_LABELS[si]}: Đ` },
                            { value: "S", label: `${STATEMENT_LABELS[si]}: S` },
                            { value: "__blank__", label: `${STATEMENT_LABELS[si]}: —` },
                          ],
                          style: { width: 78 },
                          "aria-label": `Phần II câu ${qi + 1} ý ${STATEMENT_LABELS[si]}`,
                        }),
                      ),
                    ),
                  ),
                )
              : null,
            template.part3 > 0
              ? h(
                  "div",
                  null,
                  h("strong", null, `Phần III (${template.part3} câu)`),
                  h(
                    "div",
                    { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 6, marginTop: 6 } },
                    ...part3.map((val, idx) =>
                      h(
                        "div",
                        { key: idx, style: { display: "flex", alignItems: "center", gap: 6 } },
                        h("span", { style: { minWidth: 32, fontSize: 13 } }, `C${idx + 1}:`),
                        h(Input, {
                          size: "small",
                          value: val,
                          onChange: (e) => setPart3((prev) => prev.map((c, i) => (i === idx ? e.target.value : c))),
                          style: { width: 92 },
                          "aria-label": `Phần III câu ${idx + 1}`,
                        }),
                      ),
                    ),
                  ),
                )
              : null,
          )
        : null,
    ),
  );
}
