import { describe, expect, it, vi } from "vitest";
import {
  DecryptError,
  decryptBody,
  encryptBody,
  generateKey,
  importKey,
  joinUrl,
  keyFromJoinUrl,
} from "@vietexam/core/crypto";
import { PUBLIC_TEST_KEY } from "./helpers.ts";

function decodeBase64Length(b64: string): number {
  const clean = b64.replace(/\s+/g, "");
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return (clean.length / 4) * 3 - pad;
}

describe("session-encryption", () => {
  describe("Định dạng khoá phiên", () => {
    it("Sinh khoá: khớp mẫu 43 ký tự base64url và khác nhau mỗi lần", async () => {
      const k1 = generateKey();
      const k2 = generateKey();
      expect(k1).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(k2).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(k1).not.toBe(k2);
    });

    it("Khoá sai dạng: 42 ký tự, có +, / hoặc = ném RangeError", async () => {
      const invalidKeys = [
        "A".repeat(42),
        `${"A".repeat(42)}+`,
        `${"A".repeat(42)}/`,
        `${"A".repeat(42)}=`,
      ];
      for (const bad of invalidKeys) {
        await expect(() => importKey(bad)).rejects.toThrow(RangeError);
        await expect(() => importKey(bad)).rejects.toThrow("Khóa phiên không hợp lệ.");
      }
    });

    it("Ngữ cảnh không bảo mật: thiếu crypto.subtle báo lỗi HTTPS/localhost", async () => {
      const origCrypto = globalThis.crypto;
      vi.stubGlobal("crypto", {});
      try {
        await expect(importKey(PUBLIC_TEST_KEY)).rejects.toThrow(
          "Trình duyệt chỉ cho mã hóa trên HTTPS hoặc localhost.",
        );
      } finally {
        vi.stubGlobal("crypto", origCrypto);
      }
    });
  });

  describe("Định dạng bản mã", () => {
    it("Vector giải mã cố định", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      const out = await decryptBody(
        key,
        "DLd9+DJRt76rgWa0u6PgavmredOlZqisH4Tp6H1vRZwE3C9dLaMAbeBihiJh",
        { field: "attempt", sessionId: "S", attemptId: "A", seq: 3 },
      );
      expect(out).toEqual({ chào: "bạn" });
    });

    it("Mỗi lần mã một IV mới và đều giải ra giá trị gốc", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      const ctx = { field: "attempt" as const, sessionId: "S", attemptId: "A", seq: 1 };
      const val = { a: 1, b: "tiếng Việt" };
      const c1 = await encryptBody(key, val, ctx);
      const c2 = await encryptBody(key, val, ctx);
      expect(c1).not.toBe(c2);
      expect(await decryptBody(key, c1, ctx)).toEqual(val);
      expect(await decryptBody(key, c2, ctx)).toEqual(val);
    });

    it("Độ dài bản mã sau giải base64 bằng độ dài UTF-8 bản rõ cộng 28 byte", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      const ctx = { field: "exam" as const };
      const val = { title: "Đề kiểm tra", items: [1, 2, 3] };
      const plainBytes = new TextEncoder().encode(JSON.stringify(val));
      const ct = await encryptBody(key, val, ctx);
      expect(decodeBase64Length(ct)).toBe(plainBytes.byteLength + 28);
    });
  });

  describe("Ràng buộc ngữ cảnh (AAD)", () => {
    it("Đúng ngữ cảnh cho exam, reveal, attempt", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      const contexts = [
        { field: "exam" as const },
        { field: "reveal" as const, sessionId: "S1" },
        { field: "attempt" as const, sessionId: "S1", attemptId: "A1", seq: 2 },
      ];
      for (const ctx of contexts) {
        const val = { ok: true, kind: ctx.field };
        const ct = await encryptBody(key, val, ctx);
        expect(await decryptBody(key, ct, ctx)).toEqual(val);
      }
    });

    it("seq bằng 0 mã và giải mã được", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      const ctx = { field: "attempt" as const, sessionId: "S", attemptId: "A", seq: 0 };
      const ct = await encryptBody(key, { zero: true }, ctx);
      expect(await decryptBody(key, ct, ctx)).toEqual({ zero: true });
    });

    it("Id chứa | hoặc rỗng, seq sai đều ném RangeError", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      await expect(
        encryptBody(key, { x: 1 }, { field: "attempt", sessionId: "S", attemptId: "A|B", seq: 1 }),
      ).rejects.toThrow(RangeError);
      await expect(
        encryptBody(key, { x: 1 }, { field: "reveal", sessionId: "" }),
      ).rejects.toThrow(RangeError);
      await expect(
        encryptBody(key, { x: 1 }, { field: "attempt", sessionId: "S", attemptId: "A", seq: -1 }),
      ).rejects.toThrow(RangeError);
      await expect(
        encryptBody(key, { x: 1 }, { field: "attempt", sessionId: "S", attemptId: "A", seq: 1.5 }),
      ).rejects.toThrow(RangeError);
    });
  });

  describe("Một lỗi giải mã duy nhất", () => {
    it("Sai khoá ném DecryptError đúng thông điệp", async () => {
      const k1 = await importKey(PUBLIC_TEST_KEY);
      const k2 = await importKey(generateKey());
      const ctx = { field: "exam" as const };
      const ct = await encryptBody(k1, { v: 1 }, ctx);
      await expect(decryptBody(k2, ct, ctx)).rejects.toThrow(DecryptError);
      await expect(decryptBody(k2, ct, ctx)).rejects.toThrow(
        "Không giải mã được dữ liệu: sai khóa hoặc dữ liệu đã bị thay đổi.",
      );
    });

    it("Đổi ngữ cảnh (seq, field, sessionId, attemptId) ném DecryptError", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      const ctx = { field: "attempt" as const, sessionId: "S", attemptId: "A", seq: 3 };
      const ct = await encryptBody(key, { v: 1 }, ctx);
      await expect(decryptBody(key, ct, { ...ctx, seq: 4 })).rejects.toThrow(DecryptError);
      await expect(decryptBody(key, ct, { ...ctx, sessionId: "S2" })).rejects.toThrow(DecryptError);
      await expect(decryptBody(key, ct, { ...ctx, attemptId: "B" })).rejects.toThrow(DecryptError);
      await expect(decryptBody(key, ct, { field: "reveal", sessionId: "S" })).rejects.toThrow(
        DecryptError,
      );
    });

    it("Bản mã hỏng: đổi một byte hoặc chuỗi không phải base64 ném DecryptError", async () => {
      const key = await importKey(PUBLIC_TEST_KEY);
      const ctx = { field: "exam" as const };
      const ct = await encryptBody(key, { v: 1 }, ctx);
      const flipped = `${ct[0] === "A" ? "B" : "A"}${ct.slice(1)}`;
      await expect(decryptBody(key, flipped, ctx)).rejects.toThrow(DecryptError);
      await expect(decryptBody(key, "!!!not-base64!!!", ctx)).rejects.toThrow(DecryptError);
    });
  });

  describe("Khoá trong fragment đường dẫn", () => {
    it("Đi và về: keyFromJoinUrl(joinUrl(base, key)) trả key", () => {
      const url = joinUrl("https://example.invalid/s", PUBLIC_TEST_KEY);
      expect(url).toBe(`https://example.invalid/s#k=${PUBLIC_TEST_KEY}`);
      expect(keyFromJoinUrl(url)).toBe(PUBLIC_TEST_KEY);
    });

    it("Không có khoá hoặc thừa ký tự sau 43 ký tự khoá trả null", () => {
      expect(keyFromJoinUrl("https://example.invalid/s")).toBeNull();
      expect(keyFromJoinUrl(`https://example.invalid/s#k=${PUBLIC_TEST_KEY}x`)).toBeNull();
      expect(keyFromJoinUrl(`https://example.invalid/s#k=${PUBLIC_TEST_KEY.slice(0, 42)}`)).toBeNull();
    });

    it("Đầu vào sai: base đã có # hoặc khoá sai dạng ném RangeError", () => {
      expect(() => joinUrl("https://example.invalid/s#x", PUBLIC_TEST_KEY)).toThrow(RangeError);
      expect(() => joinUrl("https://example.invalid/s", "bad")).toThrow(RangeError);
    });
  });
});
