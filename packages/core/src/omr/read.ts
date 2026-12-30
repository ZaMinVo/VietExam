// Reads one photographed answer sheet (ADR 0006). The rule everything here follows: when the
// picture leaves any doubt, say so; a teacher can settle a flag but never sees a silent mistake.

import { solveHomography } from "./homography";
import { denoise, findSquares, toGray, type Blob, type Gray } from "./image";
import {
  ANSWER_LABELS,
  EXAM_CHECK_MARKS,
  EXAM_TEMPLATE_IDS,
  MAX_SHEET_QUESTIONS,
  examSheetLayout,
  layoutCodeBits,
  sheetLayout,
} from "./layout";
import type {
  AnswerRead,
  CodeRead,
  DigitRead,
  DoubtReason,
  ExamDoubtReason,
  ExamItem,
  ExamSheetLayout,
  ImageLike,
  Point,
  ReadErrorCode,
  ReadResult,
  ScannedExamSheet,
  SheetLayout,
  SquareMark,
} from "./types";

const MIN_SIDE = 300;
const MAX_PIXELS = 50_000_000;
/** Fill darkness, 0 paper to 1 the black of the markers. Between the two a teacher decides. */
export const EMPTY_BELOW = 0.09;
export const FULL_FROM = 0.45;
/** Share of a bubble's inside that must be dark: a cross or half fill is not a full mark. */
export const FULL_COVERAGE = 0.8;

/** Ink too light or too small to count as a mark: this dark, on this many samples inside a bubble. */
const INK_FROM = 0.16;
const INK_SAMPLES = 5;
/** The clear paper between a bubble and its neighbours, mm beyond the printed radius. */
const AROUND = [0.6, 0.75, 0.9, 1.05];
/** From this gap on, look sideways only: above and below, the next bubble is this close. */
const SIDEWAYS_FROM = 0.85;
/** Where a filled bubble must be clean: a neat fill never reaches this far. */
const SPILL_AT = 0.55;
/** Directions (of 32) with ink there before an unfilled bubble counts as marked around. */
const AROUND_MARKED = 3;
/** Directions with solid dark there before a filled bubble is a stain or something lying on it. */
const SPILLED = 14;
/** An outline this much heavier than its neighbours' is what is left of a mark washed out by glare. */
const HEAVY_OUTLINE = 1.2;
/** Templates 51–57: a washed-out fill in a compressed Đ/S photo comes out only 1.15 times heavier. */
const EXAM_HEAVY_OUTLINE = 1.12;
/** An inside this much darker than its neighbours' holds a thin line, even one no single sample shows. */
export const INSIDE_INK = 0.03;

/** Largest marker over smallest: perspective makes the far ones smaller. */
const MAX_MARKER_SPREAD = 4;

/** A bend that moves a check mark further than this cannot be followed safely. */
const MAX_BEND_MM = 6.5;

const MESSAGES: Record<ReadErrorCode, string> = {
  BAD_IMAGE: "Ảnh không đọc được hoặc quá nhỏ. Hãy chụp lại.",
  MARKERS_NOT_FOUND:
    "Không thấy đủ 4 ô vuông đen ở góc phiếu VietExam. Chụp lại sao cho cả tờ nằm phẳng trong ảnh, đủ sáng và không bị che.",
  SHEET_NOT_FLAT: "Phiếu bị cong, nhàu hoặc có chỗ bị che. Vuốt phẳng tờ phiếu, bỏ vật che rồi chụp lại.",
  MULTIPLE_SHEETS: "Ảnh có nhiều hơn một phiếu. Mỗi lần chụp đúng một phiếu.",
  WRONG_SHEET: "Đây là phiếu THPT hoặc kiểm tra định kỳ. Hãy chấm ở đề phiếu giấy đúng mẫu.",
};
const NOT_AN_EXAM_SHEET = "Đây là phiếu 1–50 câu, không phải phiếu THPT hoặc kiểm tra định kỳ. Hãy chấm ở đề trắc nghiệm thường.";

