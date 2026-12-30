// Đếm trực tiếp (task 2.3). Theo spec online-relay: số đếm tới trong 3 giây, được gộp nhiều bài vào một sự kiện,
// chỗ của luồng rớt được trả lại trong 30 giây.
import { describe, expect } from "vitest";
import { attemptId, create, live } from "./client.ts";
import { driver, scenario } from "./target.ts";

const WITHIN = 3_000;

describe(`hợp đồng /v1 [${driver.name}]: đếm trực tiếp`, () => {
  scenario("gửi số đếm ngay khi nối và sau mỗi bài được lưu", async (t) => {
    const session = await create(t);
    await session.put(attemptId(), 1, { submitted: true });
    const stream = await live(t, session);
    expect(stream.res.status).toBe(200);
    expect(stream.res.headers.get("content-type")).toMatch(/^text\/event-stream/);
    expect(stream.res.headers.get("cache-control")).toBe("no-store");
    await stream.waitFor({ joined: 1, submitted: 1 }, WITHIN);
    const id = attemptId();
    await session.put(id, 1);
    await stream.waitFor({ joined: 2, submitted: 1 }, WITHIN);
    await session.put(id, 2, { submitted: true });
    await stream.waitFor({ joined: 2, submitted: 2 }, WITHIN);
    stream.close();
  });

  scenario("ack không làm giảm số đếm", async (t) => {
    const session = await create(t);
    const id = attemptId();
    await session.put(id, 1, { submitted: true });
    await session.teacher("POST", "ack", { attempt_ids: [{ attempt_id: id, seq: 1 }] });
    const stream = await live(t, session);
    await stream.waitFor({ joined: 1, submitted: 1 }, WITHIN);
    stream.close();
  });

  scenario("luồng thứ sáu nhận 429; đóng một luồng thì có chỗ trong 30 giây", async (t) => {
    const session = await create(t);
    const streams = [];
    for (let i = 0; i < 5; i++) {
      const stream = await live(t, session);
      await stream.waitFor({ joined: 0, submitted: 0 }, WITHIN);
      streams.push(stream);
    }
    const sixth = await live(t, session);
    expect([sixth.res.status, await sixth.res.json()]).toEqual([429, { error: "rate_limited" }]);
    streams[0]!.close();
    const deadline = Date.now() + 30_000;
    let status = 429;
    while (status === 429 && Date.now() < deadline) {
      const retry = await live(t, session);
      status = retry.res.status;
      if (status === 429) await new Promise((resolve) => setTimeout(resolve, 500));
      else streams.push(retry);
    }
    expect(status).toBe(200);
    streams.forEach((stream) => stream.close());
  });

  scenario("xoá phiên thì luồng kết thúc êm", async (t) => {
    const session = await create(t);
    const stream = await live(t, session);
    await stream.waitFor({ joined: 0, submitted: 0 }, WITHIN);
    await session.teacher("DELETE", "");
    await stream.ended(WITHIN);
  });

  scenario(
    "phiên hết hạn và được dọn thì luồng kết thúc êm",
    async (t) => {
      const session = await create(t);
      const stream = await live(t, session);
      await stream.waitFor({ joined: 0, submitted: 0 }, WITHIN);
      await t.advance(24 * 60 * 60 * 1000);
      await t.sweep();
      await stream.ended(WITHIN);
    },
    { needs: ["clock"] },
  );
});
