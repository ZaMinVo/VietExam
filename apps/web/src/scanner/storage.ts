import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { ScanQueueItem } from "./types";

const DB_NAME = "vietexam-scanner-db";
const DB_VERSION = 1;

interface ScannerDbSchema extends DBSchema {
  queue: {
    key: string;
    value: ScanQueueItem;
    indexes: {
      "by-session": string;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<ScannerDbSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<ScannerDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<ScannerDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("queue")) {
          const store = db.createObjectStore("queue", { keyPath: "attempt_id" });
          store.createIndex("by-session", "session_id");
        }
      },
    });
  }
  return dbPromise;
}

export async function loadQueueForSession(sessionId: string): Promise<ScanQueueItem[]> {
  const db = await getDb();
  const items = await db.getAllFromIndex("queue", "by-session", sessionId);
  return items.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}

export async function saveQueueItem(item: ScanQueueItem): Promise<void> {
  const db = await getDb();
  await db.put("queue", item);
}

export async function deleteQueueItem(attemptId: string): Promise<void> {
  const db = await getDb();
  await db.delete("queue", attemptId);
}
