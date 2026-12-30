import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type {
  AnswerKey,
  AttemptEvent,
  BlueprintCell,
  DuplicatePair,
  ExamVariant,
  MixConfig,
  OptionId,
  ParseWarning,
  Question,
  QuestionId,
  RichBlock,
} from "@vietexam/core/schema";
import { DEFAULT_BANK_ID, defaultBank, metaKey, migrateToBanks, type BankMetaName } from "./migrate";

export { DEFAULT_BANK_ID };

const DB_NAME = "vietexam-teacher-db";
const DB_VERSION = 4;

export interface StoredLiveSession {
  session_id: string;
  teacher_token: string;
  key_string: string;
  relay_base: string;
  join_link: string;
  title: string;
  variant_code: string;
  ends_at: string;
  expires_at: string;
  created_at: string;
  status: "open" | "closed";
  revealed: boolean;
  question_count: number;
  /** Question IDs ordered by position (1-indexed via array index + 1) for the issued variant. */
  question_order?: string[];
  reveal_payload: {
    answers: Record<QuestionId, { correct: OptionId[]; explanation?: RichBlock[] }>;
  };
  cursor: string;
  bank_id?: string;
  exam_id?: string;
  /** Read back from a backup file: results only, without the keys needed to reach the relay. */
  restored?: boolean;
}

/** One question bank per subject, grade and school year. */
export interface Bank {
  id: string;
  subject: string;
  grade: string;
  school_year: string;
  name: string;
  created_at: string;
  archived: boolean;
}

export type BankDetails = Pick<Bank, "subject" | "grade" | "school_year">;

export type BankQuestion = Question & { bank_id: string };

export interface StoredExam {
  id: string;
  bank_id: string;
  title: string;
  blueprint?: BlueprintCell[];
  mix_config: MixConfig;
  variants: ExamVariant[];
  answer_key?: AnswerKey;
  created_at: string;
}

export interface StoredLiveAttempt {
  session_id: string;
  attempt_id: string;
  student_code: string;
  seq: number;
  submitted: boolean;
  answered_count: number;
  total_count: number;
  events: AttemptEvent[];
}

export interface StoredWarning extends ParseWarning {
  id: string;
  bank_id: string;
}

export interface LastImportMeta {
  fileName: string;
  importedAt: string;
  questionCount: number;
  warningCount: number;
  rejected: boolean;
  mode?: "merge" | "replace";
  addedCount?: number;
}

export type DuplicateDecisionsMap = Record<string, DuplicatePair["decision"]>;

export interface TeacherDbSchema extends DBSchema {
  banks: {
    key: string;
    value: Bank;
  };
  bank_questions: {
    key: [string, QuestionId];
    value: BankQuestion;
    indexes: { "by-bank": string; "by-bank-chapter-level": [string, string, string] };
  };
  exams: {
    key: string;
    value: StoredExam;
    indexes: { "by-bank": string };
  };
  /** v3 store: read only by the v4 migration, kept as the way back. */
  questions: {
    key: QuestionId;
    value: Question;
    indexes: { "by-topic": string };
  };
  warnings: {
    key: string;
    value: StoredWarning;
  };
  meta: {
    key: string;
    value: { key: string; value: unknown };
  };
  media: {
    key: string;
    value: Uint8Array;
  };
  sessions: {
    key: string;
    value: StoredLiveSession;
  };
  attempts: {
    key: [string, string];
    value: StoredLiveAttempt;
    indexes: { "by-session": string };
  };
}

let dbPromise: Promise<IDBPDatabase<TeacherDbSchema>> | null = null;

