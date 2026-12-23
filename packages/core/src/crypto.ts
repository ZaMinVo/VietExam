// End-to-end encryption for the relay (plan 2.2, ADR 0002 §3). The relay only ever sees
// base64(iv || AES-256-GCM ciphertext and tag); the key travels in the "#k=" fragment of the
// join link, which browsers do not send to a server.

interface Subtle {
  importKey: (format: "raw", key: Uint8Array, algorithm: string, extractable: boolean, usages: string[]) => Promise<object>;
  encrypt: (algorithm: object, key: object, data: Uint8Array) => Promise<ArrayBuffer>;
  decrypt: (algorithm: object, key: object, data: Uint8Array) => Promise<ArrayBuffer>;
}

declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };
declare const TextDecoder: new (label: string, options: { fatal: boolean }) => { decode: (b: ArrayBuffer) => string };
declare const btoa: (s: string) => string;
declare const atob: (s: string) => string;

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** An AES-GCM CryptoKey that cannot be exported again. */
export type SessionKey = object;

/** Wrong key, changed data, wrong context or not one of our bodies. The message never carries content. */
export class DecryptError extends Error {
  constructor() {
    super("Không giải mã được dữ liệu: sai khóa hoặc dữ liệu đã bị thay đổi.");
    this.name = "DecryptError";
  }
}

/**
 * Where a body belongs. It is authenticated as additional data, so the relay cannot move a ciphertext to another
 * session, student or field. The exam has no session id: it is encrypted before the relay issues one. That is why
 * every session must have its own key (`generateKey()`). An attempt is also bound to its `seq`: open it with the seq
 * the relay returned with it, so an older snapshot cannot be passed off as a newer one. The relay can still resend
 * an old snapshot under its old seq: the reader must ignore a seq lower than one it already has.
 */
export type BodyContext =
  | { field: "exam" }
  | { field: "reveal"; sessionId: string }
  | { field: "attempt"; sessionId: string; attemptId: string; seq: number };

/** UTF-8 of "vietexam/v1|session_id|field|attempt_id" (ADR 0002 §3); an attempt appends "|seq". */
function additionalData(context: BodyContext): Uint8Array {
  const id = (value: string) => {
    // "|" would let two different contexts give the same bytes.
    if (!value || value.includes("|")) throw new RangeError("Mã phiên hoặc mã bài không hợp lệ.");
    return value;
  };
  const session = context.field === "exam" ? "" : id(context.sessionId);
  let attempt = "";
  if (context.field === "attempt") {
    if (!Number.isSafeInteger(context.seq) || context.seq < 0) throw new RangeError("Số thứ tự bài làm không hợp lệ.");
    attempt = `${id(context.attemptId)}|${context.seq}`;
  }
  return new TextEncoder().encode(`vietexam/v1|${session}|${context.field}|${attempt}`);
}

function webCrypto() {
  const { crypto } = globalThis as unknown as {
    crypto?: { getRandomValues: (a: Uint8Array) => Uint8Array; subtle?: Subtle };
  };
  if (!crypto?.subtle) throw new Error("Trình duyệt chỉ cho mã hóa trên HTTPS hoặc localhost.");
  return { random: (n: number) => crypto.getRandomValues(new Uint8Array(n)), subtle: crypto.subtle };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** 256 random bits, base64url without padding. */
export function generateKey(): string {
  return toBase64(webCrypto().random(32)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function importKey(key: string): Promise<SessionKey> {
  if (!KEY_PATTERN.test(key)) throw new RangeError("Khóa phiên không hợp lệ.");
  const raw = fromBase64(`${key.replace(/-/g, "+").replace(/_/g, "/")}=`);
  return webCrypto().subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** The value for any `*_ciphertext` field. A new random IV is drawn on every call. */
export async function encryptBody(key: SessionKey, value: unknown, context: BodyContext): Promise<string> {
  const { random, subtle } = webCrypto();
  const iv = random(IV_BYTES);
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const algorithm = { name: "AES-GCM", iv, additionalData: additionalData(context) };
  const sealed = new Uint8Array(await subtle.encrypt(algorithm, key, plain));
  const body = new Uint8Array(IV_BYTES + sealed.length);
  body.set(iv);
  body.set(sealed, IV_BYTES);
  return toBase64(body);
}

/** Returns untyped JSON: a key holder can send anything, so callers must check the shape. */
export async function decryptBody(key: SessionKey, body: string, context: BodyContext): Promise<unknown> {
  const { subtle } = webCrypto();
  try {
    const bytes = fromBase64(body);
    if (bytes.length < IV_BYTES + TAG_BYTES) throw new DecryptError();
    const plain = await subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, IV_BYTES), additionalData: additionalData(context) },
      key,
      bytes.subarray(IV_BYTES),
    );
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)) as unknown;
  } catch {
    throw new DecryptError();
  }
}

export function joinUrl(joinUrlBase: string, key: string): string {
  if (joinUrlBase.includes("#") || !KEY_PATTERN.test(key)) throw new RangeError("Không tạo được link tham gia.");
  return `${joinUrlBase}#k=${key}`;
}

/** The key from a join link or `location.hash`, or null. */
export function keyFromJoinUrl(url: string): string | null {
  return /#k=([A-Za-z0-9_-]{43})$/.exec(url)?.[1] ?? null;
}
