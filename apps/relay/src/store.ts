// Temporary storage for the blind relay (ADR 0002 §3). Every body is ciphertext; nothing here reads it.
// `attempts` holds answers until the teacher acks them. `seen` keeps only metadata, so that a late resend
// does not bring an acked answer back and the live counts stay right.
import { DatabaseSync } from "node:sqlite";

export interface Session {
  id: string;
  teacher_hash: string;
  exam: string;
  reveal: string | null;
  ends_at: number;
  expires_at: number;
  closed: number;
}
export interface Attempt {
  attempt_id: string;
  seq: number;
  submitted: boolean;
  ciphertext: string;
}

const SCHEMA = `
  PRAGMA foreign_keys = ON;
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, teacher_hash TEXT NOT NULL, exam TEXT NOT NULL, reveal TEXT,
    ends_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS attempts (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    attempt_id TEXT NOT NULL, seq INTEGER NOT NULL, submitted INTEGER NOT NULL, ciphertext TEXT NOT NULL,
    rev INTEGER NOT NULL, PRIMARY KEY (session_id, attempt_id)
  );
  CREATE TABLE IF NOT EXISTS seen (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    attempt_id TEXT NOT NULL, seq INTEGER NOT NULL, submitted INTEGER NOT NULL,
    PRIMARY KEY (session_id, attempt_id)
  );
`;

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  const one = <T>(sql: string, ...values: (string | number)[]) => db.prepare(sql).get(...values) as T | undefined;
  const run = (sql: string, ...values: (string | number | null)[]) => Number(db.prepare(sql).run(...values).changes);
  const transaction = <T>(work: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  return {
    create(s: Pick<Session, "id" | "teacher_hash" | "exam" | "ends_at" | "expires_at">) {
      run(
        "INSERT INTO sessions (id, teacher_hash, exam, ends_at, expires_at) VALUES (?, ?, ?, ?, ?)",
        s.id, s.teacher_hash, s.exam, s.ends_at, s.expires_at,
      );
    },
    session: (id: string) => one<Session>("SELECT * FROM sessions WHERE id = ?", id),
    sessionCount: () => one<{ n: number }>("SELECT count(*) AS n FROM sessions")!.n,
    seen: (session: string, attempt: string) =>
      one<{ seq: number }>("SELECT seq FROM seen WHERE session_id = ? AND attempt_id = ?", session, attempt),
    counts: (session: string) =>
      one<{ joined: number; submitted: number }>(
        "SELECT count(*) AS joined, coalesce(sum(submitted), 0) AS submitted FROM seen WHERE session_id = ?",
        session,
      )!,
    /** The caller has checked that `seq` is newer than the stored one. */
    put(session: string, a: Attempt) {
      transaction(() => {
        run("UPDATE sessions SET rev = rev + 1 WHERE id = ?", session);
        const { rev } = one<{ rev: number }>("SELECT rev FROM sessions WHERE id = ?", session)!;
        run(
          "INSERT OR REPLACE INTO attempts VALUES (?, ?, ?, ?, ?, ?)",
          session, a.attempt_id, a.seq, Number(a.submitted), a.ciphertext, rev,
        );
        run("INSERT OR REPLACE INTO seen VALUES (?, ?, ?, ?)", session, a.attempt_id, a.seq, Number(a.submitted));
      });
    },
    list(session: string, after: number): { items: Attempt[]; cursor: number } {
      const rows = db
        .prepare("SELECT attempt_id, seq, submitted, ciphertext, rev FROM attempts WHERE session_id = ? AND rev > ? ORDER BY rev")
        .all(session, after) as (Omit<Attempt, "submitted"> & { submitted: number; rev: number })[];
      return {
        items: rows.map(({ attempt_id, seq, submitted, ciphertext }) => ({ attempt_id, seq, submitted: !!submitted, ciphertext })),
        cursor: rows.at(-1)?.rev ?? after,
      };
    },
    ack: (session: string, acked: readonly { attempt_id: string; seq: number }[]) =>
      transaction(() =>
        acked.reduce(
          (deleted, a) =>
            deleted +
            run("DELETE FROM attempts WHERE session_id = ? AND attempt_id = ? AND submitted = 1 AND seq <= ?", session, a.attempt_id, a.seq),
          0,
        ),
      ),
    reveal: (session: string, reveal: string) => void run("UPDATE sessions SET reveal = ? WHERE id = ?", reveal, session),
    closeSession: (session: string) => void run("UPDATE sessions SET closed = 1 WHERE id = ?", session),
    remove: (session: string) => void run("DELETE FROM sessions WHERE id = ?", session),
    expired: (now: number) =>
      (db.prepare("SELECT id FROM sessions WHERE expires_at <= ?").all(now) as { id: string }[]).map((r) => r.id),
    close: () => db.close(),
  };
}
