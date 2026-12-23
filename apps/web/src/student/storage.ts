import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { planExpiredStudentCleanup, shouldPreserveOtherSession } from "./retention";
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

export async function saveCachedExam(sessionId: string, exam: StudentExamPayload): Promise<void> {
  const db = await getDb();
  await db.put("exams", { ...exam, session_id: sessionId });
}

export async function loadCachedReveal(sessionId: string): Promise<StudentRevealPayload | null> {
  const db = await getDb();
  return (await db.get("reveals", sessionId)) ?? null;
}

export async function saveCachedReveal(sessionId: string, reveal: StudentRevealPayload): Promise<void> {
  const db = await getDb();
  await db.put("reveals", { ...reveal, session_id: sessionId });
}

export async function clearSessionData(sessionId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["attempts", "exams", "reveals"], "readwrite");
  await tx.objectStore("attempts").delete(sessionId);
  await tx.objectStore("exams").delete(sessionId);
  await tx.objectStore("reveals").delete(sessionId);
  await tx.done;
}

export async function clearExpiredStudentSessions(
  nowMs = Date.now(),
  keepSessionId?: string,
): Promise<string[]> {
  const db = await getDb();
  const tx = db.transaction(["attempts", "exams", "reveals"], "readwrite");
  const attemptsStore = tx.objectStore("attempts");
  const examsStore = tx.objectStore("exams");
  const revealsStore = tx.objectStore("reveals");
  const [allAttempts, examKeys, revealKeys] = await Promise.all([
    attemptsStore.getAll(),
    examsStore.getAllKeys(),
    revealsStore.getAllKeys(),
  ]);

  const plan = planExpiredStudentCleanup({
    attempts: allAttempts,
    examKeys,
    revealKeys,
    nowMs,
    keepSessionId,
  });

  for (const id of plan.deleteAttemptIds) {
    await attemptsStore.delete(id);
  }
  for (const key of plan.deleteExamKeys) {
    await examsStore.delete(key);
  }
  for (const key of plan.deleteRevealKeys) {
    await revealsStore.delete(key);
  }
  await tx.done;
  return plan.deletedIds;
}

export async function clearOtherSessions(keepSessionId: string, nowMs = Date.now()): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["attempts", "exams", "reveals"], "readwrite");
  const attemptsStore = tx.objectStore("attempts");
  const allAttempts = await attemptsStore.getAll();
  const preservedIds = new Set<string>([keepSessionId]);

  for (const record of allAttempts) {
    if (shouldPreserveOtherSession(record, nowMs)) {
      preservedIds.add(record.session_id);
    }
  }

  for (const name of ["attempts", "exams", "reveals"] as const) {
    const store = tx.objectStore(name);
    const keys = await store.getAllKeys();
    for (const key of keys) {
      if (!preservedIds.has(key)) {
        await store.delete(key);
      }
    }
  }
  await tx.done;
}

export async function clearAllStudentData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["attempts", "exams", "reveals"], "readwrite");
  await tx.objectStore("attempts").clear();
  await tx.objectStore("exams").clear();
  await tx.objectStore("reveals").clear();
  await tx.done;
}
