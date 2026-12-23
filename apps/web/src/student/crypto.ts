// Giao diện mã hóa nhỏ cho web học sinh.
// TODO(core): đổi sang packages/core/src/crypto.ts của Kestrel khi merge vào main.

export interface ExamCrypto {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

const IV_LENGTH = 12;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  const normalized = b64url.replaceAll("-", "+").replaceAll("_", "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  return base64ToBytes(normalized + "=".repeat(padLen));
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Sinh khóa AES-GCM 256-bit dạng base64url (dùng cho test / demo link QR). */
export function generateBase64UrlKey(): string {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return bytesToBase64Url(raw);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Cài đặt WebCrypto AES-GCM 256-bit tối giản theo ADR 0002 §3:
 * định dạng dây = base64(iv[12] || AES-GCM(plaintext)).
 */
export async function createAesGcmCrypto(base64urlKey: string): Promise<ExamCrypto> {
  const rawKey = base64UrlToBytes(base64urlKey.trim());
  if (rawKey.byteLength !== 32) {
    throw new Error("Khóa mã hóa không hợp lệ (cần đúng 256-bit / 32 byte).");
  }

  const key = await crypto.subtle.importKey("raw", toArrayBuffer(rawKey), { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  return {
    async encrypt(plaintext: string): Promise<string> {
      const iv = new Uint8Array(IV_LENGTH);
      crypto.getRandomValues(iv);
      const data = encoder.encode(plaintext);
      const encrypted = new Uint8Array(
        await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(iv) }, key, toArrayBuffer(data)),
      );
      const combined = new Uint8Array(IV_LENGTH + encrypted.byteLength);
      combined.set(iv, 0);
      combined.set(encrypted, IV_LENGTH);
      return bytesToBase64(combined);
    },

    async decrypt(ciphertext: string): Promise<string> {
      const combined = base64ToBytes(ciphertext.trim());
      if (combined.byteLength <= IV_LENGTH) {
        throw new Error("Dữ liệu mã hóa không hợp lệ.");
      }
      const iv = combined.subarray(0, IV_LENGTH);
      const data = combined.subarray(IV_LENGTH);
      const decrypted = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: toArrayBuffer(iv) },
        key,
        toArrayBuffer(data),
      );
      return decoder.decode(decrypted);
    },
  };
}
