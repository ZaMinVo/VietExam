// Bước 2.5: 60 học sinh giả gửi bản chụp mã hóa (ADR 0002 §3) tới relay thật khi mạng mất ngẫu nhiên 20%.
// Client Node làm theo web học sinh: chỉ giữ bản chụp mới nhất và gửi lại đến khi relay nhận.
import { decryptBody, encryptBody, generateKey, importKey } from "@vietexam/core/crypto";
import { createRng } from "@vietexam/core/rng";
import type { AttemptSnapshot, OptionId } from "@vietexam/core/schema";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  createSession,
  liveCounts,
  sleep,
  startRelayProcess,
  teacherHeaders,
  type Pulled,
  type Reply,
  type Session,
} from "./relay.ts";

declare const fetch: (url: string, init?: object) => Promise<Reply>;
declare const performance: { now: () => number };
declare const console: { log: (line: string) => void };

const STUDENTS = 60;
const QUESTIONS = 40; // cỡ bản chụp như một đề thật
const ANSWERS = 10; // số lần trả lời; giữ tổng request dưới giới hạn mặc định 1200/phút/IP
const LOSS_PERCENT = 20;
const OPTIONS = ["A", "B", "C", "D"] as const;

let relay: Awaited<ReturnType<typeof startRelayProcess>>;
beforeAll(async () => {
  relay = await startRelayProcess();
});
afterAll(async () => {
  await relay?.stop();
});

const latencies: number[] = [];
const net = { sent: 0, requestLost: 0, responseLost: 0 };
const statuses = new Map<number, number>();

/** Một nửa số lần mất là request không tới relay, nửa còn lại relay đã xử lý nhưng phản hồi bị mất. */
async function lossy(rng: ReturnType<typeof createRng>, url: string, init?: object): Promise<Reply | null> {
  const roll = rng.nextInt(100);
  if (roll < LOSS_PERCENT / 2) {
    net.requestLost++;
    return null;
  }
  const started = performance.now();
  const res = await fetch(url, init);
  net.sent++;
  latencies.push(performance.now() - started);
  statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
  if (roll < LOSS_PERCENT) {
    net.responseLost++;
    await res.json();
    return null;
  }
  return res;
}

async function student(n: number, session: Session, key: object) {
  const rng = createRng(`quiz-load-${n}`);
  const attemptId = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const url = `${relay.url}/v1/sessions/${session.session_id}`;
  const selected: (OptionId | null)[] = Array.from({ length: QUESTIONS }, () => null);
  let seq = 0;
  let previous: string | null = null;

  await sleep(rng.nextInt(300));
  for (let tries = 0; ; tries++) {
    if (tries === 50) throw new Error(`học sinh ${n}: không tải được đề`);
    const res = await lossy(rng, url);
    if (res?.status === 200) {
      const { exam_ciphertext } = (await res.json()) as { exam_ciphertext: string };
      await decryptBody(key, exam_ciphertext, { field: "exam" });
      break;
    }
    await sleep(20);
  }

  const snapshot = async (submitted: boolean): Promise<string> => {
    seq++;
    const value: AttemptSnapshot = {
      attempt_id: attemptId,
      seq,
      submitted,
      events: selected.map((choice, i) => ({
        attempt_id: attemptId,
        session_id: session.session_id,
        student_code: `HS-${n}`,
        variant_code: "101",
        question_id: `q${i + 1}`,
        position: i + 1,
        selected: choice,
        time_spent_ms: 1000,
        answered_at: new Date().toISOString(),
      })),
    };
    const context = { field: "attempt" as const, sessionId: session.session_id, attemptId, seq };
    return JSON.stringify({ seq, submitted, ciphertext: await encryptBody(key, value, context) });
  };
  const put = (body: string) =>
    lossy(rng, `${url}/attempts/${attemptId}`, { method: "PUT", headers: { "content-type": "application/json" }, body });

  for (let i = 0; i < ANSWERS; i++) {
    selected[rng.nextInt(QUESTIONS)] = OPTIONS[rng.nextInt(4)]!;
    const body = await snapshot(false);
    await put(body); // mất thì bỏ qua: bản sau thay thế
    // Đôi khi một bản cũ tới muộn sau bản mới.
    if (previous && rng.nextInt(10) === 0) await put(previous);
    previous = body;
    await sleep(20 + rng.nextInt(60));
  }
  const final = await snapshot(true);
  for (let tries = 0; ; tries++) {
    if (tries === 50) throw new Error(`học sinh ${n}: không nộp được bài`);
    const res = await put(final);
    if (res?.status === 200) break;
    await sleep(20);
  }
  return { attemptId, studentCode: `HS-${n}`, seq, selected, final };
}

