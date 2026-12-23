import { describe, expect, it } from "vitest";
import { createAesGcmCrypto, generateBase64UrlKey } from "../src/student/crypto";
import { isStudentLocation, parseStudentLink } from "../src/student/relayClient";

describe("student crypto & link parser", () => {
  it("mã hóa và giải mã AES-GCM 256-bit khớp dữ liệu gốc", async () => {
    const key = generateBase64UrlKey();
    const cryptoImpl = await createAesGcmCrypto(key);
    const plaintext = JSON.stringify({ student_code: "HS-12A1-07", selected: "B" });

    const ct1 = await cryptoImpl.encrypt(plaintext);
    const ct2 = await cryptoImpl.encrypt(plaintext);

    expect(ct1).not.toBe(ct2); // IV ngẫu nhiên mỗi lần mã hóa
    expect(ct1).not.toContain("HS-12A1-07");
    expect(await cryptoImpl.decrypt(ct1)).toBe(plaintext);
    expect(await cryptoImpl.decrypt(ct2)).toBe(plaintext);
  });

  it("giải mã bằng khóa khác sẽ thất bại", async () => {
    const c1 = await createAesGcmCrypto(generateBase64UrlKey());
    const c2 = await createAesGcmCrypto(generateBase64UrlKey());
    const ct = await c1.encrypt("bi-mat");

    await expect(c2.decrypt(ct)).rejects.toThrow();
  });

  it("parseStudentLink đọc đúng cả /s/:id#k= và /student?session=#k=", () => {
    const key = "abc123_XYZ-789";
    expect(parseStudentLink(`https://exam.local/s/phien-1#k=${key}`)).toEqual({
      sessionId: "phien-1",
      key,
      relayBase: "https://exam.local",
    });

    expect(
      parseStudentLink(`https://exam.local/student?session=phien-2&relay=https%3A%2F%2Frelay.local#k=${key}`),
    ).toEqual({
      sessionId: "phien-2",
      key,
      relayBase: "https://relay.local",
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
