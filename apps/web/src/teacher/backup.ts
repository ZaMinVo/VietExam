// One .vietexam file (gzipped JSON) with the banks, questions, images and exams; results only on request.
// Live-session keys never leave the machine. A file being restored is untrusted input.
import { MEDIA_PART } from "@vietexam/core/import/docx";
import type { ConfirmedSheet, ScannedSheet } from "@vietexam/core/omr/types";
import { BANK_META, DEFAULT_BANK_ID, defaultBank, metaKey, type BankMetaName } from "./migrate";
import {
  getDb,
  OMR_CLEAR_EPOCH_KEY,
  type Bank,
  type BankQuestion,
  type StoredExam,
  type StoredLiveAttempt,
  type StoredLiveSession,
  type StoredWarning,
} from "./storage";
import type { ScannedItem } from "./omr/ScanView";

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
  /** Only with results. Not part of `meta`: version 0.2.0 rejects a file with an unknown `meta` name. */
  class_data?: ClassData[];
}

export interface ClassData {
  bank_id: string;
  scans?: ScannedItem[];
  roster?: string;
  exam_id?: string;
}

export interface RestoreResult {
  /** Clear epoch found by the restore; differs from the caller's when another tab cleared in between. */
  clearEpochBefore: number;
  /** Larger than `clearEpochBefore` when class data was written, so stale tabs cannot overwrite it. */
  clearEpochAfter: number;
}

export interface BackupSummary {
  createdAt: string;
  banks: number;
  questions: number;
  exams: number;
  sessions: number;
  attempts: number;
  /** Present only when the file holds class data. */
  scans?: number;
  rosters?: number;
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
  const classData: ClassData[] = [];
  if (includeResults) {
    for (const bank of banks) {
      const read = async (name: string) => (await tx.objectStore("meta").get(`${bank.id}/${name}`))?.value;
      const scans = await read("omrScans");
      const roster = await read("omrRoster");
      const examId = await read("omrExamId");
      const entry: ClassData = { bank_id: bank.id };
      if (Array.isArray(scans) && scans.length > 0) entry.scans = scans as ScannedItem[];
      if (typeof roster === "string" && roster.trim()) entry.roster = roster;
      if (typeof examId === "string" && examId) entry.exam_id = examId;
      if (Object.keys(entry).length > 1) classData.push(entry);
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

  if (classData.length > 0) {
    // A file this app cannot read back is worse than no file: check it now, not on the new machine.
    const readable = classData.map((entry) => ({
      ...entry,
      scans: entry.scans?.map((s) => (isThumbnail(s.thumbnailUrl) ? s : { ...s, thumbnailUrl: "" })),
    }));
    try {
      backup.class_data = cleanClassData(JSON.parse(JSON.stringify(readable)), new Set(banks.map((b) => b.id)));
    } catch {
      throw new BackupError("Dữ liệu phiếu đã quét trên máy bị lỗi nên chưa sao lưu được. Hãy bỏ chọn kèm kết quả để sao lưu kho và đề.");
    }
  }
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

// Class data is rebuilt field by field: unknown fields never reach this machine.
type Clean<T> = (value: unknown) => T;

function keep<T>(check: Check): Clean<T> {
  return (v) => {
    if (!check(v)) throw invalid();
    return v as T;
  };
}
const nullable = <T>(clean: Clean<T>): Clean<T | null> => (v) => (v === null ? null : clean(v));
const items = <T>(clean: Clean<T>): Clean<T[]> => (v) => {
  if (!Array.isArray(v)) throw invalid();
  return v.map(clean);
};
function object<T>(fields: Record<string, Clean<unknown>>, extra: Record<string, Clean<unknown>> = {}): Clean<T> {
  return (v) => {
    if (!isRecord(v)) throw invalid();
    const copy: Record<string, unknown> = {};
    for (const [key, clean] of Object.entries(fields)) copy[key] = clean(v[key]);
    for (const [key, clean] of Object.entries(extra)) if (v[key] !== undefined) copy[key] = clean(v[key]);
    return copy as T;
  };
}

const cText = keep<string>(text);
const cNum = keep<number>(num);
const cBool = keep<boolean>(bool);
const answerLabel = keep<string | null>(oneOf("A", "B", "C", "D", null));
const doubt = keep<string>(oneOf("faint", "multiple", "erased", "missing", "unaligned"));
const digit = object({ digit: nullable(cNum), uncertain: cBool }, { reason: doubt });
const code = object({ value: nullable(cText), uncertain: cBool, digits: items(digit) });
const sheet = object<ScannedSheet>({
  questionCount: cNum,
  studentCode: code,
  variantCode: code,
  answers: items(
    object({ position: cNum, selected: answerLabel, uncertain: cBool, fills: items(cNum) }, { reason: doubt }),
  ),
  blocked: cBool,
  corners: items(object({ x: cNum, y: cNum })),
});
const confirmed = object<ConfirmedSheet>({ studentCode: cText, variantCode: cText, answers: items(answerLabel) });

const JPEG_PREFIX = "data:image/jpeg;base64,";
function isThumbnail(value: unknown): boolean {
  if (value === "") return true;
  if (typeof value !== "string" || !value.startsWith(JPEG_PREFIX)) return false;
  const data = value.slice(JPEG_PREFIX.length);
  return data.length > 0 && data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data);
}

const scannedItem = object<ScannedItem>(
  {
    id: cText,
    fileName: cText,
    source: keep<string>(oneOf("file", "camera", "phone")),
    status: keep<string>(oneOf("confirmed", "needs_review", "error")),
    elapsedMs: cNum,
    thumbnailUrl: keep<string>(isThumbnail),
    sheet: nullable(sheet),
    confirmed: nullable(confirmed),
    errorCode: nullable(keep<string>(oneOf("BAD_IMAGE", "MARKERS_NOT_FOUND", "SHEET_NOT_FLAT", "MULTIPLE_SHEETS"))),
    errorMessage: nullable(cText),
  },
  {
    phoneKey: cText,
    scannedAt: cText,
    examId: cText,
    manualConfirmed: cBool,
    awaitingExamConfirm: cBool,
    needsManualReconfirm: cBool,
  },
);
const classEntry = object<ClassData>({ bank_id: cText }, { scans: items(scannedItem), roster: cText, exam_id: cText });

function cleanClassData(value: unknown, banks: Set<unknown>): ClassData[] {
  const entries = items(classEntry)(value);
  const seen = new Set<string>();
  for (const { bank_id, scans = [] } of entries) {
    if (!banks.has(bank_id) || seen.has(bank_id)) throw invalid();
    seen.add(bank_id);
    if (new Set(scans.map((s) => s.id)).size !== scans.length) throw invalid();
  }
  return entries;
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
    if (data.class_data !== undefined) data.class_data = cleanClassData(data.class_data, banks);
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
      ...(backup.class_data
        ? {
            scans: backup.class_data.reduce((sum, entry) => sum + (entry.scans?.length ?? 0), 0),
            rosters: backup.class_data.filter((entry) => entry.roster?.trim()).length,
          }
        : {}),
    },
  };
}