export function getDb(): Promise<IDBPDatabase<TeacherDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<TeacherDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, tx) {
        if (!db.objectStoreNames.contains("questions")) {
          const store = db.createObjectStore("questions", { keyPath: "id" });
          store.createIndex("by-topic", "topic");
        }
        if (!db.objectStoreNames.contains("warnings")) {
          db.createObjectStore("warnings", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("media")) {
          db.createObjectStore("media");
        }
        if (!db.objectStoreNames.contains("sessions")) {
          db.createObjectStore("sessions", { keyPath: "session_id" });
        }
        if (!db.objectStoreNames.contains("attempts")) {
          const attemptsStore = db.createObjectStore("attempts", { keyPath: ["session_id", "attempt_id"] });
          attemptsStore.createIndex("by-session", "session_id");
        }
        if (oldVersion < 4) {
          db.createObjectStore("banks", { keyPath: "id" });
          const bankQuestions = db.createObjectStore("bank_questions", { keyPath: ["bank_id", "id"] });
          bankQuestions.createIndex("by-bank", "bank_id");
          bankQuestions.createIndex("by-bank-chapter-level", ["bank_id", "chapter", "level"]);
          db.createObjectStore("exams", { keyPath: "id" }).createIndex("by-bank", "bank_id");
          // A half-moved bank is worse than none: any failure leaves the database at v3.
          migrateToBanks(tx).catch(() => tx.abort());
        }
      },
      // A newer version in another tab must be able to upgrade.
      blocking() {
        void dbPromise?.then((db) => db.close());
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

const MAX_BANK_FIELD = 40;

function bankFields(details: BankDetails): BankDetails & { name: string } {
  const [subject, grade, school_year] = [details.subject, details.grade, details.school_year].map((value) => {
    const text = value.trim();
    if (!text || text.length > MAX_BANK_FIELD) throw new Error("Môn, lớp và năm học phải có từ 1 đến 40 ký tự.");
    return text;
  }) as [string, string, string];
  return { subject, grade, school_year, name: `${subject} ${grade} · ${school_year}` };
}

/** Oldest first; "Kho chung" is always among them. */
export async function listBanks(): Promise<Bank[]> {
  const db = await getDb();
  const banks = await db.getAll("banks");
  return banks.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function createBank(details: BankDetails): Promise<Bank> {
  const bank: Bank = {
    id: crypto.randomUUID(),
    ...bankFields(details),
    created_at: new Date().toISOString(),
    archived: false,
  };
  const db = await getDb();
  await db.add("banks", bank);
  return bank;
}

export async function updateBank(bankId: string, changes: Partial<BankDetails> & { archived?: boolean }): Promise<Bank> {
  const db = await getDb();
  const current = await db.get("banks", bankId);
  if (!current) throw new Error("Không tìm thấy kho câu hỏi.");
  const renamed = changes.subject !== undefined || changes.grade !== undefined || changes.school_year !== undefined;
  const next: Bank = {
    ...current,
    ...(renamed ? bankFields({ ...current, ...changes }) : {}),
    archived: changes.archived ?? current.archived,
  };
  await db.put("banks", next);
  return next;
}

/** Xóa một kho câu hỏi cùng toàn bộ câu, cảnh báo, đề thi và cấu hình riêng của kho đó (không cho xóa Kho chung). */
export async function deleteBank(bankId: string): Promise<void> {
  if (bankId === DEFAULT_BANK_ID) throw new Error("Không thể xóa Kho chung.");
  const db = await getDb();
  const tx = db.transaction(["banks", "bank_questions", "exams", "warnings", "meta"], "readwrite");
  await tx.objectStore("banks").delete(bankId);
  const qStore = tx.objectStore("bank_questions");
  for (const key of await qStore.index("by-bank").getAllKeys(bankId)) {
    await qStore.delete(key);
  }
  const eStore = tx.objectStore("exams");
  for (const key of await eStore.index("by-bank").getAllKeys(bankId)) {
    await eStore.delete(key);
  }
  const wStore = tx.objectStore("warnings");
  const allWarnings = await wStore.getAll();
  for (const w of allWarnings) {
    if (w.bank_id === bankId) await wStore.delete(w.id);
  }
  const mStore = tx.objectStore("meta");
  for (const name of ["lastImport", "duplicateDecisions", "mixConfig"] as BankMetaName[]) {
    await mStore.delete(metaKey(bankId, name));
  }
  await mStore.delete(`${bankId}/omrScans`);
  await mStore.delete(`${bankId}/omrRoster`);
  await mStore.delete(`${bankId}/omrExamId`);
  await tx.done;
}

export async function loadAllQuestions(bankId: string = DEFAULT_BANK_ID): Promise<BankQuestion[]> {
  const db = await getDb();
  return db.getAllFromIndex("bank_questions", "by-bank", bankId);
}

async function writeQuestions(questions: Question[], bankId: string, replace: boolean): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["banks", "bank_questions"], "readwrite");
  if (!(await tx.objectStore("banks").getKey(bankId))) throw new Error("Không tìm thấy kho câu hỏi.");
  const store = tx.objectStore("bank_questions");
  if (replace) {
    for (const key of await store.index("by-bank").getAllKeys(bankId)) {
      await store.delete(key);
    }
  }
  for (const q of questions) {
    await store.put({ ...q, bank_id: bankId });
  }
  await tx.done;
}

export async function replaceQuestions(questions: Question[], bankId: string = DEFAULT_BANK_ID): Promise<void> {
  await writeQuestions(questions, bankId, true);
}

export async function saveQuestions(questions: Question[], bankId: string = DEFAULT_BANK_ID): Promise<void> {
  await writeQuestions(questions, bankId, false);
}

export async function saveQuestion(question: Question, bankId: string = question.bank_id ?? DEFAULT_BANK_ID): Promise<void> {
  await writeQuestions([question], bankId, false);
}

export async function deleteQuestion(id: QuestionId, bankId: string = DEFAULT_BANK_ID): Promise<void> {
  const db = await getDb();
  await db.delete("bank_questions", [bankId, id]);
}

export async function loadWarnings(bankId: string = DEFAULT_BANK_ID): Promise<StoredWarning[]> {
  const db = await getDb();
  return (await db.getAll("warnings")).filter((w) => w.bank_id === bankId);
}

export async function replaceWarnings(
  warnings: ParseWarning[],
  fileName: string,
  bankId: string = DEFAULT_BANK_ID,
): Promise<StoredWarning[]> {
  const db = await getDb();
  const tx = db.transaction("warnings", "readwrite");
  for (const old of await tx.store.getAll()) {
    if (old.bank_id === bankId) await tx.store.delete(old.id);
  }
  const stored: StoredWarning[] = warnings.map((w, idx) => ({
    ...w,
    id: `${bankId}:${fileName}:${w.locator}:${w.code}:${idx}`,
    bank_id: bankId,
  }));
  for (const item of stored) {
    await tx.store.put(item);
  }
  await tx.done;
  return stored;
}

export async function loadAllMedia(): Promise<Record<string, Uint8Array>> {
  const db = await getDb();
  const tx = db.transaction("media", "readonly");
  const keys = await tx.store.getAllKeys();
  const values = await tx.store.getAll();
  await tx.done;
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const value = values[i];
    if (key !== undefined && value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function mediaNames(question: Question): string[] {
  return [...question.stem, ...question.options.flatMap((o) => o.content), ...(question.explanation ?? [])].flatMap(
    (block) => block.media ?? [],
  );
}

/** Images are shared by all banks: stores `media`, then drops only those no stored question uses. */
export async function replaceMedia(media: Record<string, Uint8Array>): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["media", "bank_questions", "questions"], "readwrite");
  const questions = [...(await tx.objectStore("bank_questions").getAll()), ...(await tx.objectStore("questions").getAll())];
  const used = new Set([...Object.keys(media), ...questions.flatMap(mediaNames)]);
  const store = tx.objectStore("media");
  for (const key of await store.getAllKeys()) {
    if (!used.has(key)) await store.delete(key);
  }
  for (const [key, bytes] of Object.entries(media)) {
    await store.put(bytes, key);
  }
  await tx.done;
}

export async function mergeMedia(media: Record<string, Uint8Array>): Promise<void> {
  const entries = Object.entries(media);
  if (entries.length === 0) return;
  const db = await getDb();
  const tx = db.transaction("media", "readwrite");
  for (const [key, bytes] of entries) {
    await tx.store.put(bytes, key);
  }
  await tx.done;
}

async function saveMeta(bankId: string, name: BankMetaName, value: unknown): Promise<void> {
  const db = await getDb();
  await db.put("meta", { key: metaKey(bankId, name), value });
}

async function loadMeta<T>(bankId: string, name: BankMetaName): Promise<T | undefined> {
  const db = await getDb();
  return (await db.get("meta", metaKey(bankId, name)))?.value as T | undefined;
}

export async function saveDuplicateDecisions(
  decisions: DuplicateDecisionsMap,
  bankId: string = DEFAULT_BANK_ID,
): Promise<void> {
  await saveMeta(bankId, "duplicateDecisions", decisions);
}

export async function loadDuplicateDecisions(bankId: string = DEFAULT_BANK_ID): Promise<DuplicateDecisionsMap> {
  return (await loadMeta<DuplicateDecisionsMap>(bankId, "duplicateDecisions")) ?? {};
}

export async function saveLastImportMeta(meta: LastImportMeta, bankId: string = DEFAULT_BANK_ID): Promise<void> {
  await saveMeta(bankId, "lastImport", meta);
}

export async function loadLastImportMeta(bankId: string = DEFAULT_BANK_ID): Promise<LastImportMeta | null> {
  return (await loadMeta<LastImportMeta>(bankId, "lastImport")) ?? null;
}

export async function saveMixConfig(config: MixConfig, bankId: string = DEFAULT_BANK_ID): Promise<void> {
  await saveMeta(bankId, "mixConfig", config);
}

export async function loadMixConfig(bankId: string = DEFAULT_BANK_ID): Promise<MixConfig | null> {
  return (await loadMeta<MixConfig>(bankId, "mixConfig")) ?? null;
}

/** Lượt ghi của một thẻ đang giữ bản dữ liệu lớp có từ trước lần xóa gần nhất. */
export class OmrClassDataClearedError extends Error {
  constructor(readonly clearEpoch: number) {
    super("Dữ liệu lớp đã được xóa sau khi thẻ này đọc dữ liệu.");
    this.name = "OmrClassDataClearedError";
  }
}

function toClearEpoch(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export async function loadOmrClearEpoch(): Promise<number> {
  const db = await getDb();
  return toClearEpoch((await db.get("meta", OMR_CLEAR_EPOCH_KEY))?.value);
}

/** `expectedClearEpoch` phải đọc TRƯỚC dữ liệu đang giữ; nếu kho đã bị xóa từ đó thì không ghi gì. */
export async function saveOmrScans(
  scans: unknown[],
  bankId: string = DEFAULT_BANK_ID,
  expectedClearEpoch?: number,
): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction(["banks", "meta"], "readwrite");
  if (expectedClearEpoch !== undefined) {
    const current = toClearEpoch((await tx.objectStore("meta").get(OMR_CLEAR_EPOCH_KEY))?.value);
    if (current !== expectedClearEpoch) {
      await tx.done;
      throw new OmrClassDataClearedError(current);
    }
  }
  if (!(await tx.objectStore("banks").getKey(bankId))) {
    await tx.done;
    return false;
  }
  await tx.objectStore("meta").put({ key: `${bankId}/omrScans`, value: scans });
  await tx.done;
  return true;
}

export async function loadOmrScans<T>(bankId: string = DEFAULT_BANK_ID): Promise<T[]> {
  const db = await getDb();
  const value = (await db.get("meta", `${bankId}/omrScans`))?.value;
  return Array.isArray(value) ? (value as T[]) : [];
}

export async function saveOmrRoster(
  rosterText: string,
  bankId: string = DEFAULT_BANK_ID,
  expectedClearEpoch?: number,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("meta", "readwrite");
  if (expectedClearEpoch !== undefined) {
    const current = toClearEpoch((await tx.store.get(OMR_CLEAR_EPOCH_KEY))?.value);
    if (current !== expectedClearEpoch) {
      await tx.done;
      throw new OmrClassDataClearedError(current);
    }
  }
  await tx.store.put({ key: `${bankId}/omrRoster`, value: rosterText });
  await tx.done;
}

export async function countAllOmrClassData(): Promise<{ scanCount: number; rosterBankCount: number }> {
  const db = await getDb();
  const entries = await db.getAll("meta");
  let scanCount = 0;
  let rosterBankCount = 0;
  for (const entry of entries) {
    if (entry.key.endsWith("/omrScans") && Array.isArray(entry.value)) {
      scanCount += entry.value.length;
    } else if (entry.key.endsWith("/omrRoster") && typeof entry.value === "string" && entry.value.trim().length > 0) {
      rosterBankCount += 1;
    }
  }
  return { scanCount, rosterBankCount };
}

/** Xóa toàn bộ ảnh phiếu (omrScans), danh sách lớp (omrRoster) và khóa phiên cũ ở mọi kho; đánh dấu mọi phiên trong sổ cần đóng và tăng epoch trong cùng một giao dịch. */
export async function clearAllOmrClassData(nowMs: number = Date.now()): Promise<ScanSessionLedgerEntry[]> {
  const db = await getDb();
  const tx = db.transaction("meta", "readwrite");
  try {
    const store = tx.store;
    const entries = await store.getAll();
    const pendingById = new Map<string, ScanSessionLedgerEntry>();
    const deleteKeys: string[] = [];
    let currentEpoch = 0;

    for (const raw of entries) {
      const keyStr = String(raw.key);
      if (keyStr.endsWith("/omrScans") || keyStr.endsWith("/omrRoster")) {
        deleteKeys.push(keyStr);
        continue;
      }
      if (keyStr === OMR_CLEAR_EPOCH_KEY) {
        currentEpoch = typeof raw.value === "number" && Number.isFinite(raw.value) ? raw.value : 0;
        continue;
      }
      if (keyStr === ACTIVE_PHONE_SCAN_KEY) {
        deleteKeys.push(keyStr);
        const legacy = parseLegacyActiveSessionForLedger(raw.value, nowMs);
        if (legacy && !pendingById.has(legacy.sessionId)) {
          pendingById.set(legacy.sessionId, { ...legacy, closeRequested: true });
        }
        continue;
      }
      if (keyStr.startsWith(SCAN_SESSION_LEDGER_PREFIX)) {
        const parsed = parseLedgerEntry(raw.value);
        if (!parsed || !isLedgerEntryFresh(parsed, nowMs)) {
          deleteKeys.push(keyStr);
          continue;
        }
        pendingById.set(parsed.sessionId, { ...parsed, closeRequested: true });
      }
    }

    for (const key of deleteKeys) {
      await store.delete(key);
    }

    const pending = Array.from(pendingById.values());
    for (const entry of pending) {
      await store.put({ key: ledgerKey(entry.sessionId), value: entry });
    }
    await store.put({ key: OMR_CLEAR_EPOCH_KEY, value: currentEpoch + 1 });

    await tx.done;
    return pending;
  } catch (err) {
    try {
      tx.abort();
    } catch {
      // Ignore if transaction already finished or aborted.
    }
    tx.done.catch(() => {
      // Avoid unhandled AbortError when an aborted transaction rejects both the request and tx.done.
    });
    throw err;
  }
}

export const ACTIVE_PHONE_SCAN_KEY = "__omrActiveScanSession__";
export const SCAN_SESSION_LEDGER_PREFIX = "__omrScanSession__/";
export const OMR_CLEAR_EPOCH_KEY = "__omrClearEpoch__";
export const SCAN_SESSION_LEDGER_TTL_MS = 25 * 60 * 60 * 1000;

export interface ScanSessionLedgerEntry {
  sessionId: string;
  relayBase: string;
  teacherToken: string;
  endsAt?: string;
  createdAt: string;
  closeRequested: boolean;
}

function ledgerKey(sessionId: string): string {
  return `${SCAN_SESSION_LEDGER_PREFIX}${sessionId}`;
}

function isLedgerEntryFresh(entry: ScanSessionLedgerEntry, nowMs: number = Date.now()): boolean {
  const createdMs = Date.parse(entry.createdAt);
  if (!Number.isFinite(createdMs)) return true;
  return nowMs - createdMs < SCAN_SESSION_LEDGER_TTL_MS;
}

function parseLedgerEntry(value: unknown): ScanSessionLedgerEntry | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<ScanSessionLedgerEntry>;
  if (
    typeof v.sessionId !== "string" ||
    v.sessionId.length === 0 ||
    typeof v.relayBase !== "string" ||
    v.relayBase.length === 0 ||
    typeof v.teacherToken !== "string" ||
    v.teacherToken.length === 0 ||
    typeof v.createdAt !== "string"
  ) {
    return null;
  }
  return {
    sessionId: v.sessionId,
    relayBase: v.relayBase,
    teacherToken: v.teacherToken,
    ...(typeof v.endsAt === "string" && v.endsAt.length > 0 ? { endsAt: v.endsAt } : {}),
    createdAt: v.createdAt,
    closeRequested: Boolean(v.closeRequested),
  };
}

