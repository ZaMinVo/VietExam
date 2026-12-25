// One .vietexam file (gzipped JSON) with the banks, questions, images and exams; results only on request.
// Live-session keys never leave the machine. A file being restored is untrusted input.
import { MEDIA_PART } from "@vietexam/core/import/docx";
import { BANK_META, DEFAULT_BANK_ID, defaultBank, metaKey, type BankMetaName } from "./migrate";
import {
  getDb,
  type Bank,
  type BankQuestion,
  type StoredExam,
  type StoredLiveAttempt,
  type StoredLiveSession,
  type StoredWarning,
} from "./storage";

export const BACKUP_FILE_EXTENSION = ".vietexam";
/** Limit on the unpacked content, for writing and for reading. */
export const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const FORMAT = "vietexam-backup";
const VERSION = 1;

type SessionResult = Omit<StoredLiveSession, "teacher_token" | "key_string" | "join_link">;

export interface Backup {
  format: typeof FORMAT;
  version: typeof VERSION;
  created_at: string;
  banks: Bank[];
  questions: BankQuestion[];
  exams: StoredExam[];
  /** Base64 by part name. */
  media: Record<string, string>;
  meta: { bank_id: string; name: BankMetaName; value: unknown }[];
  warnings: StoredWarning[];
  sessions: SessionResult[];
  attempts: StoredLiveAttempt[];
}

export interface BackupSummary {
  createdAt: string;
  banks: number;
  questions: number;
  exams: number;
  sessions: number;
  attempts: number;
}

/** The message is shown to the teacher. */
export class BackupError extends Error {
  override name = "BackupError";
}

const tooLarge = () => new BackupError("Dữ liệu vượt quá 200 MB, không sao lưu hoặc khôi phục được.");
const invalid = () => new BackupError("Tệp sao lưu bị hỏng hoặc không phải của VietExam.");

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function withoutKeys(session: StoredLiveSession): SessionResult {
  const copy: Partial<StoredLiveSession> = { ...session };
  delete copy.teacher_token;
  delete copy.key_string;
  delete copy.join_link;
  return copy as SessionResult;
}

export async function createBackup({ includeResults = false }: { includeResults?: boolean } = {}): Promise<Blob> {
  const db = await getDb();
  const tx = db.transaction(
    ["banks", "bank_questions", "exams", "media", "meta", "warnings", "sessions", "attempts"],
    "readonly",
  );
  const banks = await tx.objectStore("banks").getAll();
  const media: Record<string, string> = {};
  for (let cursor = await tx.objectStore("media").openCursor(); cursor; cursor = await cursor.continue()) {
    media[cursor.key] = toBase64(cursor.value);
  }
  const meta: Backup["meta"] = [];
  for (const bank of banks) {
    for (const name of BANK_META) {
      const row = await tx.objectStore("meta").get(metaKey(bank.id, name));
      if (row) meta.push({ bank_id: bank.id, name, value: row.value });
    }
  }
  const backup: Backup = {
    format: FORMAT,
    version: VERSION,
    created_at: new Date().toISOString(),
    banks,
    questions: await tx.objectStore("bank_questions").getAll(),
    exams: await tx.objectStore("exams").getAll(),
    media,
    meta,
    warnings: await tx.objectStore("warnings").getAll(),
    sessions: includeResults ? (await tx.objectStore("sessions").getAll()).map(withoutKeys) : [],
    attempts: includeResults ? await tx.objectStore("attempts").getAll() : [],
  };
  await tx.done;

  const json = new Blob([JSON.stringify(backup)]);
  if (json.size > MAX_BACKUP_BYTES) throw tooLarge();
  return new Response(json.stream().pipeThrough(new CompressionStream("gzip"))).blob();
}

/** Stops as soon as the limit is passed, so a gzip bomb is never held in memory. */
async function unpack(file: Blob): Promise<string> {
  if (file.size > MAX_BACKUP_BYTES) throw tooLarge();
  const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BACKUP_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return new Blob(chunks).text();
}

type Check = (value: unknown) => boolean;

