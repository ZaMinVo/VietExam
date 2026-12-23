import { describe, expect, it } from "vitest";
import { type BodyContext, DecryptError, decryptBody, encryptBody, generateKey, importKey, joinUrl, keyFromJoinUrl } from "./crypto";

declare const atob: (s: string) => string;
declare const btoa: (s: string) => string;
declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };
interface Subtle {
  importKey: (format: "raw", key: Uint8Array, algorithm: string, extractable: boolean, usages: string[]) => Promise<object>;
  decrypt: (algorithm: object, key: object, data: Uint8Array) => Promise<ArrayBuffer>;
}

const attempt = { student_code: "HS0042", selected: "B", stem: "Câu hỏi tiếng Việt: Δx = ?" };
const BASE = "https://quiz.example/j/abc123";
const ctx: BodyContext = { field: "attempt", sessionId: "s1", attemptId: "a1", seq: 3 };

async function setup() {
  const k = generateKey();
  return { k, key: await importKey(k) };
}

/** Flips one bit of byte `at` inside a base64 body. */
function tamper(body: string, at: number): string {
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  bytes[(at + bytes.length) % bytes.length]! ^= 1;
  return btoa(String.fromCharCode(...bytes));
}

describe("session crypto (plan 2.2)", () => {
  it("makes a fresh 256-bit base64url key each time", () => {
    const keys = [generateKey(), generateKey()];
    for (const k of keys) expect(k).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("round-trips a body", async () => {
    const { k, key } = await setup();
    expect(await decryptBody(await importKey(k), await encryptBody(key, attempt, ctx), ctx)).toEqual(attempt);
  });

  it("round-trips a body larger than one encoding chunk", async () => {
    const { key } = await setup();
    const big = { text: "ệ".repeat(100_000) };
    expect(await decryptBody(key, await encryptBody(key, big, ctx), ctx)).toEqual(big);
  });

  it("is base64 of a 12-byte IV, the ciphertext and a 16-byte tag (ADR 0002 §3)", async () => {
    const { key } = await setup();
    const body = await encryptBody(key, "ab", ctx);
    expect(body).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(atob(body)).toHaveLength(12 + JSON.stringify("ab").length + 16);
  });

  it("never repeats an IV or a ciphertext", async () => {
    const { key } = await setup();
    const bodies = await Promise.all(Array.from({ length: 50 }, () => encryptBody(key, attempt, ctx)));
    expect(new Set(bodies.map((b) => atob(b).slice(0, 12))).size).toBe(50);
    expect(new Set(bodies).size).toBe(50);
  });

  it("rejects the wrong key", async () => {
    const body = await encryptBody((await setup()).key, attempt, ctx);
    await expect(decryptBody((await setup()).key, body, ctx)).rejects.toThrow(DecryptError);
  });

  it.each([0, 12, -1])("rejects a body with byte %i changed", async (at) => {
    const { key } = await setup();
    await expect(decryptBody(key, tamper(await encryptBody(key, attempt, ctx), at), ctx)).rejects.toThrow(DecryptError);
  });

  it.each(["", "@@@", "AAAA"])("rejects the malformed body %j", async (body) => {
    await expect(decryptBody((await setup()).key, body, ctx)).rejects.toThrow(DecryptError);
  });

  it("puts the key only in the URL fragment, never in what is sent", async () => {
    const { k, key } = await setup();
    const url = joinUrl(BASE, k);
    expect(url).toBe(`${BASE}#k=${k}`);
    expect(keyFromJoinUrl(url)).toBe(k);
    expect(url.split("#")[0]).not.toContain(k);
    const sent = JSON.stringify({ exam_ciphertext: await encryptBody(key, attempt, ctx) });
    for (const secret of [k, "HS0042", "Câu hỏi"]) expect(sent).not.toContain(secret);
  });

  it("refuses bad keys and URLs without echoing the key", async () => {
    const k = generateKey();
    await expect(importKey(k.slice(1))).rejects.toThrow(RangeError);
    await expect(importKey(`${k}x`)).rejects.not.toThrow(k);
    expect(() => joinUrl(`${BASE}#x`, k)).toThrow(RangeError);
    expect(() => joinUrl(BASE, "short")).toThrow(RangeError);
    expect(keyFromJoinUrl(BASE)).toBeNull();
    expect(keyFromJoinUrl(`${BASE}?k=${k}`)).toBeNull();
    expect(keyFromJoinUrl(`${BASE}#k=abc`)).toBeNull();
  });
});

describe("session crypto: each body is bound to its place (ADR 0002, AAD)", () => {
  const exam: BodyContext = { field: "exam" };
  const reveal: BodyContext = { field: "reveal", sessionId: "s1" };

  it.each([exam, reveal, ctx])("round-trips the $field field", async (context) => {
    const { key } = await setup();
    expect(await decryptBody(key, await encryptBody(key, attempt, context), context)).toEqual(attempt);
  });

  it.each<[string, BodyContext, BodyContext]>([
    ["another session's attempt", ctx, { field: "attempt", sessionId: "s2", attemptId: "a1", seq: 3 }],
    ["another student's attempt", ctx, { field: "attempt", sessionId: "s1", attemptId: "a2", seq: 3 }],
    ["an old snapshot served with a newer seq", ctx, { ...ctx, seq: 4 }],
    ["a snapshot served with an older seq", ctx, { ...ctx, seq: 2 }],
    ["an attempt served as the reveal", ctx, reveal],
    ["an attempt served as the exam", ctx, exam],
    ["the reveal served as the exam", reveal, exam],
    ["the exam served as the reveal", exam, reveal],
    ["another session's reveal", reveal, { field: "reveal", sessionId: "s2" }],
  ])("rejects %s", async (_, sealed, opened) => {
    const { key } = await setup();
    await expect(decryptBody(key, await encryptBody(key, attempt, sealed), opened)).rejects.toThrow(DecryptError);
  });

  it("uses exactly the additional data of the ADR", async () => {
    const { k, key } = await setup();
    const body = Uint8Array.from(atob(await encryptBody(key, attempt, ctx)), (c) => c.charCodeAt(0));
    const raw = Uint8Array.from(atob(`${k.replace(/-/g, "+").replace(/_/g, "/")}=`), (c) => c.charCodeAt(0));
    const { subtle } = (globalThis as unknown as { crypto: { subtle: Subtle } }).crypto;
    const plain = await subtle.decrypt(
      { name: "AES-GCM", iv: body.subarray(0, 12), additionalData: new TextEncoder().encode("vietexam/v1|s1|attempt|a1|3") },
      await subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]),
      body.subarray(12),
    );
    expect(plain.byteLength).toBeGreaterThan(0);
  });

  it.each<[string, string]>([
    ["", "a1"],
    ["s1", ""],
    ["s1|attempt", "a1"],
    ["s1", "a1|x"],
  ])("refuses the ambiguous ids %j and %j", async (sessionId, attemptId) => {
    const { key } = await setup();
    const bad: BodyContext = { field: "attempt", sessionId, attemptId, seq: 3 };
    await expect(encryptBody(key, attempt, bad)).rejects.toThrow(RangeError);
    await expect(decryptBody(key, await encryptBody(key, attempt, ctx), bad)).rejects.toThrow(DecryptError);
  });

  it.each([-1, 1.5, Number.NaN, 2 ** 53, "3", undefined])("refuses the seq %j", async (seq) => {
    const { key } = await setup();
    const bad = { ...ctx, seq } as BodyContext;
    await expect(encryptBody(key, attempt, bad)).rejects.toThrow(RangeError);
    await expect(decryptBody(key, await encryptBody(key, attempt, ctx), bad)).rejects.toThrow(DecryptError);
  });
});
