// Dữ liệu giả, dựng theo định dạng trong spec stored-data.
import { gzipSync } from "node:zlib";

export function emptyBackup() {
  return {
    format: "vietexam-backup",
    version: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    banks: [
      {
        id: "default",
        subject: "Kho",
        grade: "chung",
        school_year: "2026",
        name: "Kho chung",
        created_at: "2026-01-01T00:00:00.000Z",
        archived: false,
      },
    ],
    questions: [] as unknown[],
    exams: [] as unknown[],
    media: {} as Record<string, string>,
    meta: [] as unknown[],
    warnings: [] as unknown[],
    sessions: [] as unknown[],
    attempts: [] as unknown[],
  };
}

export const backupBlob = (data: unknown): Blob =>
  new Blob([new Uint8Array(gzipSync(JSON.stringify(data)))]);