type Failure = { ok: false; error: { code: ReadErrorCode; message: string } };
export type ExamReadResult = { ok: true; sheet: ScannedExamSheet } | Failure;
const fail = (code: ReadErrorCode, message = MESSAGES[code]): Failure => ({ ok: false, error: { code, message } });

/** Grey level at a point of the sheet, given in mm. */
type Sampler = (x: number, y: number) => number;

function sampler(gray: Gray, h: readonly number[]): Sampler {
  const { width, height, data } = gray;
  return (x, y) => {
    const w = h[6]! * x + h[7]! * y + 1;
    const u = Math.min(width - 1.001, Math.max(0, (h[0]! * x + h[1]! * y + h[2]!) / w - 0.5));
    const v = Math.min(height - 1.001, Math.max(0, (h[3]! * x + h[4]! * y + h[5]!) / w - 0.5));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fx = u - i;
    const fy = v - j;
    const at = j * width + i;
    return (
      (data[at]! * (1 - fx) + data[at + 1]! * fx) * (1 - fy) +
      (data[at + width]! * (1 - fx) + data[at + width + 1]! * fx) * fy
    );
  };
}

/** Grey of blank paper around a point: most of a box this size is paper even next to other marks. */
function paperAround(sample: Sampler, c: Point, reach = 5): number {
  const values: number[] = [];
  for (let dy = -reach; dy <= reach; dy += 0.8) {
    for (let dx = -reach; dx <= reach; dx += 0.8) values.push(sample(c.x + dx, c.y + dy));
  }
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length * 0.65)]!;
}

function mean(sample: Sampler, c: Point, reach: number): number {
  let sum = 0;
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) sum += sample(c.x + (i * reach) / 2, c.y + (j * reach) / 2);
  return sum / 25;
}

const darkness = (gray: number, paper: number, black: number) =>
  Math.min(1, Math.max(0, (paper - gray) / Math.max(20, paper - black)));

interface Frame {
  sample: Sampler;
  black: number;
  layout: SheetLayout | ExamSheetLayout;
  corners: Point[];
}

/** Where a solid square really is, as an offset from where the flat mapping puts it. */
function findMark(sample: Sampler, black: number, mark: SquareMark): Point | undefined {
  const step = 0.4;
  const reach = 22;
  const side = 2 * reach + 1;
  const paper = paperAround(sample, mark, 8);
  const dark = Array.from({ length: side * side }, (_, i) => {
    const x = mark.x + ((i % side) - reach) * step;
    const y = mark.y + (Math.floor(i / side) - reach) * step;
    return darkness(sample(x, y), paper, black) > 0.5;
  });
  const expected = (mark.size / step) ** 2;
  let found: { size: number; x: number; y: number; edge: boolean } | undefined;
  for (let start = 0; start < dark.length; start++) {
    if (!dark[start]) continue;
    const blob = { size: 0, x: 0, y: 0, edge: false };
    const stack = [start];
    dark[start] = false;
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % side;
      const y = (i - x) / side;
      blob.size++;
      blob.x += x;
      blob.y += y;
      blob.edge ||= x === 0 || y === 0 || x === side - 1 || y === side - 1;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        const next = ny * side + nx;
        if (nx >= 0 && nx < side && ny >= 0 && ny < side && dark[next]) {
          dark[next] = false;
          stack.push(next);
        }
      }
    }
    if (!found || blob.size > found.size) found = blob;
  }
  if (!found || found.edge || found.size < expected * 0.5 || found.size > expected * 1.7) return undefined;
  const offset = { x: (found.x / found.size - reach) * step, y: (found.y / found.size - reach) * step };
  return Math.hypot(offset.x, offset.y) <= MAX_BEND_MM ? offset : undefined;
}

/**
 * Follows bent paper: the offsets measured at the check marks, blended between them. The four
 * corner markers define the mapping, so their offset is zero.
 */
