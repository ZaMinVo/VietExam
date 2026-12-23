// Dùng trực tiếp @vietexam/core/crypto với AAD ràng ngữ cảnh (session_id, field, attempt_id, seq).
import {
  decryptBody,
  encryptBody,
  generateKey,
  importKey,
  type BodyContext,
} from "@vietexam/core/crypto";

export { generateKey, type BodyContext };

export interface ExamCrypto {
  encrypt(value: unknown, context: BodyContext): Promise<string>;
  decrypt(ciphertext: string, context: BodyContext): Promise<unknown>;
}

export async function createExamCrypto(base64urlKey: string): Promise<ExamCrypto> {
  const key = await importKey(base64urlKey.trim());
  return {
    encrypt: (value, context) => encryptBody(key, value, context),
    decrypt: (ciphertext, context) => decryptBody(key, ciphertext, context),
  };
}
