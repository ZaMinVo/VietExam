import { importDocx, type DocxImportResult } from "@vietexam/core/import/docx";

export interface DocxWorkerRequest {
  id: number;
  bytes: Uint8Array;
  name: string;
}

export type DocxWorkerResponse =
  | { id: number; ok: true; result: DocxImportResult }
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
