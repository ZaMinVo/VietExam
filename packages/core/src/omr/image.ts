// Grey image, adaptive threshold and the search for dark square blobs.

import type { ImageLike, Point } from "./types";

export interface Gray {
  width: number;
  height: number;
  data: Uint8Array;
}

const MAX_WORKING_SIDE = 2200;

/** Luma, box-averaged down by a whole factor so a phone photo costs no more than a webcam frame. */
export function toGray(image: ImageLike): { gray: Gray; factor: number } {
  const factor = Math.max(1, Math.ceil(Math.max(image.width, image.height) / MAX_WORKING_SIDE));
  const width = Math.floor(image.width / factor);
  const height = Math.floor(image.height / factor);
  const data = new Uint8Array(width * height);
  const src = image.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = 0; dy < factor; dy++) {
        let i = ((y * factor + dy) * image.width + x * factor) * 4;
        for (let dx = 0; dx < factor; dx++, i += 4) sum += src[i]! * 77 + src[i + 1]! * 150 + src[i + 2]! * 29;
      }
      data[y * width + x] = sum / (factor * factor * 256);
    }
  }
  return { gray: { width, height, data }, factor };
}

/** Noise over contrast above which a photo is smoothed, by one and by two pixels. */
const NOISY = 0.06;
const VERY_NOISY = 0.12;

/**
 * Grain of a photo taken in poor light, as a share of the step from ink to paper. The median step
 * between neighbours ignores edges, which are few.
 */
function grain({ width, height, data }: Gray): number {
  const steps = new Uint32Array(256);
  const levels = new Uint32Array(256);
  let count = 0;
  for (let y = 0; y < height; y += 3) {
    for (let x = 0; x + 1 < width; x += 3) {
      const at = y * width + x;
      steps[Math.abs(data[at]! - data[at + 1]!)]!++;
      levels[data[at]!]!++;
      count++;
    }
  }
  const quantile = (histogram: Uint32Array, share: number) => {
    let seen = 0;
    let value = 0;
    while (value < 255 && (seen += histogram[value]!) < count * share) value++;
    return value;
  };
  // Median |difference| of two noisy pixels is 0.954 of the noise of one.
  return quantile(steps, 0.5) / 0.954 / Math.max(20, quantile(levels, 0.9) - quantile(levels, 0.02));
}

/** A box average over a grainy photo, so that grain is not taken for pencil. Clean photos pass as is. */
export function denoise(gray: Gray): Gray {
  const level = grain(gray);
  const reach = level > VERY_NOISY ? 2 : level > NOISY ? 1 : 0;
  if (reach === 0) return gray;
  const { width, height } = gray;
  let from = gray.data;
  for (const [step, length, lines, stride] of [[1, width, height, width], [width, height, width, 1]] as const) {
    const to = new Uint8Array(from.length);
    for (let line = 0; line < lines; line++) {
      const start = line * stride;
      for (let i = 0; i < length; i++) {
        let sum = 0;
        for (let k = -reach; k <= reach; k++) sum += from[start + Math.min(length - 1, Math.max(0, i + k)) * step]!;
        to[start + i * step] = Math.round(sum / (2 * reach + 1));
      }
    }
    from = to;
  }
  return { width, height, data: from };
}

/** 1 where a pixel is clearly darker than its neighbourhood. */
function darkMask({ width, height, data }: Gray): Uint8Array {
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[y * width + x]!;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1]! + row;
    }
  }
  const reach = Math.max(8, Math.round(Math.min(width, height) / 16));
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - reach);
    const y1 = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - reach);
      const x1 = Math.min(width, x + reach + 1);
      const sum =
        integral[y1 * stride + x1]! - integral[y0 * stride + x1]! - integral[y1 * stride + x0]! + integral[y0 * stride + x0]!;
      if (data[y * width + x]! * (x1 - x0) * (y1 - y0) < sum * 0.72) mask[y * width + x] = 1;
    }
  }
  return mask;
}

export interface Blob extends Point {
  area: number;
}

/** Solid, roughly square dark blobs, largest first. A tilted square still qualifies. */
export function findSquares(gray: Gray, limit: number): Blob[] {
  const { width, height } = gray;
  const mask = darkMask(gray);
  const stack = new Int32Array(width * height);
  const side = Math.min(width, height);
  const minArea = (side * 0.01) ** 2;
  const maxArea = (side * 0.15) ** 2;
  const found: Blob[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    let top = 0;
    let area = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    const push = (i: number) => {
      mask[i] = 0;
      stack[top++] = i;
    };
    push(start);
    while (top > 0) {
      const i = stack[--top]!;
      const x = i % width;
      const y = (i - x) / width;
      area++;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      if (x > 0 && mask[i - 1]) push(i - 1);
      if (x < width - 1 && mask[i + 1]) push(i + 1);
      if (y > 0 && mask[i - width]) push(i - width);
      if (y < height - 1 && mask[i + width]) push(i + width);
    }
    if (area < minArea || area > maxArea) continue;
    const x = sx / area;
    const y = sy / area;
    const vx = sxx / area - x * x;
    const vy = syy / area - y * y;
    const cov = sxy / area - x * y;
    // A solid square has var x + var y = area / 6; hollow or stringy shapes spread much further.
    const spread = (vx + vy) / area;
    const root = Math.hypot((vx - vy) / 2, cov);
    const elongation = ((vx + vy) / 2 - root) / ((vx + vy) / 2 + root);
    if (spread > 0.145 && spread < 0.195 && elongation > 0.45) found.push({ x: x + 0.5, y: y + 0.5, area });
  }
  return found.sort((a, b) => b.area - a.area).slice(0, limit);
}