/**
 * "merge" adds what is missing and never overwrites; "replace" first empties the banks.
 * Sessions and results already on this machine are kept in both modes: their keys exist nowhere else.
 * Scanned sheets and class lists are only ever added. `backup` must come from readBackup. All or nothing.
 */
export async function restoreBackup(backup: Backup, mode: "merge" | "replace"): Promise<RestoreResult> {
  const media = Object.entries(backup.media).map(([name, data]) => [name, fromBase64(data)] as const);
  const restoredAt = new Date().toISOString();
  const db = await getDb();
  const tx = db.transaction(
    ["banks", "bank_questions", "exams", "media", "meta", "warnings", "sessions", "attempts"],
    "readwrite",
  );
  try {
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
    // Exams kept from this machine that grade differently from the file's: their restored sheets need a teacher.
    const changedExams = new Set<string>();
    for (const exam of backup.exams) {
      const store = tx.objectStore("exams");
      const local = await store.get(exam.id);
      if (!local) await store.put(exam);
      else if (gradingOf(local) !== gradingOf(exam)) changedExams.add(exam.id);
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

    const metaStore = tx.objectStore("meta");
    let wroteClassData = false;
    for (const { bank_id, scans = [], roster, exam_id } of backup.class_data ?? []) {
      const read = async (name: string) => (await metaStore.get(`${bank_id}/${name}`))?.value;
      const write = async (name: string, value: unknown) => {
        await metaStore.put({ key: `${bank_id}/${name}`, value });
        wroteClassData = true;
      };
      const stored = await read("omrScans");
      const local = Array.isArray(stored) ? (stored as ScannedItem[]) : [];
      const ids = new Set(local.map((s) => s.id));
      const phoneKeys = new Set(local.flatMap((s) => (s.phoneKey ? [s.phoneKey] : [])));
      const added: ScannedItem[] = [];
      for (const scan of scans) {
        if (ids.has(scan.id) || (scan.phoneKey && phoneKeys.has(scan.phoneKey))) continue;
        ids.add(scan.id);
        if (scan.phoneKey) phoneKeys.add(scan.phoneKey);
        added.push(scan.examId && changedExams.has(scan.examId) ? needsReconfirm(scan) : scan);
      }
      if (added.length > 0) await write("omrScans", [...local, ...added]);
      const localRoster = await read("omrRoster");
      if (roster?.trim() && !(typeof localRoster === "string" && localRoster.trim())) await write("omrRoster", roster);
      if (exam_id && !(await read("omrExamId"))) {
        const exam = await tx.objectStore("exams").get(exam_id);
        if (exam?.bank_id === bank_id) await write("omrExamId", exam_id);
      }
    }
    const epoch = (await metaStore.get(OMR_CLEAR_EPOCH_KEY))?.value;
    const clearEpochBefore = typeof epoch === "number" && Number.isFinite(epoch) ? epoch : 0;
    const clearEpochAfter = wroteClassData ? clearEpochBefore + 1 : clearEpochBefore;
    if (wroteClassData) await metaStore.put({ key: OMR_CLEAR_EPOCH_KEY, value: clearEpochAfter });
    await tx.done;
    return { clearEpochBefore, clearEpochAfter };
  } catch (error) {
    // A put that throws does not abort by itself; without this the earlier writes would be committed.
    tx.done.catch(() => undefined);
    try {
      tx.abort();
    } catch {
      // Already finished or aborted.
    }
    throw error;
  }
}

/** What decides a paper score, independent of key order in the JSON. */
function gradingOf({ variants, answer_key }: StoredExam): string {
  return JSON.stringify([variants, answer_key], (_key, value: unknown) =>
    isRecord(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value,
  );
}

/** The state the scan screen uses after the teacher switches exams: corrections stay, approval does not. */
function needsReconfirm(scan: ScannedItem): ScannedItem {
  return {
    ...scan,
    // Undefined fields are kept by IndexedDB; the scan screen reads them as "no exam".
    examId: undefined,
    status: scan.status === "error" ? "error" : "needs_review",
    manualConfirmed: false,
    awaitingExamConfirm: false,
    needsManualReconfirm: true,
  };
}