const text: Check = (v) => typeof v === "string";
const num: Check = (v) => typeof v === "number" && Number.isFinite(v);
const bool: Check = (v) => typeof v === "boolean";
const oneOf = (...allowed: unknown[]): Check => (v) => allowed.includes(v);
const optional = (check: Check): Check => (v) => v === undefined || check(v);
const list = (check: Check): Check => (v) => Array.isArray(v) && v.every(check);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const dictionary = (check: Check): Check => (v) => isRecord(v) && Object.values(v).every(check);
const shape = (fields: Record<string, Check>): Check => (v) =>
  isRecord(v) && Object.entries(fields).every(([key, check]) => check(v[key]));

const level = oneOf("nhan_biet", "thong_hieu", "van_dung");
const rich = list(shape({ kind: oneOf("text", "ooxml"), text, ooxml: optional(text), media: optional(list(text)) }));
const mixConfig = shape({
  variant_count: num,
  seed: text,
  question_ids: list(text),
  locked_tail: list(text),
  shuffle_options: bool,
  balance_topics: bool,
});
const META_VALUES: Record<BankMetaName, Check> = {
  mixConfig,
  duplicateDecisions: dictionary(oneOf("pending", "keep_both", "drop_a", "drop_b")),
  lastImport: shape({
    fileName: text,
    importedAt: text,
    questionCount: num,
    warningCount: num,
    rejected: bool,
    mode: optional(oneOf("merge", "replace")),
    addedCount: optional(num),
  }),
};

function backupCheck(banks: Set<unknown>): Check {
  const bankId: Check = (v) => banks.has(v);
  return shape({
    format: oneOf(FORMAT),
    version: oneOf(VERSION),
    created_at: text,
    banks: list(shape({ id: text, subject: text, grade: text, school_year: text, name: text, created_at: text, archived: bool })),
    questions: list(
      shape({
        id: text,
        bank_id: bankId,
        type: oneOf("single", "true_false", "short"),
        stem: rich,
        options: list(shape({ id: text, content: rich })),
        correct: list(text),
        keep_option_order: bool,
        topic: text,
        tags: list(text),
        source: shape({ file: text, locator: text }),
        simhash: text,
        low_confidence_hash: bool,
        has_media: bool,
        has_ole_equation: bool,
        explanation: optional(rich),
        chapter: optional(text),
        level: optional(level),
      }),
    ),
    exams: list(
      shape({
        id: text,
        bank_id: bankId,
        title: text,
        created_at: text,
        blueprint: optional(list(shape({ count: num, chapter: optional(text), level: optional(level) }))),
        mix_config: mixConfig,
        variants: list(
          shape({
            variant_code: text,
            seed: text,
            items: list(shape({ position: num, question_id: text, option_order: list(text) })),
          }),
        ),
        answer_key: optional(shape({ exam_id: text, variants: dictionary(list(text)) })),
      }),
    ),
    media: (v) => isRecord(v) && Object.entries(v).every(([name, data]) => MEDIA_PART.test(name) && text(data)),
    meta: list(
      (v) =>
        shape({ bank_id: bankId, name: oneOf(...BANK_META) })(v) &&
        META_VALUES[(v as { name: BankMetaName }).name]((v as { value: unknown }).value),
    ),
    warnings: list(shape({ id: text, bank_id: bankId, code: text, severity: oneOf("info", "warning", "error"), locator: text, message: text })),
    sessions: list(
      shape({
        session_id: text,
        relay_base: text,
        title: text,
        variant_code: text,
        ends_at: text,
        expires_at: text,
        created_at: text,
        status: oneOf("open", "closed"),
        revealed: bool,
        question_count: num,
        question_order: optional(list(text)),
        reveal_payload: shape({ answers: dictionary(shape({ correct: list(text), explanation: optional(rich) })) }),
        cursor: text,
        bank_id: optional(text),
        exam_id: optional(text),
      }),
    ),
    attempts: list(
      shape({
        session_id: text,
        attempt_id: text,
        student_code: text,
        seq: num,
        submitted: bool,
        answered_count: num,
        total_count: num,
        events: list(shape({ attempt_id: text, question_id: text, position: num, selected: (v) => v === null || text(v) })),
      }),
    ),
  });
}

