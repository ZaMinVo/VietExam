import { describe, expect, it } from "vitest";
import {
  attemptContext,
  decryptBody,
  encryptBody,
  examContext,
  generateKey,
  importKey,
  revealContext,
  shouldAcceptAttemptSeq,
} from "../src/teacher/live/liveCrypto";

describe("liveCrypto (wrapper @vietexam/core/crypto với AAD)", () => {
  it("mã hóa và giải mã đúng theo từng context (exam, reveal, attempt có seq)", async () => {
    const key = await importKey(generateKey());

    const examCt = await encryptBody(key, { title: "KT" }, examContext());
    expect(await decryptBody(key, examCt, examContext())).toEqual({ title: "KT" });

    const revealCt = await encryptBody(key, { answers: { q1: { correct: ["A"] } } }, revealContext("sess-1"));
    expect(await decryptBody(key, revealCt, revealContext("sess-1"))).toEqual({
      answers: { q1: { correct: ["A"] } },
    });

    const attemptCt = await encryptBody(
      key,
      { attempt_id: "att-1", seq: 2, submitted: true, events: [] },
      attemptContext("sess-1", "att-1", 2),
    );
    expect(await decryptBody(key, attemptCt, attemptContext("sess-1", "att-1", 2))).toEqual({
      attempt_id: "att-1",
      seq: 2,
      submitted: true,
      events: [],
    });

    // Sai context (phiên khác hoặc seq khác) → giải mã phải thất bại.
    await expect(decryptBody(key, attemptCt, attemptContext("sess-2", "att-1", 2))).rejects.toThrow();
    await expect(decryptBody(key, attemptCt, attemptContext("sess-1", "att-1", 3))).rejects.toThrow();
    await expect(decryptBody(key, revealCt, revealContext("sess-2"))).rejects.toThrow();
  });

  it("bỏ qua bản có seq <= seq đã nhận của cùng attempt_id", () => {
    expect(shouldAcceptAttemptSeq(undefined, 0)).toBe(true);
    expect(shouldAcceptAttemptSeq(1, 2)).toBe(true);
    expect(shouldAcceptAttemptSeq(2, 2)).toBe(false);
    expect(shouldAcceptAttemptSeq(3, 2)).toBe(false);
  });
});
