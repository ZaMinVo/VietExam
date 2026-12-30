import { afterEach, describe, expect, it, vi } from "vitest";
import { subscribeLiveCounts } from "../src/teacher/live/relayTeacherClient";

function sseResponse(events: Array<{ joined: number; submitted: number }>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ev of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("subscribeLiveCounts", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("tự nối lại khi luồng SSE kết thúc êm (done: true)", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sseResponse([{ joined: 2, submitted: 1 }]))
      .mockResolvedValueOnce(sseResponse([{ joined: 3, submitted: 2 }]));
    vi.stubGlobal("fetch", fetchMock);

    const counts: Array<{ joined: number; submitted: number }> = [];
    const statuses: string[] = [];
    const stop = subscribeLiveCounts(
      "https://exam.example.com",
      "sess-1",
      "tok-1",
      (c) => counts.push(c),
      (s) => statuses.push(s),
    );

    await vi.waitFor(() => {
      expect(counts).toEqual([{ joined: 2, submitted: 1 }]);
      expect(statuses).toContain("reconnecting");
    });

    await vi.advanceTimersByTimeAsync(1500);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(counts).toEqual([
        { joined: 2, submitted: 1 },
        { joined: 3, submitted: 2 },
      ]);
    });

    expect(statuses).not.toContain("closed");
    stop();
  });

  it("hủy lịch nối lại khi gọi hàm dừng trước 1,5 giây", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(sseResponse([{ joined: 1, submitted: 0 }]));
    vi.stubGlobal("fetch", fetchMock);

    const statuses: string[] = [];
    const stop = subscribeLiveCounts(
      "https://exam.example.com",
      "sess-2",
      "tok-2",
      () => {},
      (s) => statuses.push(s),
    );

    await vi.waitFor(() => {
      expect(statuses).toContain("reconnecting");
    });

    stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("vẫn tự nối lại khi fetch ném lỗi mạng", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(sseResponse([{ joined: 4, submitted: 4 }]));
    vi.stubGlobal("fetch", fetchMock);

    const counts: Array<{ joined: number; submitted: number }> = [];
    const statuses: string[] = [];
    const stop = subscribeLiveCounts(
      "https://exam.example.com",
      "sess-3",
      "tok-3",
      (c) => counts.push(c),
      (s) => statuses.push(s),
    );

    await vi.waitFor(() => {
      expect(statuses).toEqual(["reconnecting"]);
    });

    await vi.advanceTimersByTimeAsync(1500);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(counts).toEqual([{ joined: 4, submitted: 4 }]);
    });

    stop();
  });

  it("nhận HTTP 401 khi nối lại thì chuyển closed và ngừng thử", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sseResponse([{ joined: 1, submitted: 0 }]))
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const statuses: string[] = [];
    const stop = subscribeLiveCounts(
      "https://exam.example.com",
      "sess-401",
      "tok-bad",
      () => {},
      (s) => statuses.push(s),
    );

    await vi.waitFor(() => {
      expect(statuses).toContain("reconnecting");
    });

    await vi.advanceTimersByTimeAsync(1500);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(statuses).toContain("closed");
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(statuses.at(-1)).toBe("closed");
    stop();
  });

  it("nhận HTTP 404 khi nối lại thì chuyển closed và ngừng thử", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sseResponse([{ joined: 2, submitted: 1 }]))
      .mockResolvedValueOnce(new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    const statuses: string[] = [];
    const stop = subscribeLiveCounts(
      "https://exam.example.com",
      "sess-404",
      "tok-1",
      () => {},
      (s) => statuses.push(s),
    );

    await vi.waitFor(() => {
      expect(statuses).toContain("reconnecting");
    });

    await vi.advanceTimersByTimeAsync(1500);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(statuses).toContain("closed");
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(statuses.at(-1)).toBe("closed");
    stop();
  });
});
