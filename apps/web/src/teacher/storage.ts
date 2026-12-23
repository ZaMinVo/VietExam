import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AttemptEvent, DuplicatePair, MixConfig, OptionId, ParseWarning, Question, QuestionId, RichBlock } from "@vietexam/core/schema";

const DB_NAME = "vietexam-teacher-db";
const DB_VERSION = 3;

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
  reveal_payload: {
    answers: Record<QuestionId, { correct: OptionId[]; explanation?: RichBlock[] }>;
  };
  cursor: string;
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

interface TeacherDbSchema extends DBSchema {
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

function getDb(): Promise<IDBPDatabase<TeacherDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<TeacherDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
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
      },
    });
  }
  return dbPromise;
}

export async function loadAllQuestions(): Promise<Question[]> {
  const db = await getDb();
  return db.getAll("questions");
}

export async function replaceQuestions(questions: Question[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("questions", "readwrite");
  await tx.store.clear();
  for (const q of questions) {
    await tx.store.put(q);
  }
  await tx.done;
}

export async function saveQuestions(questions: Question[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("questions", "readwrite");
  for (const q of questions) {
    await tx.store.put(q);
  }
  await tx.done;
}

export async function saveQuestion(question: Question): Promise<void> {
  const db = await getDb();
  await db.put("questions", question);
}

export async function deleteQuestion(id: QuestionId): Promise<void> {
  const db = await getDb();
  await db.delete("questions", id);
}

export async function loadWarnings(): Promise<StoredWarning[]> {
  const db = await getDb();
  return db.getAll("warnings");
}

export async function replaceWarnings(warnings: ParseWarning[], fileName: string): Promise<StoredWarning[]> {
  const db = await getDb();
  const tx = db.transaction("warnings", "readwrite");
  await tx.store.clear();
  const stored: StoredWarning[] = warnings.map((w, idx) => ({
    ...w,
    id: `${fileName}:${w.locator}:${w.code}:${idx}`,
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

export async function replaceMedia(media: Record<string, Uint8Array>): Promise<void> {
  const db = await getDb();
  const tx = db.transaction("media", "readwrite");
  await tx.store.clear();
  for (const [key, bytes] of Object.entries(media)) {
    await tx.store.put(bytes, key);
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

export async function saveDuplicateDecisions(decisions: DuplicateDecisionsMap): Promise<void> {
  const db = await getDb();
  await db.put("meta", { key: "duplicateDecisions", value: decisions });
}

export async function loadDuplicateDecisions(): Promise<DuplicateDecisionsMap> {
  const db = await getDb();
  const row = await db.get("meta", "duplicateDecisions");
  return (row?.value as DuplicateDecisionsMap | undefined) ?? {};
}

export async function saveLastImportMeta(meta: LastImportMeta): Promise<void> {
  const db = await getDb();
  await db.put("meta", { key: "lastImport", value: meta });
}

export async function loadLastImportMeta(): Promise<LastImportMeta | null> {
  const db = await getDb();
  const row = await db.get("meta", "lastImport");
  return (row?.value as LastImportMeta | undefined) ?? null;
}

export async function saveMixConfig(config: MixConfig): Promise<void> {
  const db = await getDb();
  await db.put("meta", { key: "mixConfig", value: config });
}

export async function loadMixConfig(): Promise<MixConfig | null> {
  const db = await getDb();
  const row = await db.get("meta", "mixConfig");
  return (row?.value as MixConfig | undefined) ?? null;
}

export async function saveLiveSession(session: StoredLiveSession): Promise<void> {
  const db = await getDb();
  await db.put("sessions", session);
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

export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["questions", "warnings", "meta", "media"], "readwrite");
  await tx.objectStore("questions").clear();
  await tx.objectStore("warnings").clear();
  await tx.objectStore("meta").clear();
  await tx.objectStore("media").clear();
  await tx.done;
}