function unbend(sample: Sampler, black: number, marks: readonly SquareMark[]): { sample: Sampler; flat: boolean } {
  // The middle column differs between the two families of sheets.
  const xs = [...new Set(marks.map((m) => m.x))].sort((a, b) => a - b);
  const ys = [12, ...new Set(marks.map((m) => m.y)), 285];
  const offsets = ys.map(() => xs.map((): Point => ({ x: 0, y: 0 })));
  let flat = true;
  for (const mark of marks) {
    const offset = findMark(sample, black, mark);
    if (offset) offsets[ys.indexOf(mark.y)]![xs.indexOf(mark.x)] = offset;
    else flat = false;
  }
  const cell = (nodes: readonly number[], v: number) => {
    let i = 0;
    while (i < nodes.length - 2 && v > nodes[i + 1]!) i++;
    return { i, t: Math.min(1, Math.max(0, (v - nodes[i]!) / (nodes[i + 1]! - nodes[i]!))) };
  };
  const bent: Sampler = (x, y) => {
    const { i, t } = cell(xs, x);
    const { i: j, t: u } = cell(ys, y);
    const a = offsets[j]![i]!;
    const b = offsets[j]![i + 1]!;
    const c = offsets[j + 1]![i]!;
    const d = offsets[j + 1]![i + 1]!;
    return sample(
      x + (a.x * (1 - t) + b.x * t) * (1 - u) + (c.x * (1 - t) + d.x * t) * u,
      y + (a.y * (1 - t) + b.y * t) * (1 - u) + (c.y * (1 - t) + d.y * t) * u,
    );
  };
  return { sample: bent, flat };
}

/** The number the code row gives under this mapping, if it is a valid code: 1–50 questions or a template. */
function readLayoutCode(sample: Sampler, black: number): number | undefined {
  // Code cells sit at the same places on every sheet.
  const bits: number[] = [];
  for (const cell of sheetLayout(1).codeCells) {
    const paper = paperAround(sample, cell);
    if (paper - black < 25) return undefined;
    const d = darkness(mean(sample, cell, cell.size * 0.25), paper, black);
    if (d > 0.25 && d < 0.55) return undefined;
    bits.push(d >= 0.55 ? 1 : 0);
  }
  const count = bits.slice(1, 7).reduce((n, b) => n * 2 + b, 0);
  if (count < 1 || (count > MAX_SHEET_QUESTIONS && !EXAM_TEMPLATE_IDS.includes(count))) return undefined;
  return layoutCodeBits(count).every((b, i) => b === bits[i]) ? count : undefined;
}

/** Four blobs in clockwise order that could be the corners of an A4 sheet, biggest first. */
function candidateQuads(blobs: readonly Blob[]): Blob[][] {
  const quads: { points: Blob[]; area: number }[] = [];
  const n = blobs.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        for (let d = c + 1; d < n; d++) {
          const four = [blobs[a]!, blobs[b]!, blobs[c]!, blobs[d]!];
          // Blobs come largest first, so a is the biggest and d the smallest.
          // A phone tilted 35° already shows the near markers 2.6 times the size of the far ones.
          if (four[0]!.area > four[3]!.area * MAX_MARKER_SPREAD) continue;
          const cx = four.reduce((s, p) => s + p.x, 0) / 4;
          const cy = four.reduce((s, p) => s + p.y, 0) / 4;
          four.sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx));
          const convex = four.every((p, i) => {
            const q = four[(i + 1) % 4]!;
            const r = four[(i + 2) % 4]!;
            return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x) > 0;
          });
          if (!convex) continue;
          const side = (i: number) => Math.hypot(four[(i + 1) % 4]!.x - four[i]!.x, four[(i + 1) % 4]!.y - four[i]!.y);
          const one = (side(0) + side(2)) / 2;
          const other = (side(1) + side(3)) / 2;
          const ratio = Math.max(one, other) / Math.min(one, other);
          const area = four.reduce((s, p) => s + p.area, 0);
          const marker = Math.sqrt(area / 4) / Math.min(one, other);
          if (ratio > 1.1 && ratio < 1.95 && marker > 0.025 && marker < 0.07) quads.push({ points: four, area });
        }
      }
    }
  }
  return quads.sort((p, q) => q.area - p.area).map((q) => q.points);
}

