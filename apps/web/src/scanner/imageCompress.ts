import type { ScanPhonePayload } from "./types";

const MAX_ENCODED_JPEG_BYTES = 68 * 1024;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function drawGrayscaleToCanvas(
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  maxDim: number,
): HTMLCanvasElement {
  const longest = Math.max(srcW, srcH);
  const scale = longest > maxDim ? maxDim / longest : 1;
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Trình duyệt không hỗ trợ canvas 2D.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
    data[i] = lum;
    data[i + 1] = lum;
    data[i + 2] = lum;
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Không nén được ảnh JPEG."))),
      "image/jpeg",
      quality,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Compresses an image or video frame into a grayscale JPEG that fits safely inside the
 * relay's 128 KB encrypted scan limit (ADR 0006).
 * Tries descending dimensions and qualities until the payload fits under `maxJpegBytes`.
 */
export async function compressSourceToScanPayload(
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  fileName: string,
  maxJpegBytes = MAX_ENCODED_JPEG_BYTES,
): Promise<ScanPhonePayload> {
  if (srcW <= 0 || srcH <= 0) {
    throw new Error("Ảnh không có kích thước hợp lệ.");
  }

  const profiles: Array<{ maxDim: number; qualities: number[] }> = [
    { maxDim: 1400, qualities: [0.76, 0.64, 0.52] },
    { maxDim: 1200, qualities: [0.68, 0.56, 0.44] },
    { maxDim: 1000, qualities: [0.6, 0.48, 0.36] },
    { maxDim: 800, qualities: [0.55, 0.42, 0.32] },
  ];

  let lastBytes: Uint8Array | null = null;
  let lastW = srcW;
  let lastH = srcH;

  for (const profile of profiles) {
    const canvas = drawGrayscaleToCanvas(source, srcW, srcH, profile.maxDim);
    lastW = canvas.width;
    lastH = canvas.height;
    for (const quality of profile.qualities) {
      const bytes = await canvasToJpegBytes(canvas, quality);
      lastBytes = bytes;
      if (bytes.byteLength <= maxJpegBytes) {
        return {
          v: 1,
          fileName,
          capturedAt: new Date().toISOString(),
          mime: "image/jpeg",
          imageBase64: bytesToBase64(bytes),
          width: canvas.width,
          height: canvas.height,
        };
      }
    }
  }

  if (lastBytes) {
    return {
      v: 1,
      fileName,
      capturedAt: new Date().toISOString(),
      mime: "image/jpeg",
      imageBase64: bytesToBase64(lastBytes),
      width: lastW,
      height: lastH,
    };
  }
  throw new Error("Không nén được ảnh phiếu.");
}

export async function compressFileToScanPayload(file: File): Promise<ScanPhonePayload> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Không mở được tệp ảnh này."));
      el.src = url;
    });
    return await compressSourceToScanPayload(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      file.name || `phieu-${Date.now()}.jpg`,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function compressVideoToScanPayload(video: HTMLVideoElement): Promise<ScanPhonePayload> {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error("Camera chưa sẵn sàng. Chờ một chút rồi chụp lại.");
  }
  return compressSourceToScanPayload(
    video,
    video.videoWidth,
    video.videoHeight,
    `phieu-camera-${Date.now()}.jpg`,
  );
}
