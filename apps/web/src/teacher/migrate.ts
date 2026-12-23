// DB v3 → v4: everything moves into the default bank. The v3 `questions` store and meta keys are kept
// untouched as the way back.
import type { IDBPTransaction, StoreNames } from "idb";
import type { MixConfig } from "@vietexam/core/schema";
import type { Bank, TeacherDbSchema } from "./storage";

export const DEFAULT_BANK_ID = "default";
export const BANK_META = ["duplicateDecisions", "lastImport", "mixConfig"] as const;
export type BankMetaName = (typeof BANK_META)[number];
export const metaKey = (bankId: string, name: BankMetaName) => `${bankId}/${name}`;

export function defaultBank(): Bank {
  return {
    id: DEFAULT_BANK_ID,
    subject: "",
    grade: "",
    school_year: "",
    name: "Kho chung",
    created_at: new Date().toISOString(),
    archived: false,
  };
}

type UpgradeTransaction = IDBPTransaction<TeacherDbSchema, StoreNames<TeacherDbSchema>[], "versionchange">;

/** Safe to run again: once the default bank exists, nothing is written. */
export async function migrateToBanks(tx: UpgradeTransaction): Promise<void> {
  const banks = tx.objectStore("banks");
  if (await banks.get(DEFAULT_BANK_ID)) return;
  await banks.put(defaultBank());

  const questions = await tx.objectStore("questions").getAll();
  for (const question of questions) {
    await tx.objectStore("bank_questions").put({ ...question, bank_id: DEFAULT_BANK_ID });
  }
  const warnings = tx.objectStore("warnings");
  for (const warning of await warnings.getAll()) {
    await warnings.put({ ...warning, bank_id: DEFAULT_BANK_ID });
  }
  const meta = tx.objectStore("meta");
  for (const name of BANK_META) {
    const row = await meta.get(name);
    if (row) await meta.put({ key: metaKey(DEFAULT_BANK_ID, name), value: row.value });
  }

  const sessions = await tx.objectStore("sessions").getAll();
  if (sessions.length === 0) return;
  const config = (await meta.get("mixConfig"))?.value as MixConfig | undefined;
  const examId = crypto.randomUUID();
  await tx.objectStore("exams").put({
    id: examId,
    bank_id: DEFAULT_BANK_ID,
    title: "Đề cũ",
    mix_config: config ?? {
      variant_count: 1,
      seed: "",
      question_ids: questions.map((q) => q.id),
      locked_tail: [],
      shuffle_options: true,
      balance_topics: false,
    },
    // The variants handed out before v4 were never stored.
    variants: [],
    created_at: new Date().toISOString(),
  });
  for (const session of sessions) {
    await tx.objectStore("sessions").put({ ...session, bank_id: DEFAULT_BANK_ID, exam_id: examId });
  }
}