function parseLegacyActiveSessionForLedger(
  value: unknown,
  nowMs: number = Date.now(),
): ScanSessionLedgerEntry | null {
  if (!value || typeof value !== "object") return null;
  const s = value as Partial<StoredPhoneScanSession>;
  if (
    typeof s.sessionId !== "string" ||
    s.sessionId.length === 0 ||
    typeof s.teacherToken !== "string" ||
    s.teacherToken.length === 0 ||
    typeof s.relayBase !== "string" ||
    s.relayBase.length === 0
  ) {
    return null;
  }
  return {
    sessionId: s.sessionId,
    relayBase: s.relayBase,
    teacherToken: s.teacherToken,
    ...(typeof s.expiresAt === "string" && s.expiresAt.length > 0 ? { endsAt: s.expiresAt } : {}),
    createdAt: new Date(nowMs).toISOString(),
    closeRequested: false,
  };
}

export async function readOmrClearEpoch(): Promise<number> {
  const db = await getDb();
  const value = (await db.get("meta", OMR_CLEAR_EPOCH_KEY))?.value;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Nhận khóa kiểu cũ vào sổ khi mở ứng dụng và dọn dòng sổ cũ hơn 25 giờ. */
export async function migrateLegacyActiveScanSession(nowMs: number = Date.now()): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("meta", "readwrite");
  const store = tx.store;
  const entries = await store.getAll();
  const existingLedgerIds = new Set<string>();
  let legacyValue: unknown = null;

  for (const raw of entries) {
    const keyStr = String(raw.key);
    if (keyStr === ACTIVE_PHONE_SCAN_KEY) {
      legacyValue = raw.value;
      continue;
    }
    if (keyStr.startsWith(SCAN_SESSION_LEDGER_PREFIX)) {
      const parsed = parseLedgerEntry(raw.value);
      if (!parsed || !isLedgerEntryFresh(parsed, nowMs)) {
        await store.delete(keyStr);
      } else {
        existingLedgerIds.add(parsed.sessionId);
      }
    }
  }

  if (legacyValue) {
    const legacy = parseLegacyActiveSessionForLedger(legacyValue, nowMs);
    if (legacy && !existingLedgerIds.has(legacy.sessionId)) {
      await store.put({ key: ledgerKey(legacy.sessionId), value: legacy });
    }
  }
  await tx.done;
}

