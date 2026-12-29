// Bộ chuyển cho mẫu phiếu của https://github.com/phamdoantinh/paperbasedmcqscoring (MIT).
// Ảnh và đáp án của họ KHÔNG chép vào repo này: đó là phiếu có tên và mã sinh viên.
//
// Phiếu đó in mực đỏ, có chữ trong ô, ô định vị là hai hình lồng nhau, nên `readSheet` không đọc được.
// Bộ chuyển đọc ô trên kênh đỏ (mực đỏ mờ đi), trừ phần mực in sẵn trong ô, rồi dùng ngưỡng tô của VietExam.
// Giấy cong được bù bằng cách căn từng khối ô, rồi từng hàng, theo vòng in.
// Nó KHÔNG chạy các phép kiểm vết lạ quanh ô của `readSheet`: số đo ở đây là của cách đọc này.
import { solveHomography } from "../../packages/core/src/omr/homography";
import { EMPTY_BELOW, FULL_COVERAGE, FULL_FROM, INSIDE_INK } from "../../packages/core/src/omr/read";
import type { Point } from "../../packages/core/src/omr/types";

export interface Rgb {
  width: number;
  height: number;
  /** R, G, B theo từng điểm ảnh, hàng trên trước. */
  data: Uint8Array;
}

// Toạ độ theo ảnh mẫu docs/AnswerSheetTemplate.png thu về 1624 × 2296.
const MARKERS: Point[] = [{ x: 21, y: 21 }, { x: 1602, y: 21 }, { x: 1602, y: 2273 }, { x: 21, y: 2273 }];
const DIGIT_Y = [229, 276, 323, 371, 418, 465, 512, 560, 607, 654];
const ANSWER_Y = [837, 1167, 1495, 1825].flatMap((top) => [0, 1, 2, 3, 4].map((i) => top + i * 55.3));
const ANSWER_X = [189, 694, 1206].map((left) => [0, 1, 2, 3].map((i) => left + i * 89.6));
const column = (x: number) => DIGIT_Y.map((y) => ({ x, y }));
const CODES = {
  examClassCode: [920, 953, 986, 1019, 1052, 1085].map(column),
  studentCode: [1159, 1192, 1225, 1258, 1291, 1323, 1356, 1388].map(column),
  testSetCode: [1467, 1500, 1533].map(column),
};
const ANSWER_RADIUS = 15;
const DIGIT_RADIUS = 11;

function components({ width, height, data }: Rgb) {
  const gray = new Float64Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[3 * i]! * 77 + data[3 * i + 1]! * 150 + data[3 * i + 2]! * 29) / 256;
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x]!;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + row;
    }
  }
  const reach = Math.round(Math.min(width, height) / 32);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - reach);
    const y1 = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - reach);
      const x1 = Math.min(width, x + reach + 1);
      const sum = integral[y1 * stride + x1]! - integral[y0 * stride + x1]! - integral[y1 * stride + x0]! + integral[y0 * stride + x0]!;
      if (gray[y * width + x]! * (x1 - x0) * (y1 - y0) < sum * 0.7) mask[y * width + x] = 1;
    }
  }
  const side = Math.min(width, height);
  const out: { x: number; y: number; w: number; h: number; area: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    mask[start] = 0;
    stack.push(start);
    let area = 0;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      area++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next >= 0 && next < mask.length && mask[next]) {
          mask[next] = 0;
          stack.push(next);
        }
      }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    if (w > side * 0.004 && w < side * 0.05 && w / h > 0.6 && w / h < 1.6) out.push({ x: (x0 + x1 + 1) / 2, y: (y0 + y1 + 1) / 2, w, h, area });
  }
  return out;
}