/**
 * The first of these quads that reads as a VietExam sheet and lies flat, else the first that reads
 * at all. Something square on the desk can pass for a corner marker and still leave the code row
 * readable, and then only the check marks show that the corners were wrong.
 */
function frameOf(gray: Gray, quads: readonly Blob[][]): (Frame & { quad: Blob[]; flat: boolean }) | undefined {
  const { markers, checkMarks } = sheetLayout(1);
  let bent: (Frame & { quad: Blob[]; flat: boolean }) | undefined;
  for (const quad of quads) {
    // Four ways up: the layout code only reads in the right one.
    for (let turn = 0; turn < 4; turn++) {
      const corners = markers.map((_, i) => quad[(i + turn) % 4]!);
      const h = solveHomography(markers, corners);
      if (!h) continue;
      const plane = sampler(gray, h);
      const black = markers.reduce((s, m) => s + mean(plane, m, m.size * 0.25), 0) / 4;
      for (const exam of [false, true]) {
        const { sample, flat } = unbend(plane, black, exam ? EXAM_CHECK_MARKS : checkMarks);
        const count = readLayoutCode(sample, black);
        // A code only counts under the check marks of its own family.
        if (count === undefined || count > MAX_SHEET_QUESTIONS !== exam) continue;
        const layout = exam ? examSheetLayout(count) : sheetLayout(count);
        const frame = { sample, black, layout, corners, quad, flat };
        if (flat) return frame;
        bent ??= frame;
      }
    }
  }
  return bent;
}

function inside(quad: readonly Point[], p: Point): boolean {
  return quad.every((a, i) => {
    const b = quad[(i + 1) % 4]!;
    return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= 0;
  });
}

function locate(gray: Gray): Frame | "bent" | "several" | undefined {
  // Room for the markers of two sheets and their smaller squares.
  const blobs = findSquares(gray, 32);
  const found = frameOf(gray, candidateQuads(blobs.slice(0, 16)));
  if (!found) return undefined;
  const elsewhere = blobs.filter((b) => !found.quad.includes(b) && !inside(found.quad, b));
  if (frameOf(gray, candidateQuads(elsewhere.slice(0, 16)))) return "several";
  return found.flat ? found : "bent";
}

const RING = Array.from({ length: 16 }, (_, i) => [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)] as const);

/**
 * Where a group of printed circles really is: what the check marks did not catch of a bend, up to
 * 1.2 mm, well under half the distance between rows so a group cannot settle on its neighbour.
 */
function register({ sample, black, layout }: Frame, group: readonly Point[], paper: readonly number[]): Point {
  // Coarse to find the circles, then fine: the clear paper around them is only about 0.8 mm wide.
  const coarse = search({ sample, black, layout }, group, paper, { x: 0, y: 0 }, 0.4, 0.01);
  return search({ sample, black, layout }, group, paper, coarse, 0.1, 0.01);
}

/** The offset within three steps of `from` that puts the most ink on the printed circles. */
function search(
  { sample, black, layout }: Pick<Frame, "sample" | "black" | "layout">,
  group: readonly Point[],
  paper: readonly number[],
  from: Point,
  step: number,
  cost: number,
): Point {
  const r = layout.bubbleRadius;
  let best = from;
  let bestScore = -Infinity;
  for (let iy = -3; iy <= 3; iy++) {
    for (let ix = -3; ix <= 3; ix++) {
      const x = from.x + ix * step;
      const y = from.y + iy * step;
      let score = -cost * Math.hypot(x - from.x, y - from.y);
      group.forEach((c, k) => {
        let sum = 0;
        for (const [cos, sin] of RING) sum += darkness(sample(c.x + x + r * cos, c.y + y + r * sin), paper[k]!, black);
        score += sum / (RING.length * group.length);
      });
      if (score > bestScore) {
        bestScore = score;
        best = { x, y };
      }
    }
  }
  return best;
}

interface Bubble {
  fill: number;
  state: "empty" | "partial" | "full" | "lost";
  /** Darkness summed across the printed outline, so blur does not change it. */
  outline: number;
}

