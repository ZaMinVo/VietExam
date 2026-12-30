/// <reference types="vite/client" />
import { RelayHttpError, RelayNetworkError } from "../userError";
import type { LiveCounts } from "./types";

export { RelayHttpError };

export interface CreateSessionResponse {
  session_id: string;
  teacher_token: string;
  join_url_base: string;
  expires_at: string;
}

export interface RelayAttemptItem {
  attempt_id: string;
  seq: number;
  submitted: boolean;
  ciphertext: string;
  /** Thứ tự tăng dần trên relay (không nhất thiết liên tiếp); vắng mặt ở relay cũ. */
  rev?: number;
}

export interface ListAttemptsResponse {
  items: RelayAttemptItem[];
  cursor: string;
}

function httpOrigin(value: string | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
  } catch {
    return "";
  }
}

/**
 * Trả về địa chỉ relay mặc định từ origin hiện tại.
 * Trong app desktop (ví dụ scheme `app://vietexam`), origin không phải http(s)
 * nên dùng `VITE_DEFAULT_RELAY_URL` (lúc build); không có biến thì để trống cho giáo viên tự nhập.
 */
export function defaultRelayUrl(locationOrigin?: string): string {
  if (!locationOrigin) return "";
  return httpOrigin(locationOrigin) || httpOrigin(import.meta.env.VITE_DEFAULT_RELAY_URL);
}

const RELAY_UNREACHABLE = "Không kết nối được máy chủ thi. Kiểm tra mạng và địa chỉ relay.";

function buildUrl(relayBase: string, path: string): string {
  return `${relayBase.replace(/\/+$/, "")}/v1${path}`;
}

/** `fetch` chỉ ném khi không tới được máy chủ (mất mạng, CORS, bị hủy vì quá giờ). */
async function reach(url: string, init: RequestInit, message = RELAY_UNREACHABLE, op?: "ack"): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (cause) {
    throw new RelayNetworkError(message, { cause, ...(op ? { op } : {}) });
  }
}

function authHeaders(teacherToken: string, json = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${teacherToken}`,
  };
  if (json) headers["Content-Type"] = "application/json";
  return headers;
}

export async function createLiveSession(
  relayBase: string,
  body: { exam_ciphertext: string; ends_at: string; kind?: "quiz" | "scan" },
): Promise<CreateSessionResponse> {
  const res = await reach(buildUrl(relayBase, "/sessions"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    credentials: "omit",
  });
  if (!res.ok) {
    throw new RelayHttpError(`Không tạo được phiên trên relay (HTTP ${res.status}).`, res.status);
  }
  return (await res.json()) as CreateSessionResponse;
}

/**
 * Mở luồng SSE `/v1/sessions/:id/live` bằng fetch() để gửi được header
 * `Authorization: Bearer <teacher_token>` (EventSource gốc không hỗ trợ header tùy chỉnh).
 */
export function subscribeLiveCounts(
  relayBase: string,
  sessionId: string,
  teacherToken: string,
  onCounts: (counts: LiveCounts) => void,
  onStatus: (status: "connected" | "reconnecting" | "closed") => void,
): () => void {
  const controller = new AbortController();
  let stopped = false;
  let reconnectTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer !== null) return;
    onStatus("reconnecting");
    reconnectTimer = globalThis.setTimeout(() => {
      reconnectTimer = null;
      if (!stopped) void connect();
    }, 1500);
  };

  const connect = async () => {
    try {
      const res = await fetch(buildUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}/live`), {
        method: "GET",
        headers: authHeaders(teacherToken),
        signal: controller.signal,
        cache: "no-store",
        credentials: "omit",
      });
      // Phiên không tồn tại hoặc mã giáo viên không hợp lệ thì dừng nối lại.
      if (res.status === 401 || res.status === 404) {
        if (!stopped) {
          stopped = true;
          onStatus("closed");
        }
        return;
      }
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }
      onStatus("connected");
      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const chunk = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          for (const line of chunk.split(/\r?\n/)) {
            if (line.startsWith("data:")) {
              const raw = line.slice(5).trim();
              if (!raw) continue;
              try {
                const parsed = JSON.parse(raw) as Partial<LiveCounts>;
                if (typeof parsed.joined === "number" && typeof parsed.submitted === "number") {
                  onCounts({ joined: parsed.joined, submitted: parsed.submitted });
                }
              } catch {
                // Bỏ qua sự kiện không hợp lệ.
              }
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
      // Luồng SSE kết thúc êm (ví dụ hết thời gian đoạn trên Netlify/Supabase) thì tự nối lại.
      if (!stopped) scheduleReconnect();
    } catch {
      if (stopped) return;
      scheduleReconnect();
    }
  };

  void connect();

  return () => {
    stopped = true;
    if (reconnectTimer !== null) {
      globalThis.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    controller.abort();
  };
}

