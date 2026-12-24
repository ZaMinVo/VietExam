// Test-only: prints a sheet from its layout and "photographs" it.
import { createRng } from "../rng";
import { solveHomography } from "./homography";
import { sheetLayout } from "./layout";
import type { AnswerLabel, ImageLike, Point } from "./types";

export const PX_PER_MM = 8;
export const PAPER = 235;
export const INK = 20;

export interface Mark {
  /** Grey level of the pencil or pen: INK is solid black, PAPER is nothing. */
  gray: number;
  shape?: "disk" | "cross" | "dot";
}

export interface SheetMarks {
  questionCount: number;
  studentCode: string;
  variantCode: string;
  answers: Record<number, Partial<Record<AnswerLabel, Mark>>>;
  /** Extra marks in code columns: [column, digit, mark]. */
  extraStudent?: [number, number, Mark][];
  extraVariant?: [number, number, Mark][];
}

export interface Shot {
  width?: number;
  height?: number;
  /** In-plane rotation, degrees. */
  rotate?: number;
  /** Out-of-plane tilt, degrees. */
  pitch?: number;
  yaw?: number;
  /** Fraction of the frame the sheet fills. */
  fill?: number;
  brightness?: number;
  /** Light falls off to this factor from left to right. */
  shade?: number;
  /** Gaussian blur, pixels. */
  blur?: number;
  noise?: number;
  /** Bulge of bent paper, mm. */
  curl?: number;
  /** Grey boxes over the sheet, in mm: a finger, a shadow of a pen. */
  cover?: { x: number; y: number; width: number; height: number; gray: number }[];
  seed?: string;
  /** Draws on the printed page before it is photographed: grey levels, 8 px per mm. */
  edit?: (page: Float32Array, width: number) => void;
}

function print(marks: SheetMarks): { data: Float32Array; width: number; height: number } {
  const layout = sheetLayout(marks.questionCount);
  const width = layout.page.width * PX_PER_MM;
  const height = layout.page.height * PX_PER_MM;
  const data = new Float32Array(width * height).fill(PAPER);

  const paint = (x0: number, y0: number, x1: number, y1: number, inside: (x: number, y: number) => boolean, gray: number) => {
    for (let y = Math.max(0, Math.floor(y0 * PX_PER_MM)); y < Math.min(height, Math.ceil(y1 * PX_PER_MM)); y++) {
      for (let x = Math.max(0, Math.floor(x0 * PX_PER_MM)); x < Math.min(width, Math.ceil(x1 * PX_PER_MM)); x++) {
        if (inside((x + 0.5) / PX_PER_MM, (y + 0.5) / PX_PER_MM)) data[y * width + x] = Math.min(data[y * width + x]!, gray);
      }
    }
  };
  const rect = (x: number, y: number, w: number, h: number, gray: number) => paint(x, y, x + w, y + h, () => true, gray);
  const ring = (c: Point) => {
    const outer = layout.bubbleRadius + layout.bubbleStroke / 2;
    const inner = layout.bubbleRadius - layout.bubbleStroke / 2;
    paint(c.x - outer, c.y - outer, c.x + outer, c.y + outer, (x, y) => {
      const d = Math.hypot(x - c.x, y - c.y);
      return d <= outer && d >= inner;
    }, INK);
  };
  const mark = (c: Point, m: Mark) => {
    const r = layout.bubbleRadius;
    const inside = (x: number, y: number) => {
      const dx = x - c.x;
      const dy = y - c.y;
      if (m.shape === "cross") return Math.hypot(dx, dy) < r && (Math.abs(dx - dy) < 0.5 || Math.abs(dx + dy) < 0.5);
      return Math.hypot(dx, dy) < (m.shape === "dot" ? r * 0.3 : r * 0.95);
    };
    paint(c.x - r, c.y - r, c.x + r, c.y + r, inside, m.gray);
  };

  for (const m of [...layout.markers, ...layout.checkMarks, ...layout.codeCells.filter((c) => c.filled)]) {
    rect(m.x - m.size / 2, m.y - m.size / 2, m.size, m.size, INK);
  }
  // Stand-ins for the printed words, so the reader has clutter to ignore.
  for (const t of layout.texts) {
    const w = t.text.length * t.size * 0.5;
    const left = t.align === "left" ? t.x : t.align === "right" ? t.x - w : t.x - w / 2;
    for (let i = 0; i + 1 < w; i += t.size * 0.6) rect(left + i, t.y - t.size / 3, t.size * 0.25, t.size * 0.66, 60);
  }
  const code = (columns: Point[][], value: string, extra: [number, number, Mark][] = []) => {
    columns.forEach((column, c) => {
      column.forEach(ring);
      const digit = value[c];
      if (digit !== undefined && digit !== " ") mark(column[Number(digit)]!, { gray: 40 });
    });
    for (const [c, d, m] of extra) mark(columns[c]![d]!, m);
  };
  code(layout.studentCode, marks.studentCode, marks.extraStudent);
  code(layout.variantCode, marks.variantCode, marks.extraVariant);
  for (const q of layout.answers) {
    for (const b of q.bubbles) {
      ring(b);
      const m = marks.answers[q.position]?.[b.label];
      if (m) mark(b, m);
    }
  }
  return { data, width, height };
}

