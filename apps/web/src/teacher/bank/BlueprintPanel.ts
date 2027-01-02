import { createElement as h, useMemo, useState } from "react";
import { Alert, Button, Collapse, InputNumber, Space, Tag, Typography } from "antd";
import type { BlueprintCell, Level, Question, QuestionId } from "@vietexam/core/schema";
import { drawByBlueprint, type Shortfall } from "../coreAdapter";
import type { StoredExam } from "../storage";
import { toUserMessage } from "../userError";
import { renderIcon } from "../icons";
import { formatLevelLabel } from "./levels";

const LEVELS: readonly { key: Level | undefined; label: string }[] = [
  { key: "nhan_biet", label: "Nhận biết" },
  { key: "thong_hieu", label: "Thông hiểu" },
  { key: "van_dung", label: "Vận dụng" },
  { key: undefined, label: "Chưa gán" },
];

function cellKey(chapter: string | undefined, level: Level | undefined): string {
  return JSON.stringify([chapter ?? null, level ?? null]);
}

function describeShortfall(s: Shortfall): string {
  const chapterLabel = s.chapter ? `Chương "${s.chapter}"` : "Chưa gán chương";
  const levelLabel = formatLevelLabel(s.level);
  const missing = s.requested - s.available;
  return `${chapterLabel} · ${levelLabel}: cần ${s.requested} câu, hiện chỉ có ${s.available} câu (thiếu ${missing} câu)`;
}

export interface BlueprintPanelProps {
  questions: Question[];
  seed: string;
  exams: StoredExam[];
  onApplyDraw: (questionIds: QuestionId[], blueprint: BlueprintCell[]) => void;
  onLoadExam: (exam: StoredExam) => void;
  onDeleteExam: (examId: string) => Promise<void>;
}

export function BlueprintPanel(props: BlueprintPanelProps) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [shortfalls, setShortfalls] = useState<Shortfall[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const { chapters, availableMap } = useMemo(() => {
    const chSet = new Set<string | undefined>();
    const map = new Map<string, number>();
    for (const q of props.questions) {
      if (q.type !== "single") continue;
      chSet.add(q.chapter || undefined);
      const key = cellKey(q.chapter || undefined, q.level);
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    const list = Array.from(chSet).sort((a, b) => {
      if (a === undefined) return 1;
      if (b === undefined) return -1;
      return a.localeCompare(b, "vi");
    });
    return { chapters: list, availableMap: map };
  }, [props.questions]);

  const handleDraw = () => {
    setError(null);
    setSuccess(null);
    setShortfalls([]);
    const cells: BlueprintCell[] = [];
    for (const chapter of chapters) {
      for (const lvl of LEVELS) {
        const key = cellKey(chapter, lvl.key);
        const count = counts[key] ?? 0;
        if (count > 0) {
          cells.push({
            ...(chapter ? { chapter } : {}),
            ...(lvl.key ? { level: lvl.key } : {}),
            count,
          });
        }
      }
    }
    if (cells.length === 0) {
      setError("Thầy cô hãy nhập số câu lớn hơn 0 cho ít nhất một ô trong ma trận");
      return;
    }
    try {
      const result = drawByBlueprint(props.questions, cells, props.seed);
      if (!result.ok) {
        setShortfalls(result.shortfalls);
        return;
      }
      props.onApplyDraw(result.question_ids, cells);
      setSuccess(`Đã rút ngẫu nhiên ${result.question_ids.length} câu theo ma trận và chọn sẵn để trộn đề`);
    } catch (err) {
      setError(toUserMessage(err, "rut-ma-tran"));
    }
  };

  return h(
    "div",
    { style: { marginBottom: 16 } },
    h(Collapse, {
      items: [
        {
          key: "blueprint",
          label: "Tạo đề theo ma trận (Chương × Mức độ)",
          children: h(
            "div",
            { "data-testid": "blueprint-panel" },
            error ? h(Alert, { type: "error", showIcon: true, icon: renderIcon("close-circle", { size: 16 }), title: error, style: { marginBottom: 12 } }) : null,
            success ? h(Alert, { type: "success", showIcon: true, icon: renderIcon("check-circle", { size: 16 }), title: success, style: { marginBottom: 12 } }) : null,
            shortfalls.length > 0
              ? h(Alert, {
                  type: "warning",
                  showIcon: true,
                  icon: renderIcon("warning", { size: 16 }),
                  title: "Chưa đủ câu hỏi theo ma trận yêu cầu",
                  description: h(
                    "ul",
                    { style: { margin: "4px 0 0", paddingLeft: 20 } },
                    shortfalls.map((s, idx) => h("li", { key: idx }, describeShortfall(s))),
                  ),
                  style: { marginBottom: 12 },
                })
              : null,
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
                    h("th", null, "Chương"),
                    LEVELS.map((l) => h("th", { key: l.label }, l.label)),
                  ),
                ),
                h(
                  "tbody",
                  null,
                  chapters.map((chapter) =>
                    h(
                      "tr",
                      { key: chapter ?? "__none__" },
                      h("td", null, chapter ?? "Chưa gán chương"),
                      LEVELS.map((lvl) => {
                        const key = cellKey(chapter, lvl.key);
                        const avail = availableMap.get(key) ?? 0;
                        return h(
                          "td",
                          { key: lvl.label },
                          h(
                            Space,
                            { size: 8 },
                            h(InputNumber, {
                              size: "small",
                              controls: false,
                              min: 0,
                              max: 99,
                              value: counts[key] ?? 0,
                              "aria-label": `${chapter ?? "Chưa gán chương"} - ${lvl.label}`,
                              style: { width: 64 },
                              onChange: (val) =>
                                setCounts((prev) => ({
                                  ...prev,
                                  [key]: typeof val === "number" ? Math.max(0, Math.floor(val)) : 0,
                                })),
                            }),
                            h(Typography.Text, { type: "secondary", style: { fontSize: 12 } }, `/ ${avail}`),
                          ),
                        );
                      }),
                    ),
                  ),
                ),
              ),
            ),
            h(
              "div",
              { style: { marginTop: 12 } },
              h(Button, { type: "primary", onClick: handleDraw }, "Rút câu theo ma trận"),
            ),
          ),
        },
        ...(props.exams.length > 0
          ? [
              {
                key: "saved-exams",
                label: `Đề đã tạo trong kho (${props.exams.length})`,
                children: h(
                  "div",
                  { className: "table-wrap", "data-testid": "saved-exams-list" },
                  h(
                    "table",
                    { className: "data-table" },
                    h(
                      "thead",
                      null,
                      h("tr", null, h("th", null, "Tên đề"), h("th", null, "Số mã đề"), h("th", null, "Thao tác")),
                    ),
                    h(
                      "tbody",
                      null,
                      props.exams.map((exam) =>
                        h(
                          "tr",
                          { key: exam.id },
                          h("td", null, exam.title, exam.blueprint ? h(Tag, { color: "cyan", style: { marginLeft: 8 } }, "Ma trận") : null),
                          h("td", null, String(exam.variants.length)),
                          h(
                            "td",
                            null,
                            h(
                              Space,
                              { size: 8 },
                              h(Button, { size: "small", onClick: () => props.onLoadExam(exam) }, "Mở lại"),
                              h(Button, { size: "small", danger: true, onClick: () => void props.onDeleteExam(exam.id) }, "Xóa"),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              },
            ]
          : []),
      ],
    }),
  );
}
