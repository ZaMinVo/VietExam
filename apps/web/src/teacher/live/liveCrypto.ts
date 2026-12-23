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
  // TODO(core): truyền `seq` vào AAD khi PR seq-AAD của Kestrel được merge vào main.
  void seq;
  return { field: "attempt", sessionId, attemptId };
}
