// SimHash near-duplicate detection (plan 1.2, ADR 0002 §2).
//
// The signature covers the stem and the options. It ignores Unicode form, case, punctuation,
// spacing and option order, but keeps minus signs, decimal separators and math symbols,
// because they change what is being asked.

import type { DuplicatePair, Question } from "../schema";

/** Stems with fewer words than this give an unreliable SimHash. */
const MIN_STEM_WORDS = 8;

// Signed or decimal numbers, words, math symbols, and a spaced hyphen used as minus.
const TOKEN =
  /(?<![\p{L}\p{M}\p{N}])[-−]\p{N}+(?:[.,]\p{N}+)*|\p{N}+(?:[.,]\p{N}+)*|[\p{L}\p{M}]+|[\p{S}*/%\\^]|(?<=\s)[-−](?=\s)/gu;

const text = (blocks: Question["stem"]) => blocks.map((b) => b.text).join(" ");
const tokens = (value: string): string[] => value.normalize("NFC").toLowerCase().match(TOKEN) ?? [];

export function isLowConfidence(question: Pick<Question, "stem">): boolean {
  return text(question.stem).trim().split(/\s+/).filter(Boolean).length < MIN_STEM_WORDS;
}

/** 32-bit FNV-1a with a final avalanche step, so that short inputs still set every bit evenly. */
function hash32(value: string, seed: number): number {
  let h = seed;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function simhash(question: Pick<Question, "stem" | "options">): string {
  const parts = [tokens(text(question.stem)), ...question.options.map((o) => tokens(text(o.content))).sort()];
  // Single words plus adjacent pairs, so that word order counts.
  const features = parts.flatMap((t) => [...t, ...t.slice(1).map((next, i) => `${t[i]} ${next}`)]);

  const weights = new Array<number>(64).fill(0);
  for (const feature of features) {
    const halves = [hash32(feature, 0x811c9dc5), hash32(feature, 0x01234567)];
    for (let bit = 0; bit < 64; bit++) {
      weights[bit]! += (halves[bit >>> 5]! >>> (bit & 31)) & 1 ? 1 : -1;
    }
  }

  const out = [0, 0];
  for (let bit = 0; bit < 64; bit++) {
    if (weights[bit]! > 0) out[bit >>> 5]! |= 1 << (bit & 31);
  }
  return out.map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

function bits(n: number): number {
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

const byId = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

/**
 * Pairs within `maxHamming` bits, sorted by (distance, a, b). Hashes are recomputed from the content:
 * banks saved before plan 1.2 store zeros. Compares every pair (O(n²)).
 */
export function findDuplicates(questions: Question[], { maxHamming = 3 } = {}): DuplicatePair[] {
  if (!Number.isInteger(maxHamming) || maxHamming < 0 || maxHamming > 64) {
    throw new RangeError("maxHamming must be an integer from 0 to 64");
  }
  const signed = questions
    .map((q) => {
      const hex = simhash(q);
      return { id: q.id, high: parseInt(hex.slice(0, 8), 16), low: parseInt(hex.slice(8), 16), weak: isLowConfidence(q) };
    })
    .sort((x, y) => byId(x.id, y.id));

  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < signed.length; i++) {
    const x = signed[i]!;
    for (let j = i + 1; j < signed.length; j++) {
      const y = signed[j]!;
      const distance = bits(x.high ^ y.high) + bits(x.low ^ y.low);
      if (distance > maxHamming) continue;
      pairs.push({
        a: x.id,
        b: y.id,
        method: "simhash",
        distance,
        low_confidence: x.weak || y.weak,
        decision: "pending",
      });
    }
  }
  // The pairs are already in (a, b) order and the sort is stable.
  return pairs.sort((x, y) => x.distance - y.distance);
}
