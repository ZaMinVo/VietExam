import { RelayHttpError, RelayNetworkError } from "../teacher/userError";
import type { RelayPutScanBody, RelayScanSessionResponse } from "./types";

/** Matches MAX_SCAN_BYTES in apps/relay/src/server.ts (ADR 0006). */
export const MAX_SCAN_PAYLOAD_BYTES = 128 * 1024;
export const DEFAULT_SCAN_TIMEOUT_MS = 15_000;

function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    globalThis.clearTimeout(timer);
  });
}

export interface ParsedScannerLink {
  sessionId: string;
  key: string;
  relayBase: string;
}

/**
 * Returns true if the URL path is the phone sheet-scanner route `/c/<session_id>`.
 */
export function isScannerLocation(pathname: string): boolean {
  return /^\/c\/[^/]+\/?$/.test(pathname);
}

/**
 * Parse phone scanner link `/c/<session_id>#k=<base64url>` without sending `#k=` to the server.
 * Ignores any `?relay=` query parameter and always uses the same origin.
 */
export function parseScannerLink(href: string): ParsedScannerLink | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const pathMatch = url.pathname.match(/^\/c\/([^/]+)\/?$/);
  const rawSessionId = pathMatch?.[1];
  if (!rawSessionId) return null;

  let sessionId: string;
  try {
    sessionId = decodeURIComponent(rawSessionId).trim();
  } catch {
    return null;
  }
  if (!sessionId) return null;

  const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  const hashParams = new URLSearchParams(hash);
  const key = hashParams.get("k")?.trim() ?? "";
  if (!key) return null;

  return {
    sessionId,
    key,
    relayBase: url.origin.replace(/\/+$/, ""),
  };
}

function buildApiUrl(relayBase: string, path: string): string {
  return `${relayBase.replace(/\/+$/, "")}/v1${path}`;
}

export function measureScanBodyBytes(body: RelayPutScanBody): number {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength;
}

export async function fetchScanSession(
  relayBase: string,
  sessionId: string,
  timeoutMs = DEFAULT_SCAN_TIMEOUT_MS,
): Promise<RelayScanSessionResponse> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      buildApiUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}`),
      {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
      },
      timeoutMs,
    );
  } catch (cause) {
    throw new RelayNetworkError("Không mở được phiên chụp phiếu vì mất kết nối. Kiểm tra mạng rồi thử lại.", { cause });
  }
  if (res.status === 404) {
    throw new RelayHttpError(
      "Không tìm thấy phiên nhận ảnh hoặc phiên đã bị xóa. Vui lòng quét lại mã QR.",
      res.status,
    );
  }
  if (!res.ok) {
    throw new RelayHttpError(`Không tải được phiên nhận ảnh (HTTP ${res.status}).`, res.status);
  }
  return (await res.json()) as RelayScanSessionResponse;
}

export type PutScanResult =
  | { ok: true; stored_seq: number }
  | {
      ok: false;
      status: number;
      retryable: boolean;
      stopSession: "not_found" | "closed" | null;
      message: string;
    };

export async function putScanSnapshot(
  relayBase: string,
  sessionId: string,
  attemptId: string,
  body: RelayPutScanBody,
  timeoutMs = DEFAULT_SCAN_TIMEOUT_MS,
): Promise<PutScanResult> {
  const encoded = JSON.stringify(body);
  const byteSize = new TextEncoder().encode(encoded).byteLength;
  if (byteSize > MAX_SCAN_PAYLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      retryable: false,
      stopSession: null,
      message: `Ảnh sau mã hóa vượt giới hạn 128 KB (${Math.ceil(byteSize / 1024)} KB). Hãy chụp lại gần hơn.`,
    };
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(
      buildApiUrl(
        relayBase,
        `/sessions/${encodeURIComponent(sessionId)}/attempts/${encodeURIComponent(attemptId)}`,
      ),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: encoded,
        cache: "no-store",
        credentials: "omit",
      },
      timeoutMs,
    );
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: 0,
      retryable: true,
      stopSession: null,
      message: isAbort
        ? "Gửi ảnh quá thời gian chờ — sẽ tự gửi lại."
        : "Đang ngoại tuyến — ảnh đã lưu trên máy và sẽ tự gửi khi có mạng.",
    };
  }

  if (res.status === 400) {
    return {
      ok: false,
      status: 400,
      retryable: false,
      stopSession: null,
      message: "Dữ liệu phiếu không hợp lệ (HTTP 400). Báo giáo viên kiểm tra.",
    };
  }
  if (res.status === 404) {
    return {
      ok: false,
      status: 404,
      retryable: false,
      stopSession: "not_found",
      message: "Phiên nhận ảnh không còn tồn tại. Vui lòng quét lại mã QR.",
    };
  }
  if (res.status === 409) {
    return {
      ok: false,
      status: 409,
      retryable: false,
      stopSession: "closed",
      message: "Phiên nhận ảnh đã đóng.",
    };
  }
  if (res.status === 413) {
    return {
      ok: false,
      status: 413,
      retryable: false,
      stopSession: null,
      message: "Ảnh quá lớn (HTTP 413). Hãy chụp lại hoặc giảm độ phân giải.",
    };
  }
  if (res.status === 429 || res.status === 507 || res.status === 503 || res.status >= 500) {
    return {
      ok: false,
      status: res.status,
      retryable: true,
      stopSession: null,
      message:
        res.status === 429
          ? "Máy chủ đang giới hạn tốc độ hoặc đủ 200 phiếu. Chờ rồi thử lại."
          : `Máy chủ tạm thời không nhận ảnh (HTTP ${res.status}). Sẽ tự thử lại.`,
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      retryable: true,
      stopSession: null,
      message: `Chưa gửi được ảnh (HTTP ${res.status}). Sẽ tự thử lại.`,
    };
  }

  const data = (await res.json()) as { stored_seq?: number };
  return {
    ok: true,
    stored_seq: typeof data.stored_seq === "number" ? data.stored_seq : body.seq,
  };
}