const AROUND_ANGLES = Array.from(
  { length: 32 },
  (_, i) => [Math.cos((i * Math.PI) / 16), Math.sin((i * Math.PI) / 16)] as const,
);

/** Darkness in 32 directions, on a circle this far outside the printed radius. */
function ringOutside({ sample, black, layout }: Frame, c: Point, paper: number, gap: number): number[] {
  const d = layout.bubbleRadius + gap;
  return AROUND_ANGLES.map(([cos, sin]) =>
    gap >= SIDEWAYS_FROM && Math.abs(sin) > 0.6 ? 0 : darkness(sample(c.x + d * cos, c.y + d * sin), paper, black),
  );
}

const lowerMedian = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]!;

function outlineWeight({ sample, black, layout }: Frame, c: Point, paper: number): number {
  const r = layout.bubbleRadius;
  let sum = 0;
  for (const [cos, sin] of AROUND_ANGLES) {
    for (let d = r - 0.6; d <= r + 0.45; d += 0.1) sum += darkness(sample(c.x + d * cos, c.y + d * sin), paper, black);
  }
  return sum / AROUND_ANGLES.length;
}

interface Measured extends Bubble {
  at: Point;
  /** Per radius of AROUND, the darkness outside this bubble in each direction. */
  around: number[][];
}

function measure(frame: Frame, c: Point, paper: number): Measured {
  const { sample, black, layout } = frame;
  const r = layout.bubbleRadius;
  const inner = r * 0.68;
  let sum = 0;
  let dark = 0;
  let ink = 0;
  let total = 0;
  for (let dy = -inner; dy <= inner; dy += inner / 5) {
    for (let dx = -inner; dx <= inner; dx += inner / 5) {
      if (dx * dx + dy * dy > inner * inner) continue;
      const g = sample(c.x + dx, c.y + dy);
      sum += g;
      total++;
      const d = darkness(g, paper, black);
      if (d > 0.3) dark++;
      if (d >= INK_FROM) ink++;
    }
  }
  const fill = darkness(sum / total, paper, black);
  const outline = outlineWeight(frame, c, paper);
  const around = AROUND.map((gap) => ringOutside(frame, c, paper, gap));
  if (fill >= FULL_FROM && dark / total >= FULL_COVERAGE) {
    // Dark well beyond the outline too: nothing says this is the student's mark.
    const spilled = ringOutside(frame, c, paper, SPILL_AT).filter((d) => d >= FULL_FROM).length;
    return { at: c, fill, outline, around, state: spilled >= SPILLED ? "lost" : "full" };
  }
  // The printed outline must be there; otherwise we may be looking at the wrong spot.
  let printed = 0;
  for (const [cos, sin] of RING) {
    let peak = 0;
    for (let d = r - 0.5; d <= r + 0.5; d += 0.25) {
      peak = Math.max(peak, darkness(sample(c.x + d * cos, c.y + d * sin), paper, black));
    }
    if (peak >= 0.14) printed++;
  }
  if (printed < 12) return { at: c, fill, outline, around, state: "lost" };
  return { at: c, fill, outline, around, state: fill < EMPTY_BELOW && ink < INK_SAMPLES ? "empty" : "partial" };
}