/** Ghi sổ phiên mới tạo và so epoch trong cùng giao dịch. Nếu epoch đã đổi hoặc forceCloseRequested thì đánh dấu cần đóng và không lưu khóa cũ. */
export async function recordCreatedScanSession(params: {
  ledgerEntry: Omit<ScanSessionLedgerEntry, "closeRequested">;
  activeSession: StoredPhoneScanSession | null;
  expectedClearEpoch: number;
  forceCloseRequested?: boolean;
}): Promise<{ closeRequested: boolean; entry: ScanSessionLedgerEntry }> {
  const db = await getDb();
  const tx = db.transaction("meta", "readwrite");
  const store = tx.store;
  const rawEpoch = (await store.get(OMR_CLEAR_EPOCH_KEY))?.value;
  const currentEpoch = typeof rawEpoch === "number" && Number.isFinite(rawEpoch) ? rawEpoch : 0;
  const closeRequested = Boolean(params.forceCloseRequested) || currentEpoch !== params.expectedClearEpoch;
  const entry: ScanSessionLedgerEntry = {
    ...params.ledgerEntry,
    closeRequested,
  };
  await store.put({ key: ledgerKey(entry.sessionId), value: entry });
  if (!closeRequested && params.activeSession) {
    await store.put({ key: ACTIVE_PHONE_SCAN_KEY, value: params.activeSession });
  }
  await tx.done;
  return { closeRequested, entry };
}

