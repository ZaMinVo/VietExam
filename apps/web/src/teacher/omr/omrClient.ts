import type { ExamReadResult } from "@vietexam/core/omr/read";
import type { ImageLike, ReadResult } from "@vietexam/core/omr/types";
import type { OmrWorkerRequest, OmrWorkerResponse } from "./omrWorker";

export interface ScanWorkerOutput {
  result: ReadResult;
  elapsedMs: number;
}

export interface ExamScanWorkerOutput {
  result: ExamReadResult;
  elapsedMs: number;
}

let nextRequestId = 1;

/**
 * Chuẩn hóa số báo danh để so khớp (bỏ số 0 ở đầu, giữ "0" nếu toàn số 0).
 * Ví dụ: "000123" -> "123", "000000" -> "0".
 */
export function normalizeStudentCode(raw: string): string {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return trimmed;
  return trimmed.replace(/^0+/, "") || "0";
}

function runWorker<T extends ReadResult | ExamReadResult>(
  image: ImageLike,
  mode: "classic" | "exam",
): Promise<{ result: T; elapsedMs: number }> {
  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    const worker = new Worker(new URL("./omrWorker.ts", import.meta.url), { type: "module" });

    const cleanup = () => {
      worker.terminate();
    };

    worker.addEventListener("message", (event: MessageEvent<OmrWorkerResponse>) => {
      const data = event.data;
      if (data.id !== id) return;
      cleanup();
      resolve({ result: data.result as T, elapsedMs: data.elapsedMs });
    });

    worker.addEventListener("error", (event: ErrorEvent) => {
      cleanup();
      reject(new Error(event.message || "Không thể khởi chạy tiến trình đọc phiếu."));
    });

    worker.addEventListener("messageerror", () => {
      cleanup();
      reject(new Error("Không thể nhận kết quả từ tiến trình đọc phiếu."));
    });

    const copy = new Uint8ClampedArray(image.data.byteLength);
    copy.set(image.data);
    const request: OmrWorkerRequest = {
      id,
      width: image.width,
      height: image.height,
      buffer: copy.buffer,
      mode,
    };
    worker.postMessage(request, [copy.buffer]);
  });
}

/**
 * Chạy `readSheet` trong Web Worker riêng để không khóa giao diện.
 */
export function readSheetInWorker(image: ImageLike): Promise<ScanWorkerOutput> {
  return runWorker<ReadResult>(image, "classic");
}

/**
 * Chạy `readExamSheet` (mẫu 51–57) trong Web Worker riêng để không khóa giao diện.
 */
export function readExamSheetInWorker(image: ImageLike): Promise<ExamScanWorkerOutput> {
  return runWorker<ExamReadResult>(image, "exam");
}

const MAX_READ_DIMENSION = 1800;

function fitSize(width: number, height: number, maxDim = MAX_READ_DIMENSION): { w: number; h: number } {
  const longest = Math.max(width, height);
  if (longest <= maxDim) return { w: width, h: height };
  const scale = maxDim / longest;
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

function drawThumbnail(source: HTMLCanvasElement, maxWidth = 520): string {
  const scale = source.width > maxWidth ? maxWidth / source.width : 1;
  const thumb = document.createElement("canvas");
  thumb.width = Math.max(1, Math.round(source.width * scale));
  thumb.height = Math.max(1, Math.round(source.height * scale));
  const ctx = thumb.getContext("2d");
  if (!ctx) return "";
  ctx.drawImage(source, 0, 0, thumb.width, thumb.height);
  return thumb.toDataURL("image/jpeg", 0.72);
}

/**
 * Kiểm tra khung hình gần như đen hoàn toàn (thường gặp trên Electron desktop trước khi người dùng
 * bấm đồng ý quyền camera).
 */
export function isBlankCameraFrame(image: ImageLike): boolean {
  const { width, height, data } = image;
  const totalPixels = width * height;
  if (totalPixels === 0) return true;
  const step = Math.max(1, Math.floor(totalPixels / 2000));
  let sum = 0;
  let maxLum = 0;
  let count = 0;
  for (let p = 0; p < totalPixels; p += step) {
    const i = p * 4;
    const lum = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
    sum += lum;
    if (lum > maxLum) maxLum = lum;
    count++;
  }
  const avg = count > 0 ? sum / count : 0;
  return avg < 8 && maxLum < 20;
}

export interface DecodedSheetImage {
  image: ImageLike;
  thumbnailUrl: string;
  width: number;
  height: number;
}

export async function decodeFileToSheetImage(
  file: File,
  opts?: { maxNaturalDimension?: number },
): Promise<DecodedSheetImage> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Không mở được tệp ảnh này."));
      el.src = url;
    });
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (
      opts?.maxNaturalDimension &&
      (naturalW > opts.maxNaturalDimension || naturalH > opts.maxNaturalDimension)
    ) {
      throw new Error(
        `Ảnh quá lớn (${naturalW}×${naturalH} px, vượt giới hạn ${opts.maxNaturalDimension} px mỗi chiều).`,
      );
    }
    const { w, h } = fitSize(naturalW, naturalH);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Trình duyệt không hỗ trợ canvas 2D để đọc ảnh.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    return {
      image: { width: w, height: h, data: imageData.data },
      thumbnailUrl: drawThumbnail(canvas),
      width: w,
      height: h,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function captureVideoFrame(video: HTMLVideoElement): (DecodedSheetImage & { isBlank: boolean }) | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return null;
  const { w, h } = fitSize(video.videoWidth, video.videoHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const image: ImageLike = { width: w, height: h, data: imageData.data };
  const isBlank = isBlankCameraFrame(image);
  return {
    image,
    thumbnailUrl: isBlank ? "" : drawThumbnail(canvas),
    width: w,
    height: h,
    isBlank,
  };
}
