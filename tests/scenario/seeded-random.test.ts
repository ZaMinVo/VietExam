import { describe, expect, it } from "vitest";
import { createRng } from "@vietexam/core/rng";

function cyrb128AndXoshiro(seed: string): { nextUint32(): number } {
  const s = seed.normalize("NFC");
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;

  let s0 = h1 >>> 0;
  let s1 = h2 >>> 0;
  let s2 = h3 >>> 0;
  let s3 = h4 >>> 0;

  const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0;

  return {
    nextUint32() {
      const result = Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
      const t = (s1 << 9) >>> 0;
      s2 ^= s0;
      s3 ^= s1;
      s1 ^= s2;
      s0 ^= s3;
      s2 ^= t;
      s3 = rotl(s3, 11);
      return result;
    },
  };
}

describe("seeded-random", () => {
  describe("Sinh trạng thái từ chuỗi seed", () => {
    it("Quy tắc chi tiết: khớp công thức cyrb128 + xoshiro128** trong spec", () => {
      const seeds = ["vietexam", "Đề số 1", "", "2026", "seed-kiểm-thử"];
      for (const seed of seeds) {
        const actual = createRng(seed);
        const ref = cyrb128AndXoshiro(seed);
        for (let i = 0; i < 8; i++) {
          expect(actual.nextUint32()).toBe(ref.nextUint32());
        }
      }
    });

    it("Seed ASCII: vietexam cho 4 số đầu đúng vector", () => {
      const rng = createRng("vietexam");
      expect([
        rng.nextUint32(),
        rng.nextUint32(),
        rng.nextUint32(),
        rng.nextUint32(),
      ]).toEqual([719502650, 1361917028, 3659979342, 2481885704]);
    });

    it("Seed tiếng Việt, hai dạng Unicode NFC và NFD cho cùng kết quả", () => {
      const nfc = createRng("Đề số 1".normalize("NFC"));
      const nfd = createRng("Đề số 1".normalize("NFD"));
      expect([nfc.nextUint32(), nfc.nextUint32()]).toEqual([3365324769, 1906244198]);
      expect([nfd.nextUint32(), nfd.nextUint32()]).toEqual([3365324769, 1906244198]);
    });

    it("Seed rỗng vẫn hợp lệ và tất định", () => {
      const a = createRng("");
      const b = createRng("");
      expect([a.nextUint32(), a.nextUint32(), a.nextUint32()]).toEqual([
        b.nextUint32(),
        b.nextUint32(),
        b.nextUint32(),
      ]);
    });

    it.skip("Trạng thái toàn số 0 bị từ chối bằng RangeError [spec ghi không kiểm được: không có API đặt trạng thái]", () => {
      // Spec chỉ công bố createRng(seed: string), không nêu chuỗi seed cho cyrb128 = (0,0,0,0).
    });
  });

  describe("Dãy số xoshiro128**", () => {
    it("Cùng seed cùng dãy", () => {
      const a = createRng("same-seed");
      const b = createRng("same-seed");
      for (let i = 0; i < 100; i++) {
        expect(a.nextUint32()).toBe(b.nextUint32());
      }
    });

    it("Khác seed khác dãy", () => {
      const a = createRng("a");
      const b = createRng("b");
      const seqA = [a.nextUint32(), a.nextUint32(), a.nextUint32(), a.nextUint32()];
      const seqB = [b.nextUint32(), b.nextUint32(), b.nextUint32(), b.nextUint32()];
      expect(seqA).not.toEqual(seqB);
    });

    it("Phạm vi giá trị: mọi kết quả là số nguyên trong 0..2^32-1", () => {
      const rng = createRng("range-check");
      for (let i = 0; i < 1000; i++) {
        const v = rng.nextUint32();
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(0xffffffff);
      }
    });
  });

  describe("Số nguyên trong khoảng không lệch", () => {
    it("Xúc xắc: nextInt(6) sáu lần trên vietexam", () => {
      const rng = createRng("vietexam");
      const rolls = Array.from({ length: 6 }, () => rng.nextInt(6));
      expect(rolls).toEqual([2, 2, 0, 2, 1, 2]);
    });

    it("max bằng 1 luôn trả 0", () => {
      const rng = createRng("vietexam");
      for (let i = 0; i < 10; i++) {
        expect(rng.nextInt(1)).toBe(0);
      }
    });

    it("max sai: 0, -1, 1.5 hoặc 2^32+1 đều ném RangeError", () => {
      const rng = createRng("vietexam");
      for (const bad of [0, -1, 1.5, 2 ** 32 + 1]) {
        expect(() => rng.nextInt(bad)).toThrow(RangeError);
      }
    });
  });
});