export async function loadPendingScanSessionCloses(nowMs: number = Date.now()): Promise<ScanSessionLedgerEntry[]> {
  const db = await getDb();
  const tx = db.transaction("meta", "readwrite");
  const store = tx.store;
  const entries = await store.getAll();
  const pending: ScanSessionLedgerEntry[] = [];
  for (const raw of entries) {
    const keyStr = String(raw.key);
    if (!keyStr.startsWith(SCAN_SESSION_LEDGER_PREFIX)) continue;
    const parsed = parseLedgerEntry(raw.value);
    if (!parsed || !isLedgerEntryFresh(parsed, nowMs)) {
      await store.delete(keyStr);
      continue;
    }
    if (parsed.closeRequested) {
      pending.push(parsed);
    }
  }
  await tx.done;
  return pending;
}

export async function removeScanSessionFromLedger(
  sessionId: string,
  clearActiveIfMatches = false,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("meta", "readwrite");
  const store = tx.store;
  await store.delete(ledgerKey(sessionId));
  if (clearActiveIfMatches) {
    const active = (await store.get(ACTIVE_PHONE_SCAN_KEY))?.value as Partial<StoredPhoneScanSession> | undefined;
    if (active?.sessionId === sessionId) {
      await store.delete(ACTIVE_PHONE_SCAN_KEY);
    }
  }
  await tx.done;
}