/** Checks the whole file and returns what it holds, for the preview. Writes nothing. */
export async function readBackup(file: Blob): Promise<{ backup: Backup; summary: BackupSummary }> {
  let data: unknown;
  try {
    data = JSON.parse(await unpack(file));
    if (!isRecord(data) || !Array.isArray(data.banks)) throw invalid();
    const banks = new Set(data.banks.map((b) => (isRecord(b) ? b.id : undefined)));
    if (!backupCheck(banks)(data)) throw invalid();
    Object.values(data.media as Record<string, string>).forEach(fromBase64);
  } catch (error) {
    throw error instanceof BackupError ? error : invalid();
  }
  const backup = data as unknown as Backup;
  return {
    backup,
    summary: {
      createdAt: backup.created_at,
      banks: backup.banks.length,
      questions: backup.questions.length,
      exams: backup.exams.length,
      sessions: backup.sessions.length,
      attempts: backup.attempts.length,
    },
  };
}

/**
 * "merge" adds what is missing and never overwrites; "replace" first empties the banks.
 * Sessions and results already on this machine are kept in both modes: their keys exist nowhere else.
 * `backup` must come from readBackup. All or nothing.
 */
export async function restoreBackup(backup: Backup, mode: "merge" | "replace"): Promise<void> {
  const media = Object.entries(backup.media).map(([name, data]) => [name, fromBase64(data)] as const);
  const restoredAt = new Date().toISOString();
  const db = await getDb();
  const tx = db.transaction(
    ["banks", "bank_questions", "exams", "media", "meta", "warnings", "sessions", "attempts"],
    "readwrite",
  );
  if (mode === "replace") {
    for (const name of ["banks", "bank_questions", "exams", "media", "warnings"] as const) {
      await tx.objectStore(name).clear();
    }
    // `meta` also holds data that backups never contain (OMR scans/roster/exam link, active phone scan, v3 keys).
    const metaStore = tx.objectStore("meta");
    for (const key of await metaStore.getAllKeys()) {
      if (typeof key === "string" && BANK_META.some((name) => key.endsWith(`/${name}`))) {
        await metaStore.delete(key);
      }
    }
  }
  for (const bank of backup.banks) {
    const store = tx.objectStore("banks");
    if (!(await store.getKey(bank.id))) await store.put(bank);
  }
  if (!(await tx.objectStore("banks").getKey(DEFAULT_BANK_ID))) await tx.objectStore("banks").put(defaultBank());
  for (const question of backup.questions) {
    const store = tx.objectStore("bank_questions");
    if (!(await store.getKey([question.bank_id, question.id]))) await store.put(question);
  }
  for (const exam of backup.exams) {
    const store = tx.objectStore("exams");
    if (!(await store.getKey(exam.id))) await store.put(exam);
  }
  for (const [name, bytes] of media) {
    const store = tx.objectStore("media");
    if (!(await store.getKey(name))) await store.put(bytes, name);
  }
  for (const { bank_id, name, value } of backup.meta) {
    const store = tx.objectStore("meta");
    const key = metaKey(bank_id, name);
    if (!(await store.getKey(key))) await store.put({ key, value });
  }
  for (const warning of backup.warnings) {
    const store = tx.objectStore("warnings");
    if (!(await store.getKey(warning.id))) await store.put(warning);
  }
  for (const session of backup.sessions) {
    const store = tx.objectStore("sessions");
    if (await store.getKey(session.session_id)) continue;
    // Without keys the relay cannot be reached, so the session counts as over.
    await store.put({
      ...session,
      teacher_token: "",
      key_string: "",
      join_link: "",
      status: "closed",
      expires_at: restoredAt,
      restored: true,
    });
  }
  for (const attempt of backup.attempts) {
    const store = tx.objectStore("attempts");
    if (!(await store.getKey([attempt.session_id, attempt.attempt_id]))) await store.put(attempt);
  }
  await tx.done;
}
