// SimHash near-duplicate detection (plan 1.2, ADR 0002 §2).
//
// The signature covers the stem and the options. It ignores Unicode form, case, punctuation,
// spacing and option order, but keeps minus signs, decimal separators and math symbols,
// because they change what is being asked. A SimHash of a long question barely moves when one sign
// changes, so pairs whose numbers or math symbols differ are never reported.

import type { DuplicatePair, Question } from "../schema";

/** Stems with fewer words than this give an unreliable SimHash. */
const MIN_STEM_WORDS = 8;

// A variable is a letter that is not part of a word; `VALUE` is what a math operator can follow.
const VARIABLE = String.raw`(?<![\p{L}\p{M}])\p{L}`;
const VALUE = String.raw`(?:\p{N}|[)\]}|]|${VARIABLE})`;
// What may follow a minus sign: a number, bracket, root, variable or function name.
const OPERAND = String.raw`(?=\p{N}|[(\[{|√π]|(?:sin|cos|tan|cot|log|ln|lim|sqrt|\p{L})(?![\p{L}\p{M}]))`;

// Punctuation is ignored unless its position shows that it is math.
const TOKEN = new RegExp(
  [
    String.raw`(?<![\p{L}\p{M}\p{N}])-\p{N}+(?:[.,]\p{N}+)*`, // signed number
    String.raw`\p{N}+(?:[.,]\p{N}+)*`,
    String.raw`[\p{L}\p{M}]+`,
    String.raw`[\p{S}*/%\\^·]`,
    String.raw`(?<=${VALUE}\s+)-(?=\s)|(?<=\s)-(?=\s+[\p{N}(√])`, // spaced minus, but not a dash between words
    String.raw`(?<![\p{L}\p{M}\p{N}])-${OPERAND}`, // -x, -(x + 1), -cos x
    String.raw`(?<=${VALUE})-${OPERAND}`, // x-a, but not the hyphen between two words
    String.raw`(?<=${VALUE}\s*):(?=\s*(?:\p{N}|\(|\p{L}(?![\p{L}\p{M}])))`, // division
    String.raw`(?<=(?:\p{N}|\)|${VARIABLE}))!`, // factorial
    String.raw`(?<=(?<![\p{L}\p{M}'‘])\p{L}'*)'`, // derivative y', f''
  ].join("|"),
  "gu",
);

const text = (blocks: Question["stem"]) => blocks.map((b) => b.text).join(" ");
const tokens = (value: string): string[] =>
  value.normalize("NFC").toLowerCase().replace(/−/g, "-").replace(/[′’]/g, "'").match(TOKEN) ?? [];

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

/** Numbers and math symbols of a question, ignoring order. Two questions that differ here ask different things. */
function mathKey(question: Pick<Question, "stem" | "options">): string {
  const all = [question.stem, ...question.options.map((o) => o.content)].flatMap((blocks) => tokens(text(blocks)));
  return all.filter((t) => !/^[\p{L}\p{M}]+$/u.test(t)).sort().join(" ");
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
 * Pairs within `maxHamming` bits and with the same numbers and math symbols, sorted by (distance, a, b). Hashes are recomputed from the content:
 * banks saved before plan 1.2 store zeros. Compares every pair (O(n²)).
 */
export function findDuplicates(questions: Question[], { maxHamming = 3 } = {}): DuplicatePair[] {
  if (!Number.isInteger(maxHamming) || maxHamming < 0 || maxHamming > 64) {
    throw new RangeError("maxHamming must be an integer from 0 to 64");
  }
  const signed = questions
    .map((q) => {
      const hex = simhash(q);
      return { id: q.id, high: parseInt(hex.slice(0, 8), 16), low: parseInt(hex.slice(8), 16), weak: isLowConfidence(q), math: mathKey(q) };
    })
    .sort((x, y) => byId(x.id, y.id));

  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < signed.length; i++) {
    const x = signed[i]!;
    for (let j = i + 1; j < signed.length; j++) {
      const y = signed[j]!;
      if (x.math !== y.math) continue;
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