export interface StoredPhoneScanSession {
  sessionId: string;
  teacherToken: string;
  keyString: string;
  relayBase: string;
  joinLink: string;
  expiresAt: string;
  status: "open" | "closed";
  bankId: string;
  cursor: string;
  receivedCount: number;
  rejectedCount: number;
}

export async function isScanSessionCloseRequested(sessionId: string): Promise<boolean> {
  const db = await getDb();
  const ledger = parseLedgerEntry((await db.get("meta", ledgerKey(sessionId)))?.value);
  return !ledger || ledger.closeRequested;
}

export async function saveActivePhoneScanSession(session: StoredPhoneScanSession): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction("meta", "readwrite");
  const ledger = parseLedgerEntry((await tx.store.get(ledgerKey(session.sessionId)))?.value);
  // Không ghi lại khóa phiên nếu phiên đã bị xóa hoặc đánh dấu cần đóng ở tab khác.
  if (!ledger || ledger.closeRequested) {
    await tx.done;
    return false;
  }
  await tx.store.put({ key: ACTIVE_PHONE_SCAN_KEY, value: session });
  await tx.done;
  return true;
}

export async function loadActivePhoneScanSession(): Promise<StoredPhoneScanSession | null> {
  const db = await getDb();
  const value = (await db.get("meta", ACTIVE_PHONE_SCAN_KEY))?.value;
  if (!value || typeof value !== "object") return null;
  const s = value as Partial<StoredPhoneScanSession>;
  if (
    typeof s.sessionId !== "string" ||
    typeof s.teacherToken !== "string" ||
    typeof s.keyString !== "string" ||
    typeof s.relayBase !== "string" ||
    typeof s.joinLink !== "string" ||
    typeof s.bankId !== "string"
  ) {
    return null;
  }
  if (typeof s.expiresAt === "string" && s.expiresAt.length > 0) {
    const expMs = Date.parse(s.expiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      await db.delete("meta", ACTIVE_PHONE_SCAN_KEY);
      return null;
    }
  }
  return {
    sessionId: s.sessionId,
    teacherToken: s.teacherToken,
    keyString: s.keyString,
    relayBase: s.relayBase,
    joinLink: s.joinLink,
    expiresAt: typeof s.expiresAt === "string" ? s.expiresAt : "",
    status: s.status === "closed" ? "closed" : "open",
    bankId: s.bankId,
    cursor: typeof s.cursor === "string" ? s.cursor : "",
    receivedCount: typeof s.receivedCount === "number" ? s.receivedCount : 0,
    rejectedCount: typeof s.rejectedCount === "number" ? s.rejectedCount : 0,
  };
}

