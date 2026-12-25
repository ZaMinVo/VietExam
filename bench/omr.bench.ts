// Chấm phiếu giấy bằng camera. Ảnh là ảnh GIẢ LẬP, không thay cho phiếu in thật.
import { performance } from "node:perf_hooks";
import { it } from "vitest";
import { sheetLayout } from "../packages/core/src/omr/layout";
import { readSheet } from "../packages/core/src/omr/read";
import { filledSheet, photograph, type Shot } from "../packages/core/src/omr/synth.testutil";
import type { AnswerLabel } from "../packages/core/src/omr/types";
import { pct, record } from "./record";

const F = "4. Chấm phiếu bằng camera (ảnh giả lập)";
const SHEETS = 6;

type Kind = "solid" | "faint" | "cross" | "erased" | "double" | "blank";
const NORMAL: [string, Shot][] = [
  ["chụp thẳng", {}],
  ["nghiêng 20°", { pitch: 15, yaw: -15, rotate: 8 }],
  ["thiếu sáng", { brightness: 0.4 }],
  ["sáng không đều", { shade: 0.5 }],
  ["hơi mờ và nhiễu", { blur: 1.2, noise: 8 }],
  ["xoay ngang", { rotate: 90, width: 1600, height: 1600 }],
];
const HARD: [string, Shot][] = [
  ["rất tối", { brightness: 0.18, noise: 10 }],
  ["mờ nặng", { blur: 3.5 }],
  ["nghiêng 35°", { pitch: 35, yaw: 20 }],
  ["giấy cong", { curl: 5 }],
  ["nhỏ trong khung", { fill: 0.45 }],
  ["ảnh độ phân giải thấp", { width: 600, height: 800 }],
];

function run(label: string, conditions: [string, Shot][], required: boolean) {
  let photos = 0, rejected = 0, cells = 0, auto = 0, asked = 0, silent = 0, codeSilent = 0, ms = 0, clear = 0, clearAuto = 0;
  const perCondition: string[] = [];
  for (const [name, shot] of conditions) {
    let bad = 0;
    for (let s = 0; s < SHEETS; s++) {
      const marks = filledSheet(`${name}-${s}`);
      const truth = new Map<number, AnswerLabel | null | "nhiều">();
      const plain = new Set<number>(); // tô đậm hoặc bỏ trống: máy phải tự đọc được
      for (let q = 1; q <= 50; q++) {
        const a = Object.keys(marks.answers[q]!)[0] as AnswerLabel;
        const other = a === "A" ? "B" : "A";
        const kind: Kind = q % 25 === 0 ? "double" : q % 17 === 0 ? "blank" : q % 13 === 0 ? "erased" : q % 11 === 0 ? "cross" : q % 7 === 0 ? "faint" : "solid";
        if (kind === "faint") marks.answers[q] = { [a]: { gray: 160 } };
        if (kind === "cross") marks.answers[q] = { [a]: { gray: 40, shape: "cross" } };
        if (kind === "erased") marks.answers[q] = { [a]: { gray: 40 }, [other]: { gray: 185 } };
        if (kind === "double") marks.answers[q] = { [a]: { gray: 40 }, [other]: { gray: 40 } };
        if (kind === "blank") marks.answers[q] = {};
        if (kind === "solid" || kind === "blank") plain.add(q);
        truth.set(q, kind === "blank" ? null : kind === "double" ? "nhiều" : a);
      }
      const image = photograph(marks, shot);
      const started = performance.now();
      const result = readSheet(image);
      ms += performance.now() - started;
      photos++;
      if (!result.ok) {
        rejected++;
        bad++;
        continue;
      }
      const sheet = result.sheet;
      if (!sheet.studentCode.uncertain && sheet.studentCode.value !== marks.studentCode) codeSilent++;
      if (!sheet.variantCode.uncertain && sheet.variantCode.value !== marks.variantCode) codeSilent++;
      for (const answer of sheet.answers) {
        cells++;
        if (plain.has(answer.position)) {
          clear++;
          if (!answer.uncertain && answer.selected === truth.get(answer.position)) clearAuto++;
        }
        if (answer.uncertain) asked++;
        else if (answer.selected === truth.get(answer.position)) auto++;
        else silent++;
      }
    }
    if (bad) perCondition.push(`${name} ${bad}/${SHEETS}`);
  }
  record({ feature: F, name: `${label}: ảnh bị từ chối (yêu cầu chụp lại)`, value: `${rejected}/${photos}${perCondition.length ? ` — ${perCondition.join(", ")}` : ""}`, ...(required ? { target: "≤ 5%", pass: rejected / photos <= 0.05 } : {}) });
  record({ feature: F, name: `${label}: ô rõ (tô đậm, bỏ trống) tự chấm đúng`, value: pct(clearAuto, clear), ...(required ? { target: "≥ 98%", pass: clearAuto / clear >= 0.98 } : {}) });
  record({ feature: F, name: `${label}: toàn bộ ô tự chấm đúng (36% ô cố ý tô mơ hồ)`, value: pct(auto, cells) });
  record({ feature: F, name: `${label}: ô hỏi lại giáo viên`, value: pct(asked, cells) });
  record({ feature: F, name: `${label}: ô chấm SAI mà không hỏi`, value: `${silent}/${cells}`, target: "0", pass: silent === 0 });
  record({ feature: F, name: `${label}: SBD/mã đề sai mà không hỏi`, value: `${codeSilent}`, target: "0", pass: codeSilent === 0 });
  return ms / photos;
}

it("Điều kiện thường và điều kiện khó", () => {
  const ms = run("Thường", NORMAL, true);
  run("Khó", HARD, false);
  record({ feature: F, name: "Thời gian đọc 1 phiếu 50 câu (máy này, Node)", value: `${ms.toFixed(0)} ms`, target: "≤ 1500 ms", pass: ms <= 1500 });
});

it("Mọi số câu 1–50 đều có layout", () => {
  let failed = 0;
  for (let n = 1; n <= 50; n++) if (sheetLayout(n).answers.length !== n) failed++;
  record({ feature: F, name: "Số câu không tạo được phiếu (1–50)", value: `${failed}`, target: "0", pass: failed === 0 });
});
