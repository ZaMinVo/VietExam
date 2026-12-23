// Seeded, deterministic PRNG (ADR 0001). Not for security use.
// Changing the seeding or the generator changes every previously mixed exam.

const UINT32 = 2 ** 32;

export interface Rng {
  /** Next integer in [0, 2^32). */
  nextUint32: () => number;
  /** Uniform integer in [0, max); max is an integer from 1 to 2^32. */
  nextInt: (max: number) => number;
}

const rotl = (x: number, k: number) => (x << k) | (x >>> (32 - k));

/** xoshiro128** 1.1 (Blackman & Vigna, public domain) over four 32-bit words. */
export function xoshiro128ss(state: readonly [number, number, number, number]): () => number {
  let [s0, s1, s2, s3] = state;
  if ((s0 | s1 | s2 | s3) === 0) throw new RangeError("xoshiro128** state must not be all zero");

  return () => {
    const result = Math.imul(rotl(Math.imul(s1, 5), 7), 9) >>> 0;
    const t = s1 << 9;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl(s3, 11);
    return result;
  };
}

/** cyrb128 (public domain): spreads a string over 128 bits, per UTF-16 code unit. */
function hashSeed(seed: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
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
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function createRng(seed: string): Rng {
  // NFC: the same Vietnamese text typed with different input methods is the same seed.
  const nextUint32 = xoshiro128ss(hashSeed(seed.normalize("NFC")));

  const nextInt = (max: number) => {
    if (!Number.isInteger(max) || max < 1 || max > UINT32) {
      throw new RangeError(`max must be an integer from 1 to 2^32, got ${max}`);
    }
    // Reject the incomplete top bucket so every result is equally likely.
    const limit = UINT32 - (UINT32 % max);
    let x = nextUint32();
    while (x >= limit) x = nextUint32();
    return x % max;
  };

  return { nextUint32, nextInt };
}
