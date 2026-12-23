import { importDocx } from "@vietexam/core/import/docx";
import type { ImportResult } from "@vietexam/core/import/csv";

export interface DocxWorkerRequest {
  id: number;
  bytes: Uint8Array;
  name: string;
}

export type DocxWorkerResponse =
  | { id: number; ok: true; result: ImportResult }
  | { id: number; ok: false; error: string };

self.addEventListener("message", (event: MessageEvent<DocxWorkerRequest>) => {
  const { id, bytes, name } = event.data;
  try {
    const result = importDocx(bytes, name);
    const reply: DocxWorkerResponse = { id, ok: true, result };
    self.postMessage(reply);
  } catch (err) {
    const error = err instanceof Error ? err.message : "Lỗi không xác định khi đọc tệp .docx.";
    const reply: DocxWorkerResponse = { id, ok: false, error };
    self.postMessage(reply);
  }
});
