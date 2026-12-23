import type { StoredLiveSession } from "./storage";

export const TEACHER_RETENTION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export function findOldTeacherSessions(
  sessions: readonly StoredLiveSession[],
  nowMs = Date.now(),
): StoredLiveSession[] {
  const cutoffMs = TEACHER_RETENTION_DAYS * DAY_MS;
  return sessions.filter((session) => {
    const createdMs = Date.parse(session.created_at);
    return Number.isFinite(createdMs) && nowMs - createdMs >= cutoffMs;
  });
}

export function isSessionUnexpired(session: Pick<StoredLiveSession, "expires_at">, nowMs = Date.now()): boolean {
  const expiresMs = Date.parse(session.expires_at);
  if (!Number.isFinite(expiresMs)) return true;
  return expiresMs > nowMs;
}

export interface ClearAllClassResolution {
  clearActiveSession: boolean;
  notice: string | null;
  error: string | null;
}

export function resolveClearAllClassResult(
  activeSessionId: string | null,
  deletedIds: readonly string[],
  failed: readonly Pick<StoredLiveSession, "session_id" | "expires_at">[],
): ClearAllClassResolution {
  if (failed.length === 0) {
    return {
      clearActiveSession: true,
      notice: "Đã xóa toàn bộ dữ liệu lớp (kho đề được giữ nguyên).",
      error: null,
    };
  }
  const expiresSummary = failed.map((s) => `${s.session_id} (${s.expires_at})`).join(", ");
  const clearActiveSession = activeSessionId !== null && deletedIds.includes(activeSessionId);
  const deletedPrefix =
    deletedIds.length > 0
      ? `Đã xóa bài trên máy và ${deletedIds.length} phiên`
      : "Đã xóa bài trên máy";
  return {
    clearActiveSession,
    notice: null,
    error: `${deletedPrefix}, nhưng chưa xóa được ${failed.length} phiên trên relay (đang giữ lại để thử lại). Bản mã trên máy chủ tự xóa trước: ${expiresSummary}.`,
  };
}
