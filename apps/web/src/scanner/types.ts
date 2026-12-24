export interface ScanPhonePayload {
  v: 1;
  fileName: string;
  capturedAt: string;
  mime: "image/jpeg";
  /** Base64 JPEG (no data: prefix) compressed to fit within relay MAX_SCAN_BYTES (128 KB). */
  imageBase64: string;
  width: number;
  height: number;
}

export interface ScanExamMeta {
  v: 1;
  kind: "scan";
  title?: string;
  createdAt?: string;
}

export interface RelayScanSessionResponse {
  kind?: "scan" | "quiz";
  status: "open" | "closed";
  exam_ciphertext: string;
  reveal_ciphertext: string | null;
}

export interface RelayPutScanBody {
  seq: number;
  submitted: true;
  ciphertext: string;
}

export type ScanQueueStatus = "pending" | "sent" | "failed" | "closed";

export interface ScanQueueItem {
  attempt_id: string;
  session_id: string;
  seq: number;
  ciphertext: string;
  fileName: string;
  capturedAt: string;
  byteLength: number;
  status: ScanQueueStatus;
  attempts: number;
  lastError?: string;
}
