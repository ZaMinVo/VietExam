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
