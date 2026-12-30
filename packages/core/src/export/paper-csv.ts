// Score list of a paper exam. No BOM here: the screen adds it when it saves the file.

import type { ExamScore } from "../omr/grade";
import { toCsv } from "./csv";

const HEADER = ["SBD", "Mã đề", "Phần I", "Phần II", "Phần III", "Tự luận", "Tổng"];

export function paperScoresCsv(rows: readonly { studentCode: string; variantCode: string; score: ExamScore }[]): string {
  return toCsv([
    HEADER,
    ...rows.map(({ studentCode, variantCode, score }) => [
      studentCode,
      variantCode,
      ...[score.part1, score.part2, score.part3, score.essay, score.total].map((points) => String(points / 100)),
    ]),
  ]);
}
