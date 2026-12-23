import { MAX_DOCX_BYTES } from "@vietexam/core/import/docx";
import type { ImportResult } from "@vietexam/core/import/csv";
import type { ParseWarning } from "@vietexam/core/schema";
import type { DocxWorkerRequest, DocxWorkerResponse } from "./docxWorker";

let nextRequestId = 1;

function createTooLargeResult(byteLength: number, name: string): ImportResult {
  const warning: ParseWarning = {
    code: "FILE_TOO_LARGE",
    severity: "error",
    locator: name,
    message: `Tệp .docx vượt giới hạn 20 MB (${(byteLength / (1024 * 1024)).toFixed(1)} MB).`,
  };
  return { questions: [], warnings: [warning] };
}

/**
 * Chạy `importDocx` trong một Web Worker riêng để không khóa luồng giao diện.
 * Sau mỗi lần xử lý, worker được kết thúc ngay để giải phóng bộ nhớ đã dùng khi giải nén/parse XML.
 */
export function importDocxInWorker(bytes: Uint8Array, name: string): Promise<ImportResult> {
  if (bytes.byteLength > MAX_DOCX_BYTES) {
    return Promise.resolve(createTooLargeResult(bytes.byteLength, name));
  }

  return new Promise<ImportResult>((resolve, reject) => {
    const id = nextRequestId++;
    const worker = new Worker(new URL("./docxWorker.ts", import.meta.url), { type: "module" });

    const cleanup = () => {
      worker.terminate();
    };

    worker.addEventListener("message", (event: MessageEvent<DocxWorkerResponse>) => {
      const data = event.data;
      if (data.id !== id) return;
      cleanup();
      if (data.ok) {
        resolve(data.result);
      } else {
        reject(new Error(data.error));
      }
    });

    worker.addEventListener("error", (event: ErrorEvent) => {
      cleanup();
      reject(new Error(event.message || "Không thể khởi chạy tiến trình xử lý .docx."));
    });

    worker.addEventListener("messageerror", () => {
      cleanup();
      reject(new Error("Không thể nhận kết quả từ tiến trình xử lý .docx."));
    });

    const isExactView = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
    const payload = isExactView ? bytes : bytes.slice();
    const request: DocxWorkerRequest = { id, bytes: payload, name };
    worker.postMessage(request, [payload.buffer]);
  });
}