export async function clearActivePhoneScanSession(): Promise<void> {
  const db = await getDb();
  await db.delete("meta", ACTIVE_PHONE_SCAN_KEY);
}

export async function loadOmrRoster(bankId: string = DEFAULT_BANK_ID): Promise<string> {
  const db = await getDb();
  const value = (await db.get("meta", `${bankId}/omrRoster`))?.value;
  return typeof value === "string" ? value : "";
}

export async function saveOmrExamId(examId: string, bankId: string = DEFAULT_BANK_ID): Promise<void> {
  const db = await getDb();
  await db.put("meta", { key: `${bankId}/omrExamId`, value: examId });
}

export async function loadOmrExamId(bankId: string = DEFAULT_BANK_ID): Promise<string> {
  const db = await getDb();
  const value = (await db.get("meta", `${bankId}/omrExamId`))?.value;
  return typeof value === "string" ? value : "";
}

export async function saveExam(exam: StoredExam): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["banks", "exams"], "readwrite");
  try {
    if (!(await tx.objectStore("banks").getKey(exam.bank_id))) {
      throw new Error("Không tìm thấy kho câu hỏi.");
    }
    await tx.objectStore("exams").put(exam);
    await tx.done;
  } catch (err) {
    tx.done.catch(() => {
      // Avoid unhandled AbortError when an aborted transaction rejects both the request and tx.done.
    });
    throw err;
  }
}

