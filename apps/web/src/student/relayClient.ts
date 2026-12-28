import { RelayHttpError, RelayNetworkError } from "../teacher/userError";
import type { RelayPutAttemptBody, RelaySessionResponse } from "./types";

export const MAX_ATTEMPT_PAYLOAD_BYTES = 64 * 1024;
export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    globalThis.clearTimeout(timer);
  });
}

export interface ParsedStudentLink {
  sessionId: string;
  key: string;
  relayBase: string;
}

// Địa chỉ relay cố định lúc build (nếu cấu hình); không nhận ?relay= từ URL để tránh gửi bài sang máy lạ.
const BUILD_TIME_RELAY_URL = "";

/**
 * Đọc link QR học sinh mà không bao giờ gửi phần `#k=` lên server.
 * Hỗ trợ hai dạng:
 * - `/s/<session_id>#k=<base64url>`
 * - `/student?session=<session_id>#k=<base64url>`
 * Bỏ qua mọi tham số `?relay=` trong URL; chỉ dùng `VITE_RELAY_URL` (lúc build) hoặc cùng origin.
 */
export function parseStudentLink(href: string): ParsedStudentLink | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  let sessionId = "";
  const pathMatch = url.pathname.match(/^\/s\/([^/]+)\/?$/);
  if (pathMatch?.[1]) {
    sessionId = decodeURIComponent(pathMatch[1]);
  } else if (url.pathname === "/student" || url.pathname === "/student/") {
    sessionId = url.searchParams.get("session")?.trim() ?? "";
  }

  if (!sessionId) return null;

  const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  const hashParams = new URLSearchParams(hash);
  const key = hashParams.get("k")?.trim() ?? "";
  if (!key) return null;

  const relayBase = (BUILD_TIME_RELAY_URL || url.origin).replace(/\/+$/, "");

  return { sessionId, key, relayBase };
}

export function isStudentLocation(pathname: string, search: string): boolean {
  if (/^\/s\/[^/]+\/?$/.test(pathname)) return true;
  if (pathname === "/student" || pathname === "/student/") return true;
  const params = new URLSearchParams(search);
  return params.has("session");
}

function buildApiUrl(relayBase: string, path: string): string {
  return `${relayBase.replace(/\/+$/, "")}/v1${path}`;
}

export async function fetchSession(
  relayBase: string,
  sessionId: string,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<RelaySessionResponse> {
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
    throw new RelayNetworkError("Kiểm tra mạng.", { cause });
  }
  if (!res.ok) {
    throw new RelayHttpError(`Không tải được phiên thi (HTTP ${res.status}).`, res.status);
  }
  return (await res.json()) as RelaySessionResponse;
}

export type PutAttemptResult =
  | { ok: true; stored_seq: number }
  | { ok: false; status: number; closed: boolean; message: string };

export async function putAttemptSnapshot(
  relayBase: string,
  sessionId: string,
  attemptId: string,
  body: RelayPutAttemptBody,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<PutAttemptResult> {
  const encoded = JSON.stringify(body);
  const byteSize = new TextEncoder().encode(encoded).byteLength;
  if (byteSize > MAX_ATTEMPT_PAYLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      closed: false,
      message: `Bản ghi vượt giới hạn 64 KB (${Math.ceil(byteSize / 1024)} KB).`,
    };
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(
      buildApiUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}/attempts/${encodeURIComponent(attemptId)}`),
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
      closed: false,
      message: isAbort
        ? "Gửi bài quá thời gian chờ — bài làm đã lưu trên máy và sẽ tự gửi lại."
        : "Đang ngoại tuyến — bài làm đã lưu trên máy và sẽ tự gửi khi có mạng.",
    };
  }

  if (res.status === 409) {
    return {
      ok: false,
      status: 409,
      closed: true,
      message: "Phiên thi đã đóng nhận bài.",
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      closed: false,
      message: `Chưa gửi được bài (HTTP ${res.status}). Sẽ tự thử lại.`,
    };
  }

  const data = (await res.json()) as { stored_seq?: number };
  return {
    ok: true,
    stored_seq: typeof data.stored_seq === "number" ? data.stored_seq : body.seq,
  };
}
