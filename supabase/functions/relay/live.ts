// Một đoạn của luồng đếm (design D5). Cổng nối các đoạn lại thành một luồng cho khách.
import type { Db } from "./db.ts";
import { COMMON_HEADERS, Rejected } from "./http.ts";

/** Dòng chú thích hàm gửi cho cổng. Khách cũ bỏ qua dòng bắt đầu bằng ":". */
export const COMMENT = {
  rev: (rev: number) => `: rev ${rev}`,
  keepalive: ": keepalive",
  /** Hết đoạn: cổng nối đoạn kế tiếp. */
  segmentEnd: ": segment-end",
  /** Phiên đã xóa hoặc hết hạn: cổng đóng êm. */
  sessionGone: ": session-gone",
} as const;

/** Người đọc để quá chừng này byte chờ gửi thì bị ngắt thay vì đệm thêm. */
const MAX_PENDING_BYTES = 64 * 1024;

// keepaliveMs ngắn hơn 15 giây của design D5: Edge Runtime chỉ gọi cancel ở lần ghi thứ hai sau khi khách đóng,
// và chỗ của luồng rớt phải được trả trong 30 giây.
export interface LiveTiming {
  pollMs: number;
  keepaliveMs: number;
  segmentMs: number;
}

export async function live(
  db: Db,
  timing: LiveTiming,
  logError: (error: unknown) => void,
  request: Request,
  session: string,
  tokenHash: string | null,
  lastRev: string,
): Promise<Response> {
  const stream = crypto.randomUUID();
  const ask = () => db("live", session, tokenHash, stream);
  const first = await ask();
  if (typeof first.error === "string") throw new Rejected(first.error);

  const encoder = new TextEncoder();
  let stopped = false;
  let wake = () => {};
  const stop = () => {
    stopped = true;
    wake();
  };
  request.signal?.addEventListener("abort", stop);
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  async function run(out: ReadableStreamDefaultController<Uint8Array>) {
    const send = (block: string) => out.enqueue(encoder.encode(`${block}\n\n`));
    let sent = lastRev === "" ? undefined : Number(lastRev);
    const started = Date.now();
    let quietSince = started;
    let current = first;
    try {
      while (!stopped) {
        if (typeof current.error === "string") {
          if (current.error !== "not_found") throw new Rejected(current.error);
          send(COMMENT.sessionGone);
          break;
        }
        const { rev, joined, submitted } = current as { rev: number; joined: number; submitted: number };
        if (rev !== sent) {
          if ((out.desiredSize ?? 0) <= 0) throw new Rejected("internal");
          sent = rev;
          send(COMMENT.rev(rev));
          send(`data: ${JSON.stringify({ joined, submitted })}`);
          quietSince = Date.now();
        } else if (Date.now() - quietSince >= timing.keepaliveMs) {
          send(COMMENT.keepalive);
          quietSince = Date.now();
        }
        const left = started + timing.segmentMs - Date.now();
        if (left <= 0) {
          send(COMMENT.segmentEnd);
          break;
        }
        await sleep(Math.min(timing.pollMs, left));
        if (!stopped) current = await ask();
      }
      if (!stopped) out.close();
    } catch (error) {
      // Cắt bằng lỗi để khách tự nối lại; đóng êm sẽ làm app cũ ngừng đếm.
      if (!(error instanceof Rejected)) logError(error);
      if (!stopped) out.error(new Error("stream cut"));
    } finally {
      request.signal?.removeEventListener("abort", stop);
      await db("end_live", session, stream).catch(logError);
    }
  }

  const body = new ReadableStream<Uint8Array>(
    { start: (out) => void run(out), cancel: stop },
    new ByteLengthQueuingStrategy({ highWaterMark: MAX_PENDING_BYTES }),
  );
  return new Response(body, {
    status: 200,
    headers: { ...COMMON_HEADERS, "content-type": "text/event-stream", "x-accel-buffering": "no" },
  });
}