/** Bốn ô định vị: một hình đặc nằm giữa một vòng bao. Phiếu phải đặt đứng trong ảnh. */
function findMarkers(image: Rgb): Point[] | undefined {
  const all = components(image);
  const nested = all.filter((inner) =>
    inner.area > inner.w * inner.h * 0.6 &&
    all.some((outer) =>
      outer.w > inner.w * 1.5 && outer.w < inner.w * 4 && outer.area < outer.w * outer.h * 0.75 &&
      Math.hypot(outer.x - inner.x, outer.y - inner.y) < outer.w * 0.15),
  );
  if (nested.length < 4) return undefined;
  const extreme = (score: (p: Point) => number) => nested.reduce((a, b) => (score(b) > score(a) ? b : a));
  const four = [
    extreme((p) => -p.x - p.y),
    extreme((p) => p.x - p.y),
    extreme((p) => p.x + p.y),
    extreme((p) => p.y - p.x),
  ];
  return new Set(four).size === 4 ? four : undefined;
}

type Sample = (channel: 0 | 1, x: number, y: number) => number;

function sampler({ width, height, data }: Rgb, h: readonly number[]): Sample {
  return (channel, x, y) => {
    const w = h[6]! * x + h[7]! * y + 1;
    const u = Math.min(width - 1.001, Math.max(0, (h[0]! * x + h[1]! * y + h[2]!) / w - 0.5));
    const v = Math.min(height - 1.001, Math.max(0, (h[3]! * x + h[4]! * y + h[5]!) / w - 0.5));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const at = (px: number, py: number) => data[3 * (py * width + px) + channel]!;
    const fx = u - i;
    const fy = v - j;
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
  };
}

const CIRCLE = Array.from({ length: 16 }, (_, a) => [Math.cos((a * Math.PI) / 8), Math.sin((a * Math.PI) / 8)] as const);

/**
 * Độ dịch đưa các vòng về đúng hình tròn in: viền tối (kênh xanh lá) mà ngay ngoài viền lại sáng.
 * Chỉ tìm nét tối thì sẽ bám vào đường kẻ bảng quanh ô số.
 */
function register(sample: Sample, group: readonly Point[], r: number, from: Point, reachX: number, reachY: number, step: number) {
  let best = { x: from.x, y: from.y, score: Infinity };
  for (let dy = -reachY; dy <= reachY; dy += step) {
    for (let dx = -reachX; dx <= reachX; dx += step) {
      let value = 0;
      for (const c of group) {
        const x = c.x + from.x + dx;
        const y = c.y + from.y + dy;
        // Trung vị theo hướng: đường kẻ chỉ chạm vài hướng, vòng in thì đủ cả vòng.
        const steps = CIRCLE.map(([cos, sin]) => sample(1, x + r * cos, y + r * sin) - sample(1, x + (r + 4) * cos, y + (r + 4) * sin));
        steps.sort((p, q) => p - q);
        value += (steps[7]! + steps[8]!) / 2;
      }
      const score = value / group.length + 0.05 * Math.hypot(dx, dy);
      if (score < best.score) best = { x: from.x + dx, y: from.y + dy, score };
    }
  }
  return best;
}

interface Reading {
  fill: number;
  coverage: number;
}

/** `rows[i][k]`: ô thứ k của hàng i. Cả khối được căn trước, rồi từng hàng. */
function measureBlock(sample: Sample, black: number, rows: readonly Point[][], r: number, reachX: number, reachY: number): Reading[][] {
  const block = register(sample, rows.flat(), r, { x: 0, y: 0 }, reachX, reachY, 3);
  return rows.map((row) => {
    const shift = register(sample, row, r, block, 6, 6, 1);
    return row.map((bubble) => {
      const c = { x: bubble.x + shift.x, y: bubble.y + shift.y };
      const around: number[] = [];
      for (let dy = -30; dy <= 30; dy += 4) for (let dx = -30; dx <= 30; dx += 4) around.push(sample(0, c.x + dx, c.y + dy));
      around.sort((a, b) => a - b);
      const paper = around[Math.floor(around.length * 0.7)]!;
      const inner = r * 0.65;
      let sum = 0;
      let dark = 0;
      let total = 0;
      for (let dy = -inner; dy <= inner; dy += inner / 5) {
        for (let dx = -inner; dx <= inner; dx += inner / 5) {
          if (dx * dx + dy * dy > inner * inner) continue;
          const d = Math.min(1, Math.max(0, (paper - sample(0, c.x + dx, c.y + dy)) / Math.max(20, paper - black)));
          sum += d;
          total++;
          if (d > 0.3) dark++;
        }
      }
      return { fill: sum / total, coverage: dark / total };
    });
  });
}