function readGroup(frame: Frame, centres: readonly Point[]): Bubble[] {
  const paper = centres.map((c) => paperAround(frame.sample, c));
  const shift = register(frame, centres, paper);
  const bubbles = centres.map((c, i) => {
    // The paper may still stretch along a group: let each circle settle by a hair on its own.
    const own = search(frame, [{ x: c.x + shift.x, y: c.y + shift.y }], [paper[i]!], { x: 0, y: 0 }, 0.1, 0.05);
    return measure(frame, { x: c.x + shift.x + own.x, y: c.y + shift.y + own.y }, paper[i]!);
  });
  // What blur and print alone give, from the group itself; the lower middle, so that one odd
  // bubble cannot raise what it is compared with.
  const others = bubbles.filter((b) => b.state !== "full");
  if (others.length === 0) return bubbles;
  const usual = lowerMedian(others.map((b) => b.outline));
  const inside = lowerMedian(others.map((b) => b.fill));
  // Direction by direction: what every bubble of the group has on one side is a neighbour's edge.
  const blur = AROUND.map((_, i) => AROUND_ANGLES.map((_, angle) => lowerMedian(others.map((b) => b.around[i]![angle]!))));
  const r = frame.layout.bubbleRadius;
  // A filled neighbour's own edge can blur into the clear paper; do not look right next to one.
  const byNeighbour = (x: number, y: number) =>
    bubbles.some((b) => b.state === "full" && Math.hypot(x - b.at.x, y - b.at.y) < r + 0.8);
  return bubbles.map((b): Bubble => {
    if (b.state !== "empty") return b;
    const marked = AROUND_ANGLES.filter(([cos, sin], angle) =>
      AROUND.some((gap, i) => {
        if (b.around[i]![angle]! - blur[i]![angle]! < INK_FROM) return false;
        return !byNeighbour(b.at.x + (r + gap) * cos, b.at.y + (r + gap) * sin);
      }),
    );
    const heavy = "templateId" in frame.layout ? EXAM_HEAVY_OUTLINE : HEAVY_OUTLINE;
    const odd = marked.length >= AROUND_MARKED || b.outline > usual * heavy || b.fill > inside + INSIDE_INK;
    return odd ? { ...b, state: "partial" } : b;
  });
}

/** Which bubble of a group is marked, and whether that is certain. */
function judge(bubbles: readonly Bubble[]): { index: number | null; reason?: DoubtReason } {
  const at = (state: Bubble["state"]) => bubbles.flatMap((b, i) => (b.state === state ? [i] : []));
  const full = at("full");
  const partial = at("partial");
  const darkest = (indices: number[]) =>
    indices.length === 0 ? null : indices.reduce((a, b) => (bubbles[b]!.fill > bubbles[a]!.fill ? b : a));
  if (at("lost").length > 0) return { index: full.length === 1 ? full[0]! : null, reason: "unaligned" };
  if (full.length > 1) return { index: null, reason: "multiple" };
  if (full.length === 1) return partial.length ? { index: full[0]!, reason: "erased" } : { index: full[0]! };
  return partial.length ? { index: darkest(partial), reason: "faint" } : { index: null };
}

function readCode(frame: Frame, columns: readonly Point[][]): CodeRead {
  const digits = columns.map((column): DigitRead => {
    const { index, reason } = judge(readGroup(frame, column));
    const why = reason ?? (index === null ? "missing" : undefined);
    return why ? { digit: index, uncertain: true, reason: why } : { digit: index, uncertain: false };
  });
  return {
    value: digits.every((d) => d.digit !== null) ? digits.map((d) => d.digit).join("") : null,
    uncertain: digits.some((d) => d.uncertain),
    digits,
  };
}

function item<T>(bubbles: readonly Bubble[], values: readonly T[]): ExamItem<T> {
  const { index, reason } = judge(bubbles);
  return { value: index === null ? null : values[index]!, uncertain: reason !== undefined, ...(reason && { reason }) };
}

const SHORT_ANSWER = /^-?\d+(,\d+)?$/;

/**
 * Columns left to right; empty ones at either end are ignored. A gap inside or anything that is not a
 * number goes to the teacher, and no guess is offered that a partly read answer could be graded by.
 */
function shortAnswer(columns: readonly ExamItem<string>[]): ExamItem<string> {
  const doubt = columns.find((c) => c.uncertain);
  const text = columns.map((c) => c.value ?? " ").join("").trim();
  const value = SHORT_ANSWER.test(text) && !columns.some((c) => c.uncertain && c.value === null) ? text : null;
  if (doubt) return { value, uncertain: true, reason: doubt.reason! };
  if (text !== "" && value === null) return { value, uncertain: true, reason: "format" };
  return { value, uncertain: false };
}

