import type { StudentAttemptRecord } from "./types";

export const STUDENT_RETENTION_DAYS = 7;
export const STUDENT_PENDING_GRACE_HOURS = 24;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function isPendingWithinGrace(record: StudentAttemptRecord, nowMs: number): boolean {
  if (record.pending_seq === null || record.session_closed) return false;
  const updatedMs = Date.parse(record.updated_at);
  if (!Number.isFinite(updatedMs)) return false;
  return nowMs - updatedMs < STUDENT_PENDING_GRACE_HOURS * HOUR_MS;
}

/** Không xóa bài còn chờ gửi trong vòng 24 giờ kể cả khi chuyển sang phiên khác. */
export function shouldPreserveOtherSession(record: StudentAttemptRecord, nowMs = Date.now()): boolean {
  return isPendingWithinGrace(record, nowMs);
}

/** Tự xóa sau 7 ngày kể từ updated_at, trừ khi còn bài chờ gửi trong vòng 24 giờ. */
export function shouldDeleteStudentAttempt(record: StudentAttemptRecord, nowMs = Date.now()): boolean {
  if (isPendingWithinGrace(record, nowMs)) return false;
  const updatedMs = Date.parse(record.updated_at);
  if (!Number.isFinite(updatedMs)) return false;
  return nowMs - updatedMs >= STUDENT_RETENTION_DAYS * DAY_MS;
}
