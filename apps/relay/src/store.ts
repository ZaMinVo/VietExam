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
  kind: "quiz" | "scan";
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
  -- WAL avoids creating/fsyncing/unlinking a rollback journal on every PUT while keeping synchronous=FULL.
  -- Deletions/sweeps call checkpoint() (TRUNCATE) so removed ciphertext does not linger in the -wal file.
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, teacher_hash TEXT NOT NULL, exam TEXT NOT NULL, reveal TEXT,
    ends_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'quiz'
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
  // Databases from before scan sessions. Older code ignores the column, so going back needs no change.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'kind'").get()) {
    db.exec("ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'quiz'");
  }
  const stmts = {
    insertSession: db.prepare("INSERT INTO sessions (id, teacher_hash, exam, ends_at, expires_at, kind) VALUES (?, ?, ?, ?, ?, ?)"),
    session: db.prepare("SELECT * FROM sessions WHERE id = ?"),
    sessionCount: db.prepare("SELECT count(*) AS n FROM sessions"),
    seen: db.prepare("SELECT seq FROM seen WHERE session_id = ? AND attempt_id = ?"),
    counts: db.prepare("SELECT count(*) AS joined, coalesce(sum(submitted), 0) AS submitted FROM seen WHERE session_id = ?"),
    waiting: db.prepare("SELECT count(*) AS n FROM attempts WHERE session_id = ?"),
    bumpRev: db.prepare("UPDATE sessions SET rev = rev + 1 WHERE id = ? RETURNING rev"),
    putAttempt: db.prepare("INSERT OR REPLACE INTO attempts VALUES (?, ?, ?, ?, ?, ?)"),
    putSeen: db.prepare("INSERT OR REPLACE INTO seen VALUES (?, ?, ?, ?)"),
    list: db.prepare("SELECT attempt_id, seq, submitted, ciphertext, rev FROM attempts WHERE session_id = ? AND rev > ? ORDER BY rev"),
    ack: db.prepare("DELETE FROM attempts WHERE session_id = ? AND attempt_id = ? AND submitted = 1 AND seq <= ?"),
    reveal: db.prepare("UPDATE sessions SET reveal = ? WHERE id = ?"),
    closeSession: db.prepare("UPDATE sessions SET closed = 1 WHERE id = ?"),
    remove: db.prepare("DELETE FROM sessions WHERE id = ?"),
    expired: db.prepare("SELECT id FROM sessions WHERE expires_at <= ?"),
    ids: db.prepare("SELECT id FROM sessions"),
    // octet_length reads the size from the record header, not the ciphertext itself.
    bytes: db.prepare(`SELECT octet_length(exam) + coalesce(octet_length(reveal), 0)
      + coalesce((SELECT sum(octet_length(ciphertext)) FROM attempts WHERE session_id = sessions.id), 0) AS n
      FROM sessions WHERE id = ?`),
    attemptBytes: db.prepare("SELECT octet_length(ciphertext) AS n FROM attempts WHERE session_id = ? AND attempt_id = ?"),
    revealBytes: db.prepare("SELECT coalesce(octet_length(reveal), 0) AS n FROM sessions WHERE id = ?"),
  };
  const bytes = (row: unknown) => (row as { n: number } | undefined)?.n ?? 0;
  // Ciphertext bytes held per session, measured again after each change so it cannot drift.
  const held = new Map<string, number>();
  let used = 0;
  const measure = (id: string) => {
    const size = bytes(stmts.bytes.get(id));
    used += size - (held.get(id) ?? 0);
    if (size) held.set(id, size);
    else held.delete(id);
  };
  for (const { id } of stmts.ids.all() as { id: string }[]) measure(id);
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
  const checkpoint = () => void db.exec("PRAGMA wal_checkpoint(TRUNCATE)");

  return {
    create(s: Pick<Session, "id" | "teacher_hash" | "exam" | "ends_at" | "expires_at" | "kind">) {
      stmts.insertSession.run(s.id, s.teacher_hash, s.exam, s.ends_at, s.expires_at, s.kind);
      measure(s.id);
    },
    /** Ciphertext bytes held now: exams, published answers and attempts. */
    used: () => used,
    attemptBytes: (session: string, attempt: string) => bytes(stmts.attemptBytes.get(session, attempt)),
    revealBytes: (session: string) => bytes(stmts.revealBytes.get(session)),
    session: (id: string) => stmts.session.get(id) as Session | undefined,
    sessionCount: () => (stmts.sessionCount.get() as { n: number }).n,
    seen: (session: string, attempt: string) => stmts.seen.get(session, attempt) as { seq: number } | undefined,
    counts: (session: string) => stmts.counts.get(session) as { joined: number; submitted: number },
    /** Attempts not yet acked and deleted. */
    waiting: (session: string) => (stmts.waiting.get(session) as { n: number }).n,
    /** The caller has checked that `seq` is newer than the stored one. */
    put(session: string, a: Attempt) {
      transaction(() => {
        const { rev } = stmts.bumpRev.get(session) as { rev: number };
        stmts.putAttempt.run(session, a.attempt_id, a.seq, Number(a.submitted), a.ciphertext, rev);
        stmts.putSeen.run(session, a.attempt_id, a.seq, Number(a.submitted));
      });
      measure(session);
    },
    /** Oldest change first; `rev` is each row's place in that order, so `after = rev` resumes right after it. */
    list(session: string, after: number): { items: (Attempt & { rev: number })[]; cursor: number } {
      const rows = stmts.list.all(session, after) as (Omit<Attempt, "submitted"> & { submitted: number; rev: number })[];
      return {
        items: rows.map(({ attempt_id, seq, submitted, ciphertext, rev }) => ({ attempt_id, seq, submitted: !!submitted, ciphertext, rev })),
        cursor: rows.at(-1)?.rev ?? after,
      };
    },
    ack(session: string, acked: readonly { attempt_id: string; seq: number }[]) {
      const deleted = transaction(() =>
        acked.reduce((sum, a) => sum + Number(stmts.ack.run(session, a.attempt_id, a.seq).changes), 0),
      );
      if (deleted > 0) {
        measure(session);
        checkpoint();
      }
      return deleted;
    },
    reveal(session: string, reveal: string) {
      stmts.reveal.run(reveal, session);
      measure(session);
    },
    closeSession: (session: string) => void stmts.closeSession.run(session),
    remove(session: string) {
      stmts.remove.run(session);
      measure(session);
    },
    expired: (now: number) => (stmts.expired.all(now) as { id: string }[]).map((r) => r.id),
    checkpoint,
    close() {
      checkpoint();
      db.close();
    },
  };
}
