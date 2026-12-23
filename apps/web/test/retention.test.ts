import { describe, expect, it } from "vitest";
import {
  findOldTeacherSessions,
  isSessionUnexpired,
  resolveClearAllClassResult,
  TEACHER_RETENTION_DAYS,
} from "../src/teacher/retention";
import {
  planExpiredStudentCleanup,
  shouldDeleteStudentAttempt,
  shouldPreserveOtherSession,
  STUDENT_PENDING_GRACE_HOURS,
  STUDENT_RETENTION_DAYS,
} from "../src/student/retention";
import type { StoredLiveSession } from "../src/teacher/storage";
import type { StudentAttemptRecord } from "../src/student/types";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = Date.parse("2026-12-23T12:00:00.000Z");

function makeSession(overrides: Partial<StoredLiveSession>): StoredLiveSession {
  return {
    session_id: "s1",
    teacher_token: "tok",
    key_string: "key",
    relay_base: "http://127.0.0.1:8787",
    join_link: "http://127.0.0.1:4173/s/s1#k=key",
    title: "Test",
    variant_code: "101",
    ends_at: new Date(NOW + HOUR_MS).toISOString(),
    expires_at: new Date(NOW + DAY_MS).toISOString(),
    created_at: new Date(NOW).toISOString(),
    status: "open",
    revealed: false,
    question_count: 10,
    reveal_payload: { answers: {} },
    cursor: "0",
    ...overrides,
  };
}

function makeAttempt(overrides: Partial<StudentAttemptRecord>): StudentAttemptRecord {
  return {
    session_id: "s1",
    attempt_id: "a1",
    student_code: "HS-01",
    variant_code: "101",
    current_seq: 1,
    last_acked_seq: 1,
    submitted: false,
    events: [],
    pending_seq: null,
    pending_ciphertext: null,
    session_closed: false,
    last_error: null,
    updated_at: new Date(NOW).toISOString(),
    ...overrides,
  };
}

describe("ADR 0005 teacher retention", () => {
  it("flags sessions older than 180 days", () => {
    const oldSession = makeSession({
      session_id: "old",
      created_at: new Date(NOW - (TEACHER_RETENTION_DAYS + 1) * DAY_MS).toISOString(),
    });
    const recentSession = makeSession({
      session_id: "recent",
      created_at: new Date(NOW - (TEACHER_RETENTION_DAYS - 1) * DAY_MS).toISOString(),
    });
    expect(findOldTeacherSessions([oldSession, recentSession], NOW).map((s) => s.session_id)).toEqual(["old"]);
  });

  it("checks whether a session is unexpired on relay", () => {
    const active = makeSession({ expires_at: new Date(NOW + HOUR_MS).toISOString() });
    const expired = makeSession({ expires_at: new Date(NOW - HOUR_MS).toISOString() });
    expect(isSessionUnexpired(active, NOW)).toBe(true);
    expect(isSessionUnexpired(expired, NOW)).toBe(false);
  });
});

describe("ADR 0005 student retention", () => {
  it("deletes attempts older than 7 days", () => {
    const oldAcked = makeAttempt({
      updated_at: new Date(NOW - (STUDENT_RETENTION_DAYS + 1) * DAY_MS).toISOString(),
    });
    const fresh = makeAttempt({
      updated_at: new Date(NOW - 2 * DAY_MS).toISOString(),
    });
    expect(shouldDeleteStudentAttempt(oldAcked, NOW)).toBe(true);
    expect(shouldDeleteStudentAttempt(fresh, NOW)).toBe(false);
  });

  it("preserves pending unsent attempts within 24 hours", () => {
    const pendingRecent = makeAttempt({
      pending_seq: 2,
      pending_ciphertext: "abc",
      session_closed: false,
      updated_at: new Date(NOW - (STUDENT_PENDING_GRACE_HOURS - 1) * HOUR_MS).toISOString(),
    });
    const pendingOld = makeAttempt({
      pending_seq: 2,
      pending_ciphertext: "abc",
      session_closed: false,
      updated_at: new Date(NOW - (STUDENT_RETENTION_DAYS + 1) * DAY_MS).toISOString(),
    });
    expect(shouldPreserveOtherSession(pendingRecent, NOW)).toBe(true);
    expect(shouldDeleteStudentAttempt(pendingRecent, NOW)).toBe(false);
    expect(shouldPreserveOtherSession(pendingOld, NOW)).toBe(false);
    expect(shouldDeleteStudentAttempt(pendingOld, NOW)).toBe(true);
  });

  it("does not preserve closed pending sessions when switching", () => {
    const closedPending = makeAttempt({
      pending_seq: 2,
      pending_ciphertext: "abc",
      session_closed: true,
      updated_at: new Date(NOW - HOUR_MS).toISOString(),
    });
    expect(shouldPreserveOtherSession(closedPending, NOW)).toBe(false);
  });

  it("plans deletion of expired attempts and orphan exam/reveal keys while preserving pending and active sessions", () => {
    const expired = makeAttempt({
      session_id: "expired",
      updated_at: new Date(NOW - (STUDENT_RETENTION_DAYS + 1) * DAY_MS).toISOString(),
    });
    const fresh = makeAttempt({
      session_id: "fresh",
      updated_at: new Date(NOW - 2 * DAY_MS).toISOString(),
    });
    const pendingRecent = makeAttempt({
      session_id: "pending",
      pending_seq: 1,
      pending_ciphertext: "ct",
      session_closed: false,
      updated_at: new Date(NOW - 2 * HOUR_MS).toISOString(),
    });

    const plan = planExpiredStudentCleanup({
      attempts: [expired, fresh, pendingRecent],
      examKeys: ["expired", "fresh", "pending", "orphan-exam", "active-no-attempt"],
      revealKeys: ["expired", "fresh", "pending", "orphan-reveal", "active-no-attempt"],
      nowMs: NOW,
      keepSessionId: "active-no-attempt",
    });

    expect(plan.deleteAttemptIds).toEqual(["expired"]);
    expect(plan.deleteExamKeys).toEqual(["expired", "orphan-exam"]);
    expect(plan.deleteRevealKeys).toEqual(["expired", "orphan-reveal"]);
    expect(plan.deletedIds.sort()).toEqual(["expired", "orphan-exam", "orphan-reveal"]);
  });
});

describe("ADR 0005 clear all class data reconciliation", () => {
  it("clears active session and shows success notice when every session is deleted", () => {
    const res = resolveClearAllClassResult("s1", ["s1", "s2"], []);
    expect(res.clearActiveSession).toBe(true);
    expect(res.error).toBeNull();
    expect(res.notice).toContain("kho đề được giữ nguyên");
  });

  it("clears active session on partial failure when the active session itself was deleted", () => {
    const res = resolveClearAllClassResult("s1", ["s1"], [{ session_id: "s2", expires_at: "2026-12-24T12:00:00.000Z" }]);
    expect(res.clearActiveSession).toBe(true);
    expect(res.notice).toBeNull();
    expect(res.error).toContain("1 phiên");
    expect(res.error).toContain("đang giữ lại để thử lại");
    expect(res.error).toContain("s2 (2026-12-24T12:00:00.000Z)");
  });

  it("keeps active session on screen when it failed to delete on relay", () => {
    const res = resolveClearAllClassResult("s2", ["s1"], [{ session_id: "s2", expires_at: "2026-12-24T12:00:00.000Z" }]);
    expect(res.clearActiveSession).toBe(false);
    expect(res.notice).toBeNull();
    expect(res.error).toContain("đang giữ lại để thử lại");
    expect(res.error).toContain("s2");
  });
});
