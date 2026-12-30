import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  BACKUP_FILE_EXTENSION,
  BackupError,
  MAX_BACKUP_BYTES,
  readBackup,
} from "../../apps/web/src/teacher/backup.ts";
import {
  planExpiredStudentCleanup,
  shouldDeleteStudentAttempt,
  shouldPreserveOtherSession,
  STUDENT_PENDING_GRACE_HOURS,
  STUDENT_RETENTION_DAYS,
} from "../../apps/web/src/student/retention.ts";
import {
  findOldTeacherSessions,
  isSessionUnexpired,
  TEACHER_RETENTION_DAYS,
} from "../../apps/web/src/teacher/retention.ts";
import { backupBlob, emptyBackup } from "./stored-data-fixtures.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 0, 31);
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const BROKEN = "Tệp sao lưu bị hỏng hoặc không phải của VietExam.";
const TOO_BIG = "Dữ liệu vượt quá 200 MB, không sao lưu hoặc khôi phục được.";

type Attempt = Parameters<typeof shouldDeleteStudentAttempt>[0];
function attempt(over: Record<string, unknown> = {}): Attempt {
  return {
    session_id: "s1",
    attempt_id: "a1",
    student_code: "HS1",
    variant_code: "101",
    current_seq: 1,
    last_acked_seq: 1,
    submitted: true,
    events: [],
    pending_seq: null,
    pending_ciphertext: null,
    session_closed: false,
    last_error: null,
    updated_at: ago(8 * DAY),
    ...over,
  } as Attempt;
}

describe("stored-data (chạy trong Node)", () => {
  describe("Đọc sao lưu", () => {
    it("Hằng số và kiểu lỗi công bố", () => {
      expect(BACKUP_FILE_EXTENSION).toBe(".vietexam");
      expect(MAX_BACKUP_BYTES).toBe(209715200);
      expect(new BackupError("x").name).toBe("BackupError");
    });

    it("readBackup trả {backup, summary} với các số đếm; bỏ qua trường thừa", async () => {
      const file = backupBlob({ ...emptyBackup(), thua: 1 });
      const { backup, summary } = await readBackup(file);
      expect(backup).toMatchObject({ format: "vietexam-backup", version: 1 });
      expect(summary).toEqual({
        createdAt: "2026-01-01T00:00:00.000Z",
        banks: 1,
        questions: 0,
        exams: 0,
        paperExams: 0,
        sessions: 0,
        attempts: 0,
      });
    });

    it("Tệp hỏng: không phải gzip, sai format hoặc version 3", async () => {
      const bad = [
        new Blob(["không phải gzip"]),
        backupBlob({ ...emptyBackup(), format: "khac" }),
        backupBlob({ ...emptyBackup(), version: 3 }),
      ];
      for (const file of bad) {
        await expect(readBackup(file)).rejects.toThrow(BROKEN);
      }
    });

    it("Quá lớn sau giải nén: BackupError", async () => {
      const file = new Blob([new Uint8Array(gzipSync(Buffer.alloc(MAX_BACKUP_BYTES + 1, 32)))]);
      await expect(readBackup(file)).rejects.toThrow(TOO_BIG);
    }, 60_000);

    it("Quá lớn trước giải nén: BackupError", async () => {
      const file = new Blob([new Uint8Array(MAX_BACKUP_BYTES + 1)]);
      await expect(readBackup(file)).rejects.toThrow(TOO_BIG);
    }, 60_000);
  });

  describe("Dọn dữ liệu (retention)", () => {
    it("Bài cũ quá 7 ngày đã gửi bị xoá; chưa đủ 7 ngày thì giữ", () => {
      expect([STUDENT_RETENTION_DAYS, STUDENT_PENDING_GRACE_HOURS]).toEqual([7, 24]);
      expect(shouldDeleteStudentAttempt(attempt(), NOW)).toBe(true);
      expect(shouldDeleteStudentAttempt(attempt({ updated_at: ago(7 * DAY) }), NOW)).toBe(true);
      expect(shouldDeleteStudentAttempt(attempt({ updated_at: ago(7 * DAY - 1) }), NOW)).toBe(false);
    });

    it("Chỉ giữ phiên khác khi còn chờ gửi, phiên chưa đóng và mới cập nhật dưới 24 giờ", () => {
      const fresh = { pending_seq: 2, updated_at: ago(HOUR) };
      expect(shouldPreserveOtherSession(attempt(fresh), NOW)).toBe(true);
      expect(shouldPreserveOtherSession(attempt({ ...fresh, pending_seq: null }), NOW)).toBe(false);
      expect(shouldPreserveOtherSession(attempt({ ...fresh, session_closed: true }), NOW)).toBe(false);
      expect(shouldPreserveOtherSession(attempt({ ...fresh, updated_at: ago(24 * HOUR) }), NOW)).toBe(false);
    });

    it("Kế hoạch dọn xoá bài cũ và khoá mồ côi, trừ phiên đang giữ", () => {
      const plan = planExpiredStudentCleanup({
        attempts: [attempt({ session_id: "cu" }), attempt({ session_id: "moi", updated_at: ago(DAY) })],
        examKeys: ["cu", "moi", "mo-coi", "dang-mo"],
        revealKeys: ["mo-coi"],
        nowMs: NOW,
        keepSessionId: "dang-mo",
      });
      expect(plan.deleteAttemptIds).toEqual(["cu"]);
      expect([...plan.deleteExamKeys].sort()).toEqual(["cu", "mo-coi"]);
      expect(plan.deleteRevealKeys).toEqual(["mo-coi"]);
      expect(plan.deletedIds).toBeDefined();
    });

    it("Giáo viên: gắn cờ phiên từ đủ 180 ngày; hạn phiên", () => {
      expect(TEACHER_RETENTION_DAYS).toBe(180);
      const sessions = [{ created_at: ago(180 * DAY) }, { created_at: ago(180 * DAY - 1) }];
      const old = findOldTeacherSessions(sessions as unknown as Parameters<typeof findOldTeacherSessions>[0], NOW);
      expect(old).toEqual([sessions[0]]);
      expect(isSessionUnexpired({ expires_at: ago(-1) }, NOW)).toBe(true);
      expect(isSessionUnexpired({ expires_at: ago(0) }, NOW)).toBe(false);
      expect(isSessionUnexpired({ expires_at: "không đọc được" }, NOW)).toBe(true);
    });
  });
});
