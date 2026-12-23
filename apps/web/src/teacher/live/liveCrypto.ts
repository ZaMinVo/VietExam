// Wrapper mỏng quanh @vietexam/core/crypto cho luồng giáo viên trực tiếp.
// Khi Kestrel merge PR thêm `seq` vào context attempt, chỉ cần đổi hàm `attemptContext`.

import {
  decryptBody,
  encryptBody,
  generateKey,
  importKey,
  joinUrl,
  type BodyContext,
  type SessionKey,
} from "@vietexam/core/crypto";

export { decryptBody, encryptBody, generateKey, importKey, joinUrl, type BodyContext, type SessionKey };

export function examContext(): BodyContext {
  return { field: "exam" };
}

export function revealContext(sessionId: string): BodyContext {
  return { field: "reveal", sessionId };
}

export function attemptContext(sessionId: string, attemptId: string, seq: number): BodyContext {
  return { field: "attempt", sessionId, attemptId, seq };
}

/** Chỉ nhận bản ghi có seq lớn hơn hẳn seq đã nhận của cùng attempt_id. */
export function shouldAcceptAttemptSeq(existingSeq: number | undefined, incomingSeq: number): boolean {
  return existingSeq === undefined || incomingSeq > existingSeq;
}