export async function pullAttempts(
  relayBase: string,
  sessionId: string,
  teacherToken: string,
  afterCursor: string,
): Promise<ListAttemptsResponse> {
  const res = await reach(
    buildUrl(
      relayBase,
      `/sessions/${encodeURIComponent(sessionId)}/attempts?after=${encodeURIComponent(afterCursor)}`,
    ),
    {
      method: "GET",
      headers: authHeaders(teacherToken),
      cache: "no-store",
      credentials: "omit",
    },
  );
  if (!res.ok) {
    throw new RelayHttpError(`Không kéo được bài làm (HTTP ${res.status}).`, res.status);
  }
  return (await res.json()) as ListAttemptsResponse;
}

export async function ackAttempts(
  relayBase: string,
  sessionId: string,
  teacherToken: string,
  attemptIds: { attempt_id: string; seq: number }[],
): Promise<{ deleted: number }> {
  const res = await reach(buildUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}/ack`), {
    method: "POST",
    headers: authHeaders(teacherToken, true),
    body: JSON.stringify({ attempt_ids: attemptIds }),
    cache: "no-store",
    credentials: "omit",
  }, RELAY_UNREACHABLE, "ack");
  if (!res.ok) {
    throw new RelayHttpError(`Không gửi được ack (HTTP ${res.status}).`, res.status);
  }
  return (await res.json()) as { deleted: number };
}

export async function publishReveal(
  relayBase: string,
  sessionId: string,
  teacherToken: string,
  revealCiphertext: string,
): Promise<void> {
  const res = await reach(buildUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}/reveal`), {
    method: "POST",
    headers: authHeaders(teacherToken, true),
    body: JSON.stringify({ reveal_ciphertext: revealCiphertext }),
    cache: "no-store",
    credentials: "omit",
  });
  if (!res.ok) {
    throw new RelayHttpError(`Không công bố được đáp án (HTTP ${res.status}).`, res.status);
  }
}

export async function closeLiveSession(
  relayBase: string,
  sessionId: string,
  teacherToken: string,
  options?: { timeoutMs?: number },
): Promise<void> {
  const controller = options?.timeoutMs ? new AbortController() : null;
  const timer = controller
    ? globalThis.setTimeout(() => controller.abort(), options!.timeoutMs)
    : null;
  try {
    const res = await reach(buildUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}/close`), {
      method: "POST",
      headers: authHeaders(teacherToken),
      cache: "no-store",
      credentials: "omit",
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) {
      throw new RelayHttpError(`Không đóng được phiên (HTTP ${res.status}).`, res.status);
    }
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }
}

/**
 * Đóng phiên nhận ảnh cho sổ phiên: chỉ coi là đã đóng khi HTTP 200
 * hoặc HTTP 404 với thân JSON `{"error":"not_found"}`.
 */
export async function closeScanSessionForLedger(
  relayBase: string,
  sessionId: string,
  teacherToken: string,
  options?: { timeoutMs?: number },
): Promise<"closed" | "not_found"> {
  const timeoutMs = options?.timeoutMs ?? 4_000;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await reach(buildUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}/close`), {
      method: "POST",
      headers: authHeaders(teacherToken),
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    if (res.status === 200) return "closed";
    if (res.status === 404) {
      try {
        const body = (await res.json()) as { error?: unknown } | null;
        if (body && typeof body === "object" && body.error === "not_found") {
          return "not_found";
        }
      } catch {
        // 404 không phải JSON {"error":"not_found"} (ví dụ trang HTML proxy) -> giữ dòng sổ để thử lại.
      }
      throw new RelayHttpError("Không xác nhận được trạng thái phiên (HTTP 404).", 404);
    }
    throw new RelayHttpError(`Không đóng được phiên (HTTP ${res.status}).`, res.status);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function deleteLiveSession(
  relayBase: string,
  sessionId: string,
  teacherToken: string,
): Promise<void> {
  const res = await reach(buildUrl(relayBase, `/sessions/${encodeURIComponent(sessionId)}`), {
    method: "DELETE",
    headers: authHeaders(teacherToken),
    cache: "no-store",
    credentials: "omit",
  });
  if (!res.ok && res.status !== 204 && res.status !== 404) {
    throw new RelayHttpError(`Không xóa được phiên (HTTP ${res.status}).`, res.status);
  }
}
