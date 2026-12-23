import { describe, expect, it } from "vitest";
import { DecryptError, decryptBody, encryptBody, generateKey, importKey, joinUrl, keyFromJoinUrl } from "./crypto";

declare const atob: (s: string) => string;
declare const btoa: (s: string) => string;

const attempt = { student_code: "HS0042", selected: "B", stem: "Câu hỏi tiếng Việt: Δx = ?" };
const BASE = "https://quiz.example/j/abc123";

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
    expect(await decryptBody(await importKey(k), await encryptBody(key, attempt))).toEqual(attempt);
  });

  it("round-trips a body larger than one encoding chunk", async () => {
    const { key } = await setup();
    const big = { text: "ệ".repeat(100_000) };
    expect(await decryptBody(key, await encryptBody(key, big))).toEqual(big);
  });

  it("is base64 of a 12-byte IV, the ciphertext and a 16-byte tag (ADR 0002 §3)", async () => {
    const { key } = await setup();
    const body = await encryptBody(key, "ab");
    expect(body).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(atob(body)).toHaveLength(12 + JSON.stringify("ab").length + 16);
  });

  it("never repeats an IV or a ciphertext", async () => {
    const { key } = await setup();
    const bodies = await Promise.all(Array.from({ length: 50 }, () => encryptBody(key, attempt)));
    expect(new Set(bodies.map((b) => atob(b).slice(0, 12))).size).toBe(50);
    expect(new Set(bodies).size).toBe(50);
  });

  it("rejects the wrong key", async () => {
    const body = await encryptBody((await setup()).key, attempt);
    await expect(decryptBody((await setup()).key, body)).rejects.toThrow(DecryptError);
  });

  it.each([0, 12, -1])("rejects a body with byte %i changed", async (at) => {
    const { key } = await setup();
    await expect(decryptBody(key, tamper(await encryptBody(key, attempt), at))).rejects.toThrow(DecryptError);
  });

  it.each(["", "@@@", "AAAA"])("rejects the malformed body %j", async (body) => {
    await expect(decryptBody((await setup()).key, body)).rejects.toThrow(DecryptError);
  });

  it("puts the key only in the URL fragment, never in what is sent", async () => {
    const { k, key } = await setup();
    const url = joinUrl(BASE, k);
    expect(url).toBe(`${BASE}#k=${k}`);
    expect(keyFromJoinUrl(url)).toBe(k);
    expect(url.split("#")[0]).not.toContain(k);
    const sent = JSON.stringify({ exam_ciphertext: await encryptBody(key, attempt) });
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
