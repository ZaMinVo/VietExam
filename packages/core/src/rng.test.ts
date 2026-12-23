import { describe, expect, it } from "vitest";
import { createRng, xoshiro128ss } from "./rng";

const take = (next: () => number, n: number) => Array.from({ length: n }, () => next());
const sequence = (seed: string, n = 6) => take(createRng(seed).nextUint32, n);

describe("xoshiro128ss", () => {
  // Vectors printed by the authors' C code: https://prng.di.unimi.it/xoshiro128starstar.c
  it("matches the reference C implementation", () => {
    expect(take(xoshiro128ss([1, 2, 3, 4]), 8)).toEqual([
      11520, 0, 5927040, 70819200, 2031721883, 1637235492, 1287239034, 3734860849,
    ]);
    expect(take(xoshiro128ss([0xdeadbeef, 0x12345678, 0x9abcdef0, 0xffffffff]), 8)).toEqual([
      2576977301, 1162350735, 3801082360, 993495594, 3403947104, 1497296337, 612310828, 2356279956,
    ]);
  });

  it("rejects the all-zero state, which would only ever yield 0", () => {
    expect(() => xoshiro128ss([0, 0, 0, 0])).toThrow(RangeError);
  });
});

describe("createRng", () => {
  it("gives the same sequence for the same seed on 3 runs", () => {
    const [first, second, third] = [1, 2, 3].map(() => sequence("vietexam", 1000));
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  // Pinned values: changing them would silently change every teacher's existing exam variants.
  it.each([
    ["vietexam", [719502650, 1361917028, 3659979342, 2481885704, 58652515, 3526241108]],
    ["Đề thi số 1", [397095810, 3438722373, 4141495649, 2523917394, 3354419974, 2564184996]],
    ["", [179431103, 529609052, 428947687, 239705, 3845155314, 2560151873]],
  ])("keeps the sequence for seed %j stable", (seed, expected) => {
    expect(sequence(seed)).toEqual(expected);
  });

  it("gives different sequences for different seeds", () => {
    expect(sequence("a")).not.toEqual(sequence("b"));
  });

  it("treats composed and decomposed Vietnamese input as the same seed", () => {
    expect(sequence("Đề".normalize("NFD"))).toEqual(sequence("Đề".normalize("NFC")));
  });
});

describe("nextInt", () => {
  it("stays in [0, max) and reaches every value", () => {
    const rng = createRng("range");
    const seen = new Set(take(() => rng.nextInt(6), 1000));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("skips raw values that would bias the result", () => {
    const max = 3 * 2 ** 30; // a quarter of all raw values is >= max
    const raw = sequence("bias", 200);
    expect(raw.some((x) => x >= max)).toBe(true);
    const accepted = raw.filter((x) => x < max).slice(0, 50);
    const rng = createRng("bias");
    expect(take(() => rng.nextInt(max), 50)).toEqual(accepted);
  });

  it("accepts the bounds 1 and 2^32", () => {
    expect(createRng("x").nextInt(1)).toBe(0);
    expect(createRng("x").nextInt(2 ** 32)).toBe(sequence("x", 1)[0]);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity, 2 ** 32 + 1])("rejects max = %s", (max) => {
    expect(() => createRng("x").nextInt(max)).toThrow(RangeError);
  });
});