/** Newest first. */
export async function loadExams(bankId: string = DEFAULT_BANK_ID): Promise<StoredExam[]> {
  const db = await getDb();
  const exams = await db.getAllFromIndex("exams", "by-bank", bankId);
  return exams.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function deleteExam(examId: string): Promise<void> {
  const db = await getDb();
  await db.delete("exams", examId);
}

export async function saveLiveSession(session: StoredLiveSession): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("sessions", "readwrite");
  // Callers rebuild the record from screen state; keep the fields they do not know, such as exam_id.
  await tx.store.put({ ...(await tx.store.get(session.session_id)), ...session });
  await tx.done;
}

export async function loadLiveSessions(): Promise<StoredLiveSession[]> {
  const db = await getDb();
  return db.getAll("sessions");
}

export async function loadAttemptsForSession(sessionId: string): Promise<StoredLiveAttempt[]> {
  const db = await getDb();
  return db.getAllFromIndex("attempts", "by-session", sessionId);
}

export async function loadAllAttempts(): Promise<StoredLiveAttempt[]> {
  const db = await getDb();
  return db.getAll("attempts");
}

export async function clearAllAttempts(): Promise<void> {
  const db = await getDb();
  await db.clear("attempts");
}

/** Ghi bài đã giải mã + cursor vào IndexedDB trong 1 transaction — chỉ được ack SAU KHI hàm này resolve. */
export async function savePulledAttemptsAndCursor(
  sessionId: string,
  attempts: StoredLiveAttempt[],
  cursor: string,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["attempts", "sessions"], "readwrite");
  const attemptsStore = tx.objectStore("attempts");
  for (const item of attempts) {
    await attemptsStore.put(item);
  }
  const sessionsStore = tx.objectStore("sessions");
  const existingSession = await sessionsStore.get(sessionId);
  if (existingSession) {
    await sessionsStore.put({ ...existingSession, cursor });
  }
  await tx.done;
}

export async function deleteAttemptsForSession(sessionId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("attempts", "readwrite");
  const index = tx.store.index("by-session");
  const keys = await index.getAllKeys(sessionId);
  for (const key of keys) {
    await tx.store.delete(key);
  }
  await tx.done;
}

export async function deleteLiveSessionRecord(sessionId: string): Promise<void> {
  const db = await getDb();
  await db.delete("sessions", sessionId);
}

/** Empties one bank: its questions, warnings and import state. The bank, its exams and the shared media stay. */
export async function clearBank(bankId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["bank_questions", "warnings", "meta"], "readwrite");
  const qStore = tx.objectStore("bank_questions");
  for (const key of await qStore.index("by-bank").getAllKeys(bankId)) {
    await qStore.delete(key);
  }
  const wStore = tx.objectStore("warnings");
  for (const w of await wStore.getAll()) {
    if (w.bank_id === bankId) await wStore.delete(w.id);
  }
  for (const name of ["lastImport", "duplicateDecisions", "mixConfig"] as BankMetaName[]) {
    await tx.objectStore("meta").delete(metaKey(bankId, name));
  }
  await tx.done;
}

/** Removes every bank, its questions and exams; live sessions and their results are cleared separately. */
export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const stores = ["banks", "bank_questions", "exams", "questions", "warnings", "meta", "media"] as const;
  const tx = db.transaction(stores, "readwrite");
  for (const name of stores) {
    await tx.objectStore(name).clear();
  }
  await tx.objectStore("banks").put(defaultBank());
  await tx.done;
}