export function photograph(marks: SheetMarks, shot: Shot = {}): ImageLike {
  const paper = print(marks);
  const { width = 1200, height = 1600, rotate = 0, pitch = 0, yaw = 0, fill = 0.9, brightness = 1, shade = 1, blur = 0, noise = 0, curl = 0 } = shot;
  for (const c of shot.cover ?? []) {
    for (let y = Math.round(c.y * PX_PER_MM); y < (c.y + c.height) * PX_PER_MM; y++) {
      for (let x = Math.round(c.x * PX_PER_MM); x < (c.x + c.width) * PX_PER_MM; x++) paper.data[y * paper.width + x] = c.gray;
    }
  }

  shot.edit?.(paper.data, paper.width);

  const rad = (d: number) => (d * Math.PI) / 180;
  const project = (x: number, y: number): Point => {
    let px = x - 105;
    let py = y - 148.5;
    [px, py] = [px * Math.cos(rad(rotate)) - py * Math.sin(rad(rotate)), px * Math.sin(rad(rotate)) + py * Math.cos(rad(rotate))];
    const z = py * Math.sin(rad(pitch)) + px * Math.cos(rad(pitch)) * Math.sin(rad(yaw));
    px *= Math.cos(rad(yaw));
    py *= Math.cos(rad(pitch));
    const k = 500 / (500 + z);
    return { x: px * k, y: py * k };
  };
  const corners = [project(0, 0), project(210, 0), project(210, 297), project(0, 297)];
  const span = (v: number[]) => [Math.min(...v), Math.max(...v)] as const;
  const [x0, x1] = span(corners.map((p) => p.x));
  const [y0, y1] = span(corners.map((p) => p.y));
  const scale = fill * Math.min(width / (x1 - x0), height / (y1 - y0));
  const inImage = corners.map((p) => ({ x: (p.x - (x0 + x1) / 2) * scale + width / 2, y: (p.y - (y0 + y1) / 2) * scale + height / 2 }));
  const toPaper = solveHomography(inImage, [{ x: 0, y: 0 }, { x: 210, y: 0 }, { x: 210, y: 297 }, { x: 0, y: 297 }])!;

  const rng = createRng(shot.seed ?? "shot");
  const random = () => rng.nextUint32() / 2 ** 32;
  let gray = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
        const u = x + ox;
        const v = y + oy;
        const w = toPaper[6]! * u + toPaper[7]! * v + 1;
        const mx = (toPaper[0]! * u + toPaper[1]! * v + toPaper[2]!) / w;
        let my = (toPaper[3]! * u + toPaper[4]! * v + toPaper[5]!) / w;
        my += curl * Math.sin((Math.PI * mx) / 210) * Math.sin((Math.PI * my) / 297);
        const sx = Math.floor(mx * PX_PER_MM);
        const sy = Math.floor(my * PX_PER_MM);
        sum += sx >= 0 && sy >= 0 && sx < paper.width && sy < paper.height ? paper.data[sy * paper.width + sx]! : 70;
      }
      gray[y * width + x] = sum / 4;
    }
  }

  if (blur > 0) {
    const reach = Math.ceil(blur * 2.5);
    const kernel = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * blur * blur)));
    const total = kernel.reduce((a, b) => a + b, 0);
    for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
      const next = new Float32Array(gray.length);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let sum = 0;
          for (let i = -reach; i <= reach; i++) {
            const sx = Math.min(width - 1, Math.max(0, x + i * dx));
            const sy = Math.min(height - 1, Math.max(0, y + i * dy));
            sum += gray[sy * width + sx]! * kernel[i + reach]!;
          }
          next[y * width + x] = sum / total;
        }
      }
      gray = next;
    }
  }

  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const light = brightness * (1 - (1 - shade) * (x / width));
      // Roughly normal noise from two uniforms.
      const n = noise ? (random() + random() - 1) * noise * 2.45 : 0;
      const g = gray[y * width + x]! * light + n;
      data.set([g, g, g, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/** A sheet with one solid answer per question, chosen from the seed. */
export function filledSheet(seed: string, questionCount = 50): SheetMarks {
  const rng = createRng(seed);
  const digits = (n: number) => Array.from({ length: n }, () => rng.nextUint32() % 10).join("");
  const answers: SheetMarks["answers"] = {};
  for (let q = 1; q <= questionCount; q++) answers[q] = { [(["A", "B", "C", "D"] as const)[rng.nextUint32() % 4]!]: { gray: 40 } };
  return { questionCount, studentCode: digits(6), variantCode: digits(3), answers };
}

type Edit = NonNullable<Shot["edit"]>;

/** Paints every page pixel within `reach` mm of a point where `inside` holds (mm from that point). */
function paintNear(c: Point, reach: number, inside: (dx: number, dy: number) => boolean, gray: number): Edit {
  return (page, width) => {
    for (let y = Math.floor((c.y - reach) * PX_PER_MM); y <= (c.y + reach) * PX_PER_MM; y++) {
      for (let x = Math.floor((c.x - reach) * PX_PER_MM); x <= (c.x + reach) * PX_PER_MM; x++) {
        if (inside((x + 0.5) / PX_PER_MM - c.x, (y + 0.5) / PX_PER_MM - c.y)) page[y * width + x] = gray;
      }
    }
  };
}

export const disk = (c: Point, radius: number, gray: number): Edit =>
  paintNear(c, radius, (dx, dy) => Math.hypot(dx, dy) <= radius, gray);

/** A circle drawn around a point: radius to the middle of the line. */
export const circle = (c: Point, radius: number, line: number, gray: number): Edit =>
  paintNear(c, radius + line, (dx, dy) => Math.abs(Math.hypot(dx, dy) - radius) <= line / 2, gray);

/** A straight pen stroke; ends are given in mm from `c`. */
export function stroke(c: Point, from: Point, to: Point, line: number, gray: number): Edit {
  const vx = to.x - from.x;
  const vy = to.y - from.y;
  const reach = Math.max(Math.abs(from.x), Math.abs(from.y), Math.abs(to.x), Math.abs(to.y)) + line;
  return paintNear(c, reach, (dx, dy) => {
    const t = Math.min(1, Math.max(0, ((dx - from.x) * vx + (dy - from.y) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(dx - from.x - t * vx, dy - from.y - t * vy) <= line / 2;
  }, gray);
}
