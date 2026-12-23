// Bounded reading of an untrusted .docx (zip) package. Nothing is written to disk and nothing is fetched.
import { Inflate } from "fflate";

declare const TextDecoder: new (label?: string, options?: { fatal: boolean }) => { decode: (b: Uint8Array) => string };

export const MAX_DOCX_BYTES = 20 * 1024 * 1024;
export const MAX_DOCX_UNZIPPED_BYTES = 100 * 1024 * 1024;
export const MAX_DOCX_ENTRIES = 2000;

export class DocxError extends Error {
  constructor(
    readonly code: "FILE_TOO_LARGE" | "ZIP_BOMB" | "UNKNOWN_FORMAT",
    message: string,
  ) {
    super(message);
  }
}
const bad = (message = "File .docx bị hỏng hoặc không đúng định dạng.") => new DocxError("UNKNOWN_FORMAT", message);
const bomb = (message = "Nội dung giải nén của file vượt giới hạn an toàn.") => new DocxError("ZIP_BOMB", message);

interface Entry {
  method: number;
  packed: Uint8Array;
  size: number;
}

export interface Package {
  has: (name: string) => boolean;
  names: string[];
  /** Inflates one entry; throws as soon as it outgrows `limit`, its declared size or the package budget. */
  read: (name: string, limit?: number) => Uint8Array;
}

function safeName(name: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\\\x00-\x1f]|^\/|^[a-z]:/i.test(name)) return false;
  return !name.split("/").some((part) => part === ".." || part === ".");
}

export function openPackage(bytes: Uint8Array): Package {
  if (bytes.byteLength > MAX_DOCX_BYTES) throw new DocxError("FILE_TOO_LARGE", "File .docx lớn hơn 20 MB.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  if (bytes.byteLength >= 4 && u32(0) === 0xe011cfd0) {
    throw bad("File .doc cũ hoặc có mật khẩu không được hỗ trợ. Hãy lưu lại dạng .docx.");
  }

  // The end record is in the last 22 + 65535 bytes.
  let end = bytes.byteLength - 22;
  while (end >= 0 && end >= bytes.byteLength - 65557 && u32(end) !== 0x06054b50) end--;
  if (end < 0 || u32(end) !== 0x06054b50) throw bad();

  const count = u16(end + 10);
  if (count > MAX_DOCX_ENTRIES) throw bomb("File có quá nhiều mục bên trong (tối đa 2.000).");

  const entries = new Map<string, Entry>();
  const seen = new Set<string>();
  const utf8 = new TextDecoder("utf-8");
  let at = u32(end + 16);
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) throw bad();
    const flags = u16(at + 8);
    const method = u16(at + 10);
    const packedSize = u32(at + 20);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const local = u32(at + 42);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);

    if (!safeName(name)) throw bad("File chứa đường dẫn bất thường bên trong.");
    if (seen.has(name.toLowerCase())) throw bad("File có hai mục trùng tên bên trong.");
    seen.add(name.toLowerCase());
    total += size;
    if (total > MAX_DOCX_UNZIPPED_BYTES) throw bomb();
    if (flags & 1 || (method !== 0 && method !== 8)) throw bad("File được mã hóa hoặc nén kiểu không hỗ trợ.");

    if (local + 30 > bytes.byteLength || u32(local) !== 0x04034b50) throw bad();
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + packedSize > bytes.byteLength) throw bad();
    entries.set(name, { method, size, packed: bytes.subarray(start, start + packedSize) });
  }

  let budget = MAX_DOCX_UNZIPPED_BYTES;
  const read = (name: string, limit = MAX_DOCX_UNZIPPED_BYTES): Uint8Array => {
    const entry = entries.get(name);
    if (!entry) throw bad();
    const max = Math.min(entry.size, limit, budget);
    if (entry.size > max) throw bomb();

    const chunks: Uint8Array[] = [];
    let length = 0;
    const take = (chunk: Uint8Array) => {
      length += chunk.length;
      // Headers can lie, so the real output is counted too.
      if (length > max) throw bomb();
      chunks.push(chunk);
    };
    if (entry.method === 0) take(entry.packed);
    else {
      const inflate = new Inflate(take);
      try {
        // Small input slices bound how far one step can overshoot (deflate expands at most ~1032×).
        for (let i = 0; i < entry.packed.length || i === 0; i += 4096) {
          inflate.push(entry.packed.subarray(i, i + 4096), i + 4096 >= entry.packed.length);
        }
      } catch (error) {
        throw error instanceof DocxError ? error : bad();
      }
    }
    budget -= length;

    const out = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  };

  return { has: (name) => entries.has(name), names: [...entries.keys()], read };
}
