import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { MixConfig, ParseWarning, Question, QuestionId } from "@vietexam/core/schema";

const DB_NAME = "vietexam-teacher-db";
const DB_VERSION = 1;

export interface StoredWarning extends ParseWarning {
  id: string;
}

export interface LastImportMeta {
  fileName: string;
  importedAt: string;
  questionCount: number;
  warningCount: number;
  rejected: boolean;
}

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

export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["questions", "warnings", "meta"], "readwrite");
  await tx.objectStore("questions").clear();
  await tx.objectStore("warnings").clear();
  await tx.objectStore("meta").clear();
  await tx.done;
}
