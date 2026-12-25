// Relay HTTP API (ADR 0002 §3). All input is untrusted. Request bodies, tokens and URLs are never logged.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { clearInterval, setInterval } from "node:timers";
import { TextDecoder, TextEncoder } from "node:util";
import { openStore, type Session } from "./store.ts";

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_ATTEMPT_BYTES = 64 * 1024;
export const MAX_EXAM_BYTES = 2 * 1024 * 1024;
/** One scanned sheet: the reading plus a grey thumbnail of at most 60 KB, encrypted (ADR 0006). */
export const MAX_SCAN_BYTES = 128 * 1024;

const DEFAULT_LIMITS = {
  /** Coarse ceiling per source address (multiple classes may share one school NAT). Not the teacher's. */
  perIpPerMinute: 10_000,
  /** Per session: for its teacher, and apart from that for each address calling without the token. */
  perSessionPerMinute: 6_000,
  /** Per-(session_id, attempt_id) PUT limit so one spamming attempt cannot starve the class. */
  perAttemptPerMinute: 120,
  sessionsPerIpPerHour: 20,
  /** Quiz: students per session. Scan: sheets waiting for the teacher's ack. */
  attemptsPerSession: 200,
  /** Scan sheets over the whole life of a session, so junk that gets acked cannot go on for ever. */
  scanAttemptsTotal: 2_000,
  sessions: 500,
  liveStreamsPerSession: 5,
  /** Ciphertext bytes held for all sessions together, so the disk cannot be filled (1 GiB). */
  storedBytes: 1024 ** 3,
};

export interface RelayOptions {
  database: string;
  port?: number;
  host?: string;
  /** Where students open the quiz; `join_url_base` is this plus "/s". */
  publicWebUrl?: string;
  /** Web origins allowed to call the relay from another origin. */
  allowedOrigins?: readonly string[];
  /** Set only behind a reverse proxy that appends the client address to X-Forwarded-For. */
  trustProxy?: boolean;
  limits?: Partial<typeof DEFAULT_LIMITS>;
  now?: () => number;
}

export interface Relay {
  port: number;
  /** Delete expired sessions now; also runs every minute. */
  sweep: () => void;
  close: () => Promise<void>;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}
const invalid = () => new HttpError(400, "invalid_request");
const notFound = () => new HttpError(404, "not_found");
const tooMany = () => new HttpError(429, "rate_limited");
const storageFull = () => new HttpError(507, "storage_full");

const SESSION_ID = /^[A-Za-z0-9_-]{22}$/;
const ATTEMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const ciphertext = (value: unknown): string => {
  if (typeof value !== "string" || value.length % 4 || !BASE64.test(value)) throw invalid();
  return value;
};
const sequence = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
};
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * `ALLOWED_ORIGINS` as a list. "null" is what sandboxed frames and local files send, so allowing it
 * would allow any page; "*" is never honoured.
 */
export function parseAllowedOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin && origin !== "null" && origin !== "*");
}

/** `RELAY_MAX_STORED_BYTES` as a number; unset keeps the default, anything unclear stops the start. */
export function parseStoredBytes(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const bytes = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(bytes)) {
    throw new Error("RELAY_MAX_STORED_BYTES must be a whole number of bytes above zero");
  }
  return bytes;
}

/** Reads a JSON object of at most `limit` bytes. */
function readBody(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    let size = 0;
    let failed: HttpError | undefined;
    req.on("data", (chunk) => {
      size += chunk.length;
      // Keep draining, so that the client can still read the answer.
      if (size > limit) failed ??= new HttpError(413, "too_large");
      if (failed) return;
      try {
        text += decoder.decode(chunk, { stream: true });
      } catch {
        failed = invalid();
      }
    });
    req.on("error", () => reject(invalid()));
    req.on("end", () => {
      if (failed) return reject(failed);
      try {
        const value: unknown = JSON.parse(text + decoder.decode(new Uint8Array()));
        if (!value || typeof value !== "object" || Array.isArray(value)) return reject(invalid());
        resolve(value as Record<string, unknown>);
      } catch {
        reject(invalid());
      }
    });
  });
}

function rateLimiter(now: () => number) {
  const windows = new Map<string, { until: number; count: number }>();
  return {
    take(key: string, limit: number, windowMs: number) {
      let window = windows.get(key);
      if (!window || window.until <= now()) windows.set(key, (window = { until: now() + windowMs, count: 0 }));
      if (++window.count > limit) throw tooMany();
    },
    sweep() {
      for (const [key, window] of windows) if (window.until <= now()) windows.delete(key);
    },
  };
}

