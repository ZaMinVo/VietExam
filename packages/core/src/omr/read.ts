// Reads one photographed answer sheet (ADR 0006). The rule everything here follows: when the
// picture leaves any doubt, say so; a teacher can settle a flag but never sees a silent mistake.

import { solveHomography } from "./homography";
import { findSquares, toGray, type Blob, type Gray } from "./image";
import { ANSWER_LABELS, MAX_SHEET_QUESTIONS, layoutCodeBits, sheetLayout } from "./layout";
import type {
  AnswerRead,
  CodeRead,
  DigitRead,
  DoubtReason,
  ImageLike,
  Point,
  ReadErrorCode,
  ReadResult,
  SheetLayout,
  SquareMark,
} from "./types";

const MIN_SIDE = 300;
const MAX_PIXELS = 50_000_000;
/** Fill darkness, 0 paper to 1 the black of the markers. Between the two a teacher decides. */
const EMPTY_BELOW = 0.09;
const FULL_FROM = 0.45;
/** Share of a bubble's inside that must be dark: a cross or half fill is not a full mark. */
const FULL_COVERAGE = 0.8;

/** A bend that moves a check mark further than this cannot be followed safely. */
const MAX_BEND_MM = 6.5;

const MESSAGES: Record<ReadErrorCode, string> = {
  BAD_IMAGE: "Ảnh không đọc được hoặc quá nhỏ. Hãy chụp lại.",
  MARKERS_NOT_FOUND:
    "Không thấy đủ 4 ô vuông đen ở góc phiếu VietExam. Chụp lại sao cho cả tờ nằm phẳng trong ảnh, đủ sáng và không bị che.",
  SHEET_NOT_FLAT: "Phiếu bị cong, nhàu hoặc có chỗ bị che. Vuốt phẳng tờ phiếu, bỏ vật che rồi chụp lại.",
};
const fail = (code: ReadErrorCode): ReadResult => ({ ok: false, error: { code, message: MESSAGES[code] } });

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
  layout: SheetLayout;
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
  const xs = [12, 96, 198];
  const ys = [12, 80, 148, 216, 285];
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

/** The question count the code row gives under this mapping, if it is a valid code. */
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
  if (count < 1 || count > MAX_SHEET_QUESTIONS) return undefined;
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
          if (four[0]!.area > four[3]!.area * 2.5) continue;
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

function locate(gray: Gray): Frame | "bent" | undefined {
  const { markers, checkMarks } = sheetLayout(1);
  for (const quad of candidateQuads(findSquares(gray, 16))) {
    // Four ways up: the layout code only reads in the right one.
    for (let turn = 0; turn < 4; turn++) {
      const corners = markers.map((_, i) => quad[(i + turn) % 4]!);
      const h = solveHomography(markers, corners);
      if (!h) continue;
      const plane = sampler(gray, h);
      const black = markers.reduce((s, m) => s + mean(plane, m, m.size * 0.25), 0) / 4;
      const { sample, flat } = unbend(plane, black, checkMarks);
      const count = readLayoutCode(sample, black);
      if (count === undefined) continue;
      return flat ? { sample, black, layout: sheetLayout(count), corners } : "bent";
    }
  }
  return undefined;
}

const RING = Array.from({ length: 16 }, (_, i) => [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)] as const);

/**
 * Where a group of printed circles really is: what the check marks did not catch of a bend, up to
 * 1.2 mm, well under half the distance between rows so a group cannot settle on its neighbour.
 */
function register({ sample, black, layout }: Frame, group: readonly Point[], paper: readonly number[]): Point {
  const r = layout.bubbleRadius;
  let best = { x: 0, y: 0 };
  let bestScore = -Infinity;
  for (let iy = -3; iy <= 3; iy++) {
    for (let ix = -3; ix <= 3; ix++) {
      const x = ix * 0.4;
      const y = iy * 0.4;
      let score = -0.01 * Math.hypot(x, y);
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
}

function measure({ sample, black, layout }: Frame, c: Point, paper: number): Bubble {
  const r = layout.bubbleRadius;
  const inner = r * 0.68;
  let sum = 0;
  let dark = 0;
  let total = 0;
  for (let dy = -inner; dy <= inner; dy += inner / 5) {
    for (let dx = -inner; dx <= inner; dx += inner / 5) {
      if (dx * dx + dy * dy > inner * inner) continue;
      const g = sample(c.x + dx, c.y + dy);
      sum += g;
      total++;
      if (darkness(g, paper, black) > 0.3) dark++;
    }
  }
  const fill = darkness(sum / total, paper, black);
  if (fill >= FULL_FROM && dark / total >= FULL_COVERAGE) return { fill, state: "full" };
  // The printed outline must be there; otherwise we may be looking at the wrong spot.
  let outline = 0;
  for (const [cos, sin] of RING) {
    let peak = 0;
    for (let d = r - 0.5; d <= r + 0.5; d += 0.25) {
      peak = Math.max(peak, darkness(sample(c.x + d * cos, c.y + d * sin), paper, black));
    }
    if (peak >= 0.14) outline++;
  }
  if (outline < 12) return { fill, state: "lost" };
  return { fill, state: fill < EMPTY_BELOW ? "empty" : "partial" };
}

function readGroup(frame: Frame, centres: readonly Point[]): Bubble[] {
  const paper = centres.map((c) => paperAround(frame.sample, c));
  const shift = register(frame, centres, paper);
  return centres.map((c, i) => measure(frame, { x: c.x + shift.x, y: c.y + shift.y }, paper[i]!));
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

export function readSheet(image: ImageLike): ReadResult {
  const { width, height, data } = image;
  const sized =
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    Math.min(width, height) >= MIN_SIDE &&
    width * height <= MAX_PIXELS &&
    data.length === width * height * 4;
  if (!sized) return fail("BAD_IMAGE");

  const { gray, factor } = toGray(image);
  const frame = locate(gray);
  if (!frame) return fail("MARKERS_NOT_FOUND");
  if (frame === "bent") return fail("SHEET_NOT_FLAT");

  const studentCode = readCode(frame, frame.layout.studentCode);
  const variantCode = readCode(frame, frame.layout.variantCode);
  const answers = frame.layout.answers.map((question): AnswerRead => {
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
      questionCount: frame.layout.questionCount,
      studentCode,
      variantCode,
      answers,
      blocked: studentCode.uncertain || variantCode.uncertain,
      corners: frame.corners.map((p) => ({ x: p.x * factor, y: p.y * factor })),
    },
  };
}