it("60 học sinh, mất mạng 20%: không mất bài, không trùng bản", { timeout: 60_000 }, async () => {
  const sessionKey = generateKey();
  const key = await importKey(sessionKey);
  const exam = { title: "Đề tải", variant_code: "101", questions: [] };
  const session = await createSession(relay.url, await encryptBody(key, exam, { field: "exam" }));
  const base = `${relay.url}/v1/sessions/${session.session_id}`;

  const rssStart = relay.rssKiB();
  let rssPeak = rssStart;
  let done = false;
  const collected = new Map<string, Pulled>();
  const teacherRng = createRng("quiz-load-teacher");
  let cursor = "0";
  /** Kéo bài mới theo con trỏ rồi ack; trả về false nếu mất mạng hoặc còn bài. */
  const pull = async (): Promise<boolean> => {
    const res = await lossy(teacherRng, `${base}/attempts?after=${cursor}`, { headers: teacherHeaders(session) });
    if (!res) return false;
    const page = (await res.json()) as { items: Pulled[]; cursor: string };
    for (const item of page.items) {
      if (item.seq >= (collected.get(item.attempt_id)?.seq ?? 0)) collected.set(item.attempt_id, item);
    }
    cursor = page.cursor;
    const submitted = page.items.filter((i) => i.submitted).map(({ attempt_id, seq }) => ({ attempt_id, seq }));
    if (submitted.length) {
      await lossy(teacherRng, `${base}/ack`, {
        method: "POST",
        headers: { ...teacherHeaders(session), "content-type": "application/json" },
        body: JSON.stringify({ attempt_ids: submitted }),
      });
    }
    return page.items.length === 0;
  };
  const teacher = (async () => {
    while (!done) {
      await pull();
      rssPeak = Math.max(rssPeak, relay.rssKiB());
      await sleep(250);
    }
  })();

  const started = performance.now();
  let students;
  try {
    students = await Promise.all(Array.from({ length: STUDENTS }, (_, i) => student(i + 1, session, key)));
  } finally {
    done = true;
    await teacher;
  }
  for (let tries = 0; !(await pull()); tries++) {
    if (tries === 50) throw new Error("giáo viên không kéo hết được bài");
  }
  const seconds = (performance.now() - started) / 1000;
  rssPeak = Math.max(rssPeak, relay.rssKiB());

  // Không mất, không trùng.
  expect(collected.size).toBe(STUDENTS);
  const codes = new Set<string>();
  for (const s of students) {
    const item = collected.get(s.attemptId)!;
    expect(item).toMatchObject({ seq: s.seq, submitted: true });
    const context = { field: "attempt" as const, sessionId: session.session_id, attemptId: s.attemptId, seq: item.seq };
    const snapshot = (await decryptBody(key, item.ciphertext, context)) as AttemptSnapshot;
    expect(snapshot.events.map((e) => e.selected)).toEqual(s.selected);
    codes.add(snapshot.events[0]!.student_code);
  }
  expect(codes.size).toBe(STUDENTS);
  expect(await liveCounts(relay.url, session)).toEqual({ joined: STUDENTS, submitted: STUDENTS });
  expect([...statuses.keys()]).toEqual([200]);

  // Ack xong, bản gửi lại muộn không làm bài xuất hiện lần nữa.
  await fetch(`${base}/ack`, {
    method: "POST",
    headers: { ...teacherHeaders(session), "content-type": "application/json" },
    body: JSON.stringify({ attempt_ids: students.map((s) => ({ attempt_id: s.attemptId, seq: s.seq })) }),
  });
  for (const s of students) {
    const res = await fetch(`${base}/attempts/${s.attemptId}`, { method: "PUT", body: s.final });
    expect(await res.json()).toEqual({ stored_seq: s.seq });
  }
  const after = await fetch(`${base}/attempts`, { headers: teacherHeaders(session) });
  expect(((await after.json()) as { items: unknown[] }).items).toEqual([]);

  latencies.sort((a, b) => a - b);
  const ms = (q: number) => Number(latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))]!.toFixed(1));
  const mib = (kib: number) => Number((kib / 1024).toFixed(1));
  console.log(
    `QUIZ_LOAD ${JSON.stringify({
      students: STUDENTS,
      seconds: Number(seconds.toFixed(1)),
      requests: net.sent,
      requestLost: net.requestLost,
      responseLost: net.responseLost,
      latencyMs: { p50: ms(0.5), p95: ms(0.95), p99: ms(0.99), max: ms(1) },
      relayRssMiB: { start: mib(rssStart), peak: mib(rssPeak), end: mib(relay.rssKiB()) },
      finalBodyBytes: students[0]!.final.length,
    })}`,
  );
});