export async function startRelay(options: RelayOptions): Promise<Relay> {
  const now = options.now ?? Date.now;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const webUrl = (options.publicWebUrl ?? "http://localhost:4173").replace(/\/+$/, "");
  const store = openStore(options.database);
  const rate = rateLimiter(now);
  const streams = new Map<string, Set<ServerResponse>>();

  const endStreams = (id: string) => {
    for (const res of streams.get(id) ?? []) res.end();
    streams.delete(id);
  };
  const drop = (id: string) => {
    store.remove(id);
    endStreams(id);
  };
  const sweep = () => {
    store.expired(now()).forEach(drop);
    // Truncate WAL even if no session expired, so replaced attempt ciphertexts do not linger.
    store.checkpoint();
    rate.sweep();
  };
  const event = (id: string) => `data: ${JSON.stringify(store.counts(id))}\n\n`;
  const publish = (id: string) => {
    for (const res of streams.get(id) ?? []) {
      // A reader that stopped reading is cut off instead of buffered for.
      if (res.writableLength > 64 * 1024) res.destroy();
      else res.write(event(id));
    }
  };

  /** Refuses a write that would take the relay over its storage limit. */
  const needRoom = (added: number) => {
    if (added > 0 && store.used() + added > limits.storedBytes) throw storageFull();
  };
  let quietUntil = 0;

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  const find = (id: string): Session => {
    const session = SESSION_ID.test(id) ? store.session(id) : undefined;
    // Expiry holds even before the sweep has run.
    if (!session || session.expires_at <= now()) throw notFound();
    return session;
  };
  const isClosed = (s: Session) => !!s.closed || s.ends_at <= now();
  const isTeacher = (req: IncomingMessage, session: Session) => {
    const header = req.headers.authorization;
    const token = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : "";
    const encoder = new TextEncoder();
    return timingSafeEqual(encoder.encode(hash(token)), encoder.encode(session.teacher_hash));
  };

  async function route(req: IncomingMessage, res: ServerResponse) {
    const forwarded = options.trustProxy ? req.headers["x-forwarded-for"] : undefined;
    const ip = (typeof forwarded === "string" && forwarded.split(",").at(-1)!.trim()) || req.socket.remoteAddress || "";
    const [path = "", query = ""] = (req.url ?? "").split("?", 2);
    const [root, version, collection, id, action, attemptId, extra] = path.split("/");
    // Known before anything is counted: nobody else, not even on the same address, can use up the teacher's quota.
    const claimed = req.headers.authorization && id && SESSION_ID.test(id) ? store.session(id) : undefined;
    const teacher = !!claimed && claimed.expires_at > now() && isTeacher(req, claimed);
    if (teacher) rate.take(`teacher ${claimed.id}`, limits.perSessionPerMinute, 60_000);
    else rate.take(`ip ${ip}`, limits.perIpPerMinute, 60_000);
    const takeSession = (session: Session) => {
      if (!teacher) rate.take(`session ${session.id} ${ip}`, limits.perSessionPerMinute, 60_000);
    };
    if (root !== "" || version !== "v1" || collection !== "sessions" || extra !== undefined) throw notFound();
    const method = req.method;

    if (id === undefined) {
      if (method !== "POST") throw notFound();
      rate.take(`create ${ip}`, limits.sessionsPerIpPerHour, 3_600_000);
      const body = await readBody(req, MAX_EXAM_BYTES);
      const exam = ciphertext(body.exam_ciphertext);
      const ends_at = typeof body.ends_at === "string" ? Date.parse(body.ends_at) : NaN;
      const expires_at = now() + SESSION_TTL_MS;
      if (!(ends_at > now() && ends_at <= expires_at)) throw invalid();
      const kind = body.kind === undefined ? "quiz" : body.kind;
      if (kind !== "quiz" && kind !== "scan") throw invalid();
      if (store.sessionCount() >= limits.sessions) throw new HttpError(503, "relay_full");
      const session_id = randomBytes(16).toString("base64url");
      const teacher_token = randomBytes(32).toString("base64url");
      needRoom(exam.length);
      store.create({ id: session_id, teacher_hash: hash(teacher_token), exam, ends_at, expires_at, kind });
      return send(res, 200, {
        session_id,
        teacher_token,
        // Students open /s; the phone that photographs answer sheets opens /c.
        join_url_base: `${webUrl}/${kind === "scan" ? "c" : "s"}`,
        expires_at: new Date(expires_at).toISOString(),
      });
    }

    let session = find(id);

    if (action === "attempts" && attemptId !== undefined) {
      if (method !== "PUT" || !ATTEMPT_ID.test(attemptId)) throw notFound();
      // Check per-attempt before per-session and readBody so one spammer cannot drain the class quota.
      rate.take(`attempt ${session.id} ${attemptId}`, limits.perAttemptPerMinute, 60_000);
      takeSession(session);
      const scan = session.kind === "scan";
      const body = await readBody(req, scan ? MAX_SCAN_BYTES : MAX_ATTEMPT_BYTES);
      const seq = sequence(body.seq);
      // A sheet has no draft state, and only submitted records can be acked and deleted.
      if (typeof body.submitted !== "boolean" || (scan && !body.submitted)) throw invalid();
      const data = ciphertext(body.ciphertext);
      // The session may have been closed or deleted while the body was arriving.
      session = find(id);
      const stored = store.seen(session.id, attemptId);
      if (stored && seq <= stored.seq) return send(res, 200, { stored_seq: stored.seq });
      if (isClosed(session)) throw new HttpError(409, "session_closed");
      const held = store.attemptBytes(session.id, attemptId);
      if (scan) {
        // An acked sheet sent again as newer waits once more, so it takes a waiting place like a new one.
        if (!held && store.waiting(session.id) >= limits.attemptsPerSession) throw tooMany();
        if (!stored && store.counts(session.id).joined >= limits.scanAttemptsTotal) throw tooMany();
      } else if (!stored && store.counts(session.id).joined >= limits.attemptsPerSession) throw tooMany();
      needRoom(data.length - held);
      // Anyone with the link can send, so the teacher's machine must drop what it cannot decrypt.
      store.put(session.id, { attempt_id: attemptId, seq, submitted: body.submitted, ciphertext: data });
      publish(session.id);
      return send(res, 200, { stored_seq: seq });
    }
    if (attemptId !== undefined) throw notFound();

    takeSession(session);

    if (method === "GET" && action === undefined) {
      return send(res, 200, {
        ...(session.kind === "scan" ? { kind: session.kind } : {}),
        status: isClosed(session) ? "closed" : "open",
        exam_ciphertext: session.exam,
        reveal_ciphertext: session.reveal,
      });
    }

    if (!teacher) throw new HttpError(401, "unauthorized");
    switch (`${method} ${action ?? ""}`) {
      case "DELETE ":
        drop(session.id);
        store.checkpoint();
        return send(res, 204);
      case "GET live": {
        const open = streams.get(session.id) ?? new Set<ServerResponse>();
        if (open.size >= limits.liveStreamsPerSession) throw tooMany();
        streams.set(session.id, open.add(res));
        res.on("close", () => open.delete(res));
        res.writeHead(200, { "content-type": "text/event-stream", "x-accel-buffering": "no" });
        res.write(event(session.id));
        return;
      }
      case "GET attempts": {
        const after = /(?:^|&)after=(\d{1,15})(?:&|$)/.exec(query)?.[1];
        const { items, cursor } = store.list(session.id, Number(after ?? 0));
        return send(res, 200, { items, cursor: String(cursor) });
      }
      case "POST ack": {
        const { attempt_ids } = await readBody(req, MAX_ATTEMPT_BYTES);
        if (!Array.isArray(attempt_ids)) throw invalid();
        const acked = attempt_ids.map((entry: unknown) => {
          const { attempt_id, seq } = (entry ?? {}) as { attempt_id?: unknown; seq?: unknown };
          if (typeof attempt_id !== "string" || !ATTEMPT_ID.test(attempt_id)) throw invalid();
          return { attempt_id, seq: sequence(seq) };
        });
        return send(res, 200, { deleted: store.ack(session.id, acked) });
      }
      case "POST reveal": {
        const body = await readBody(req, MAX_EXAM_BYTES);
        const reveal = ciphertext(body.reveal_ciphertext);
        needRoom(reveal.length - store.revealBytes(session.id));
        store.reveal(session.id, reveal);
        return send(res, 200, {});
      }
      case "POST close":
        store.closeSession(session.id);
        return send(res, 200, { status: "closed" });
      default:
        throw notFound();
    }
  }

  const server = createServer((req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("vary", "origin");
    const origin = req.headers.origin;
    if (typeof origin === "string" && options.allowedOrigins?.includes(origin)) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE");
      res.setHeader("access-control-allow-headers", "authorization, content-type");
      res.setHeader("access-control-max-age", "600");
    }
    if (req.method === "OPTIONS") return send(res, 204);
    route(req, res).catch((error: unknown) => {
      // Nothing from the request goes into the log.
      if (!(error instanceof HttpError)) console_error(error instanceof Error ? error.name : "unknown");
      // The operator has to hear of a full relay, once a minute is enough.
      else if (error.status === 507 && quietUntil <= now()) {
        quietUntil = now() + 60_000;
        console_error(error.message);
      }
      if (res.headersSent) return res.destroy();
      const known = error instanceof HttpError ? error : new HttpError(500, "internal");
      send(res, known.status, { error: known.message });
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 1000;

  sweep();
  const timer = setInterval(sweep, 60_000);
  timer.unref();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 8787, options.host ?? "127.0.0.1", resolve);
  });
  const address = server.address();

  return {
    port: typeof address === "object" && address ? address.port : 0,
    sweep,
    close: () =>
      new Promise((resolve) => {
        clearInterval(timer);
        [...streams.keys()].forEach(endStreams);
        server.close(() => {
          store.close();
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

declare const console: { error: (...values: string[]) => void };
const console_error = (name: string) => console.error("relay: request failed:", name);
