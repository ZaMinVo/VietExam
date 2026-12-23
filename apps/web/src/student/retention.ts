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

export interface StudentCleanupInput {
  attempts: readonly StudentAttemptRecord[];
  examKeys: readonly string[];
  revealKeys: readonly string[];
  nowMs?: number;
  keepSessionId?: string;
}

export interface StudentCleanupPlan {
  deleteAttemptIds: string[];
  deleteExamKeys: string[];
  deleteRevealKeys: string[];
  deletedIds: string[];
}

/**
 * Lập kế hoạch dọn phiên hết hạn (≥ 7 ngày, trừ bài chờ gửi < 24 giờ)
 * và bản ghi mồ côi trong exams/reveals không có attempts tương ứng.
 */
export function planExpiredStudentCleanup(input: StudentCleanupInput): StudentCleanupPlan {
  const nowMs = input.nowMs ?? Date.now();
  const knownAttemptIds = new Set<string>();
  const deleteAttemptIds: string[] = [];
  const deletedSet = new Set<string>();

  for (const record of input.attempts) {
    knownAttemptIds.add(record.session_id);
    if (shouldDeleteStudentAttempt(record, nowMs)) {
      deleteAttemptIds.push(record.session_id);
      deletedSet.add(record.session_id);
    }
  }

  const shouldDeleteKey = (key: string): boolean => {
    if (deletedSet.has(key)) return true;
    if (knownAttemptIds.has(key)) return false;
    return key !== input.keepSessionId;
  };

  const deleteExamKeys = input.examKeys.filter(shouldDeleteKey);
  const deleteRevealKeys = input.revealKeys.filter(shouldDeleteKey);
  for (const key of deleteExamKeys) deletedSet.add(key);
  for (const key of deleteRevealKeys) deletedSet.add(key);

  return {
    deleteAttemptIds,
    deleteExamKeys,
    deleteRevealKeys,
    deletedIds: [...deletedSet],
  };
}
