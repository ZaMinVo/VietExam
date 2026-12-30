import { readExamSheet, readSheet, type ExamReadResult } from "@vietexam/core/omr/read";
import type { ImageLike, ReadResult } from "@vietexam/core/omr/types";

export interface OmrWorkerRequest {
  id: number;
  width: number;
  height: number;
  /** Buffer RGBA (Uint8ClampedArray/Uint8Array) được transfer để không copy. */
  buffer: ArrayBuffer;
  /** "classic" (mặc định, phiếu 1–50 câu) hoặc "exam" (phiếu THPT/định kỳ 51–57). */
  mode?: "classic" | "exam";
}

export interface OmrWorkerResponse {
  id: number;
  result: ReadResult | ExamReadResult;
  elapsedMs: number;
}

self.addEventListener("message", (event: MessageEvent<OmrWorkerRequest>) => {
  const { id, width, height, buffer, mode } = event.data;
  const started = performance.now();
  try {
    const image: ImageLike = {
      width,
      height,
      data: new Uint8ClampedArray(buffer),
    };
    const result = mode === "exam" ? readExamSheet(image) : readSheet(image);
    const elapsedMs = Math.round(performance.now() - started);
    const reply: OmrWorkerResponse = { id, result, elapsedMs };
    self.postMessage(reply);
  } catch (err) {
    const elapsedMs = Math.round(performance.now() - started);
    const message =
      err instanceof Error
        ? `Không đọc được ảnh phiếu: ${err.message}`
        : "Không đọc được ảnh phiếu. Vui lòng chụp lại rõ nét hơn.";
    const reply: OmrWorkerResponse = {
      id,
      result: { ok: false, error: { code: "BAD_IMAGE", message } },
      elapsedMs,
    };
    self.postMessage(reply);
  }
});
