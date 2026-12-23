import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { StudentAttemptRecord, StudentExamPayload, StudentRevealPayload } from "./types";

const DB_NAME = "vietexam-student-db";
const DB_VERSION = 1;

interface StudentDbSchema extends DBSchema {
  attempts: {
    key: string;
    value: StudentAttemptRecord;
  };
  exams: {
    key: string;
    value: StudentExamPayload;
  };
  reveals: {
    key: string;
    value: StudentRevealPayload;
  };
}

let dbPromise: Promise<IDBPDatabase<StudentDbSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<StudentDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<StudentDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("attempts")) {
          db.createObjectStore("attempts", { keyPath: "session_id" });
        }
        if (!db.objectStoreNames.contains("exams")) {
          db.createObjectStore("exams", { keyPath: "session_id" });
        }
        if (!db.objectStoreNames.contains("reveals")) {
          db.createObjectStore("reveals", { keyPath: "session_id" });
        }
      },
    });
  }
  return dbPromise;
}

export async function loadAttempt(sessionId: string): Promise<StudentAttemptRecord | null> {
  const db = await getDb();
  return (await db.get("attempts", sessionId)) ?? null;
}

export async function saveAttempt(record: StudentAttemptRecord): Promise<void> {
  const db = await getDb();
  await db.put("attempts", record);
}

export async function loadCachedExam(sessionId: string): Promise<StudentExamPayload | null> {
  const db = await getDb();
  return (await db.get("exams", sessionId)) ?? null;
}

export async function saveCachedExam(exam: StudentExamPayload): Promise<void> {
  const db = await getDb();
  await db.put("exams", exam);
}

export async function loadCachedReveal(sessionId: string): Promise<StudentRevealPayload | null> {
  const db = await getDb();
  return (await db.get("reveals", sessionId)) ?? null;
}

export async function saveCachedReveal(reveal: StudentRevealPayload): Promise<void> {
  const db = await getDb();
  await db.put("reveals", reveal);
}

export async function clearSessionData(sessionId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["attempts", "exams", "reveals"], "readwrite");
  await tx.objectStore("attempts").delete(sessionId);
  await tx.objectStore("exams").delete(sessionId);
  await tx.objectStore("reveals").delete(sessionId);
  await tx.done;
}
