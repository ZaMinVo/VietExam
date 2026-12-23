import { describe, expect, it } from "vitest";
import { createExamCrypto, generateKey } from "../src/student/crypto";
import { isStudentLocation, parseStudentLink } from "../src/student/relayClient";

describe("student crypto (core AAD) & link parser", () => {
  it("mã hóa và giải mã AES-GCM 256-bit kèm AAD (exam, reveal, attempt + seq)", async () => {
    const key = generateKey();
    const cryptoImpl = await createExamCrypto(key);
    const payload = { student_code: "HS-12A1-07", selected: "B" };

    const ct1 = await cryptoImpl.encrypt(payload, {
      field: "attempt",
      sessionId: "sess-1",
      attemptId: "att-1",
      seq: 3,
    });
    const ct2 = await cryptoImpl.encrypt(payload, {
      field: "attempt",
      sessionId: "sess-1",
      attemptId: "att-1",
      seq: 3,
    });

    expect(ct1).not.toBe(ct2); // IV ngẫu nhiên mỗi lần mã hóa
    expect(ct1).not.toContain("HS-12A1-07");
    expect(
      await cryptoImpl.decrypt(ct1, {
        field: "attempt",
        sessionId: "sess-1",
        attemptId: "att-1",
        seq: 3,
      }),
    ).toEqual(payload);

    // Sai seq hoặc sai phiên → phải từ chối
    await expect(
      cryptoImpl.decrypt(ct1, {
        field: "attempt",
        sessionId: "sess-1",
        attemptId: "att-1",
        seq: 4,
      }),
    ).rejects.toThrow();
    await expect(
      cryptoImpl.decrypt(ct1, {
        field: "attempt",
        sessionId: "sess-2",
        attemptId: "att-1",
        seq: 3,
      }),
    ).rejects.toThrow();
  });

  it("giải mã bằng khóa khác sẽ thất bại", async () => {
    const c1 = await createExamCrypto(generateKey());
    const c2 = await createExamCrypto(generateKey());
    const ct = await c1.encrypt("bi-mat", { field: "exam" });

    await expect(c2.decrypt(ct, { field: "exam" })).rejects.toThrow();
  });

  it("parseStudentLink đọc /s/:id#k= và /student?session=#k=, bỏ qua ?relay= từ URL", () => {
    const key = generateKey();
    expect(parseStudentLink(`https://exam.local/s/phien-1#k=${key}`)).toEqual({
      sessionId: "phien-1",
      key,
      relayBase: "https://exam.local",
    });

    // Chặn ?relay= lạ từ URL: luôn giữ origin hiện tại.
    expect(
      parseStudentLink(`https://exam.local/student?session=phien-2&relay=http%3A%2F%2Fkhac#k=${key}`),
    ).toEqual({
      sessionId: "phien-2",
      key,
      relayBase: "https://exam.local",
    });

    expect(parseStudentLink("https://exam.local/s/phien-3")).toBeNull();
    expect(parseStudentLink("https://exam.local/")).toBeNull();
  });

  it("isStudentLocation nhận diện đúng tuyến học sinh", () => {
    expect(isStudentLocation("/s/abc", "")).toBe(true);
    expect(isStudentLocation("/student", "")).toBe(true);
    expect(isStudentLocation("/", "?session=abc")).toBe(true);
    expect(isStudentLocation("/", "")).toBe(false);
  });
});