/** The teacher's essay mark, never certain unless both columns are and the total is at most 3. */
function essayMark(frame: Frame, essay: NonNullable<ExamSheetLayout["essay"]>): NonNullable<ScannedExamSheet["essay"]> {
  const whole = item(readGroup(frame, essay.whole), [0, 100, 200, 300]);
  const frac = item(readGroup(frame, essay.frac), [0, 25, 50, 75]);
  const sum = whole.value === null || frac.value === null ? null : whole.value + frac.value;
  const points100 = sum !== null && sum <= 300 ? sum : null;
  const reason: ExamDoubtReason | undefined =
    whole.reason ?? frac.reason ?? (sum === null ? "missing" : points100 === null ? "format" : undefined);
  return { points100, uncertain: reason !== undefined, ...(reason && { reason }) };
}

function examOf(frame: Frame, layout: ExamSheetLayout, factor: number): ScannedExamSheet {
  const studentCode = readCode(frame, layout.studentCode);
  const variantCode = readCode(frame, layout.variantCode);
  return {
    templateId: layout.templateId,
    studentCode,
    variantCode,
    part1: layout.part1.map((q) => ({ position: q.position, ...item(readGroup(frame, q.bubbles), ANSWER_LABELS) })),
    // The eight bubbles of a question are one group: two alone have nothing to be compared with.
    part2: layout.part2.map((q) => {
      const all = readGroup(frame, q.rows.flat());
      const statements = q.rows.map((_, r) => item(all.slice(r * 2, r * 2 + 2), ["D", "S"] as const));
      return { position: q.position, statements };
    }),
    part3: layout.part3.map((q) => ({
      position: q.position,
      ...shortAnswer(q.columns.map((c) => item(readGroup(frame, c.points), c.chars))),
    })),
    essay: layout.essay && essayMark(frame, layout.essay),
    blocked: studentCode.uncertain || variantCode.uncertain,
    corners: corners(frame, factor),
  };
}

const corners = (frame: Frame, factor: number) => frame.corners.map((p) => ({ x: p.x * factor, y: p.y * factor }));

/** Checks the picture and finds the sheet in it. */
function open(image: ImageLike): { frame: Frame; factor: number } | Failure {
  const { width, height, data } = image;
  const sized =
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    Math.min(width, height) >= MIN_SIDE &&
    width * height <= MAX_PIXELS &&
    data.length === width * height * 4;
  if (!sized) return fail("BAD_IMAGE");

  const { gray, factor } = toGray(image);
  const frame = locate(denoise(gray));
  if (!frame) return fail("MARKERS_NOT_FOUND");
  if (frame === "bent") return fail("SHEET_NOT_FLAT");
  if (frame === "several") return fail("MULTIPLE_SHEETS");
  return { frame, factor };
}

export function readSheet(image: ImageLike): ReadResult {
  const found = open(image);
  if ("ok" in found) return found;
  const { frame, factor } = found;
  const { layout } = frame;
  if ("templateId" in layout) return fail("WRONG_SHEET");

  const studentCode = readCode(frame, layout.studentCode);
  const variantCode = readCode(frame, layout.variantCode);
  const answers = layout.answers.map((question): AnswerRead => {
    const bubbles = readGroup(frame, question.bubbles);
    const { index, reason } = judge(bubbles);
    return {
      position: question.position,
      selected: index === null ? null : ANSWER_LABELS[index]!,
      uncertain: reason !== undefined,
      ...(reason && { reason }),
      fills: bubbles.map((b) => b.fill) as AnswerRead["fills"],
    };
  });

  return {
    ok: true,
    sheet: {
      questionCount: layout.questionCount,
      studentCode,
      variantCode,
      answers,
      blocked: studentCode.uncertain || variantCode.uncertain,
      corners: corners(frame, factor),
    },
  };
}

export function readExamSheet(image: ImageLike): ExamReadResult {
  const found = open(image);
  if ("ok" in found) return found;
  const { frame, factor } = found;
  if (!("templateId" in frame.layout)) return fail("WRONG_SHEET", NOT_AN_EXAM_SHEET);
  return { ok: true, sheet: examOf(frame, frame.layout, factor) };
}