/** Mực in sẵn của một loại ô (chữ A, số 3…): mức của những ô nhạt nhất trên chính tờ phiếu. */
const printed = (same: readonly Reading[]) => {
  const fills = same.map((b) => b.fill).sort((a, b) => a - b);
  return fills[Math.floor(fills.length * 0.2)]!;
};

/**
 * Trạng thái các ô của một câu hoặc một cột. Như `readSheet`: ô "trống" mà đậm hơn hẳn các ô cùng
 * nhóm (chì bị loá) thì không được coi là trống.
 */
function states(group: readonly Reading[], bases: readonly number[]): ("full" | "partial" | "empty")[] {
  const nets = group.map(({ fill }, k) => (fill - bases[k]!) / (1 - bases[k]!));
  const sorted = [...nets].sort((a, b) => a - b);
  const usual = sorted[Math.floor((sorted.length - 1) / 2)]!;
  return group.map(({ coverage }, k) => {
    const net = nets[k]!;
    if (net >= FULL_FROM && coverage >= FULL_COVERAGE) return "full";
    return net < EMPTY_BELOW && net <= usual + INSIDE_INK ? "empty" : "partial";
  });
}

export interface PaperMcqRead {
  codes: Record<keyof typeof CODES, { value: string; uncertain: boolean }>;
  answers: { questionNo: number; selected: string; uncertain: boolean }[];
}

const ANSWER_BLOCKS = ANSWER_X.flatMap((xs) => [0, 1, 2, 3].map((b) => ANSWER_Y.slice(b * 5, b * 5 + 5).map((y) => xs.map((x) => ({ x, y })))));

/** Thử cả bốn chiều đặt phiếu, lấy chiều mà vòng in nằm đúng chỗ nhất. */
function orient(image: Rgb): Sample | undefined {
  const corners = findMarkers(image);
  if (!corners) return undefined;
  let best: { sample: Sample; score: number } | undefined;
  for (let turn = 0; turn < 4; turn++) {
    const h = solveHomography(MARKERS, corners.map((_, i) => corners[(i + turn) % 4]!));
    if (!h) continue;
    const sample = sampler(image, h);
    const score = ANSWER_BLOCKS.reduce((sum, rows) => sum + register(sample, rows.flat(), ANSWER_RADIUS, { x: 0, y: 0 }, 18, 18, 6).score, 0);
    if (!best || score < best.score) best = { sample, score };
  }
  return best?.sample;
}

export function readPaperMcq(image: Rgb): PaperMcqRead | undefined {
  const sample = orient(image);
  if (!sample) return undefined;
  const black = MARKERS.reduce((sum, m) => sum + sample(0, m.x, m.y), 0) / 4;

  const code = (columns: Point[][]) => {
    // Hàng của khối là chữ số, để cả lưới được căn một lần.
    const rows = DIGIT_Y.map((_, d) => columns.map((c) => c[d]!));
    const readings = measureBlock(sample, black, rows, DIGIT_RADIUS, 14, 21);
    const base = readings.map(printed);
    let uncertain = false;
    const value = columns
      .map((_, c) => {
        const found = states(readings.map((row) => row[c]!), base);
        const full = found.flatMap((s, digit) => (s === "full" ? [digit] : []));
        if (full.length !== 1 || found.includes("partial")) uncertain = true;
        return full.length === 1 ? String(full[0]) : "?";
      })
      .join("");
    return { value, uncertain };
  };

  const rows = ANSWER_BLOCKS.flatMap((block) => measureBlock(sample, black, block, ANSWER_RADIUS, 24, 24));
  const base = [0, 1, 2, 3].map((k) => printed(rows.map((row) => row[k]!)));
  const answers = rows.map((row, i) => {
    const found = states(row, base);
    return {
      questionNo: i + 1,
      selected: found.map((s, k) => (s === "full" ? "ABCD"[k] : "")).join(""),
      uncertain: found.includes("partial"),
    };
  });
  return {
    codes: { examClassCode: code(CODES.examClassCode), studentCode: code(CODES.studentCode), testSetCode: code(CODES.testSetCode) },
    answers,
  };
}
