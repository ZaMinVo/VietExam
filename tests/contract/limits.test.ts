// Giới hạn tốc độ và dung lượng (task 2.3). Dùng con số mặc định khi đủ rẻ, để đích không đổi được hạn vẫn chạy.
import { describe, expect } from "vitest";
import { CT, attemptId, call, create, createBody, ct, expectError, pull, type Session } from "./client.ts";
import { driver, scenario } from "./target.ts";

/** Nộp `count` lượt khác nhau, theo lô 20, và trả các mã HTTP. */
async function fill(session: Session, count: number) {
  const ids = Array.from({ length: count }, () => attemptId());
  const statuses: number[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    statuses.push(...(await Promise.all(ids.slice(i, i + 20).map(async (id) => (await session.put(id, 1)).status))));
  }
  return { ids, statuses };
}

describe(`hợp đồng /v1 [${driver.name}]: giới hạn`, () => {
  scenario("lượt thứ 121 trong một phút của cùng một lượt làm bị chặn, lượt khác vẫn nộp được", async (t) => {
    const session = await create(t);
    const id = attemptId();
    for (let seq = 1; seq <= 120; seq++) expect((await session.put(id, seq)).status).toBe(200);
    await expectError(session.put(id, 121), 429, "rate_limited");
    expect((await session.put(attemptId(), 1)).status).toBe(200);
  });

  scenario("phiên thứ 21 trong một giờ bị chặn, tự khai X-Forwarded-For không đổi được IP", async (t) => {
    for (let i = 0; i < 20; i++) await create(t);
    const body = await createBody(t);
    await expectError(call(t, "POST", "/v1/sessions", { body }), 429, "rate_limited");
    await expectError(call(t, "POST", "/v1/sessions", { body, headers: { "x-forwarded-for": "203.0.113.9" } }), 429, "rate_limited");
  });

  scenario(
    "đủ một giờ thì tạo phiên lại được; đủ 60 giây thì lượt làm nộp lại được",
    async (t) => {
      const session = await create(t);
      const id = attemptId();
      for (let seq = 1; seq <= 120; seq++) await session.put(id, seq);
      await expectError(session.put(id, 121), 429, "rate_limited");
      await t.advance(60_000);
      expect((await session.put(id, 121)).status).toBe(200);

      for (let i = 1; i < 20; i++) await create(t);
      await expectError(call(t, "POST", "/v1/sessions", { body: await createBody(t) }), 429, "rate_limited");
      await t.advance(3_600_000);
      await create(t);
    },
    { needs: ["clock"] },
  );

  scenario("lượt mới thứ 201 bị chặn, lượt cũ vẫn gửi tiếp", async (t) => {
    const session = await create(t);
    const { ids, statuses } = await fill(session, 200);
    expect(statuses.filter((s) => s !== 200)).toEqual([]);
    await expectError(session.put(attemptId(), 1), 429, "rate_limited");
    expect((await session.put(ids[0]!, 2)).status).toBe(200);
  });

  scenario("chỗ cuối cùng và hai lượt mới đồng thời: đúng một lượt được lưu", async (t) => {
    const session = await create(t);
    await fill(session, 199);
    const results = await Promise.all([session.put(attemptId(), 1), session.put(attemptId(), 1)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
    expect((await pull(session)).items).toHaveLength(200);
  });

  scenario("phiên quét: chỗ chờ giải phóng khi ack", async (t) => {
    const session = await create(t, { kind: "scan" });
    const ids: string[] = [];
    for (let i = 0; i < 200; i++) {
      const id = attemptId();
      ids.push(id);
      expect((await session.put(id, 1, { submitted: true })).status).toBe(200);
    }
    await expectError(session.put(attemptId(), 1, { submitted: true }), 429, "rate_limited");
    await session.teacher("POST", "ack", { attempt_ids: [{ attempt_id: ids[0], seq: 1 }] });
    expect((await session.put(attemptId(), 1, { submitted: true })).status).toBe(200);
    // Phiếu đã ack gửi lại bản mới hơn cũng cần một chỗ chờ.
    await expectError(session.put(ids[0]!, 2, { submitted: true }), 429, "rate_limited");
  });

  scenario(
    "phiên quét: tổng số phiếu cả đời phiên có trần",
    async (t) => {
      const session = await create(t, { kind: "scan" });
      const ids = [attemptId(), attemptId()];
      for (const id of ids) await session.put(id, 1, { submitted: true });
      await session.teacher("POST", "ack", { attempt_ids: ids.map((attempt_id) => ({ attempt_id, seq: 1 })) });
      await expectError(session.put(attemptId(), 1, { submitted: true }), 429, "rate_limited");
      expect((await session.put(ids[0]!, 2, { submitted: true })).status).toBe(200);
    },
    { limits: { scanAttemptsTotal: 2 } },
  );

  scenario(
    "quá số phiên thì 503 relay_full, xoá phiên thì tạo lại được",
    async (t) => {
      const first = await create(t);
      await expectError(call(t, "POST", "/v1/sessions", { body: await createBody(t) }), 503, "relay_full");
      await first.teacher("DELETE", "");
      await create(t);
    },
    { limits: { sessions: 1 } },
  );

  scenario(
    "dung lượng: vừa đúng hạn thì lưu, vượt thì 507 và bản cũ còn nguyên",
    async (t) => {
      // Hạn 100 byte: đề 24 (CT), còn 76.
      expect(CT.length).toBe(24);
      const session = await create(t);
      const id = attemptId();
      expect((await session.put(id, 1, { submitted: true, ciphertext: ct(40) })).status).toBe(200);
      expect((await session.put(attemptId(), 1, { ciphertext: ct(36) })).status).toBe(200);
      await expectError(session.put(attemptId(), 1, { ciphertext: ct(4) }), 507, "storage_full");
      await expectError(session.put(id, 2, { submitted: true, ciphertext: ct(44) }), 507, "storage_full");
      await expectError(session.teacher("POST", "reveal", { reveal_ciphertext: ct(4) }), 507, "storage_full");
      await expectError(call(t, "POST", "/v1/sessions", { body: await createBody(t) }), 507, "storage_full");
      expect((await pull(session)).items.find((i) => i.attempt_id === id)).toMatchObject({ seq: 1, ciphertext: ct(40) });

      await session.teacher("POST", "ack", { attempt_ids: [{ attempt_id: id, seq: 1 }] });
      expect((await session.put(attemptId(), 1, { ciphertext: ct(40) })).status).toBe(200);
      await session.teacher("DELETE", "");
      await create(t);
    },
    { limits: { storedBytes: 100 } },
  );

  scenario(
    "dung lượng: vượt đúng một byte thì 507",
    async (t) => {
      // Bản mã luôn dài bội số của 4, nên đặt hạn 99 để tổng 100 byte vượt đúng 1.
      const session = await create(t);
      expect((await session.put(attemptId(), 1, { ciphertext: ct(40) })).status).toBe(200);
      await expectError(session.put(attemptId(), 1, { ciphertext: ct(36) }), 507, "storage_full");
      expect((await session.put(attemptId(), 1, { ciphertext: ct(32) })).status).toBe(200);
    },
    { limits: { storedBytes: 99 } },
  );

  scenario(
    "hạn theo IP tính trước định tuyến; giáo viên có hạn riêng",
    async (t) => {
      const session = await create(t); // 1
      await session.read(); // 2
      await expectError(call(t, "GET", "/v1/khac"), 404, "not_found"); // 3
      await expectError(session.read(), 429, "rate_limited");
      expect((await session.teacher("GET", "attempts")).status).toBe(200);
    },
    { limits: { perIpPerMinute: 3 } },
  );

  scenario(
    "hạn theo phiên: người ẩn danh hết lượt không làm giáo viên hết lượt, và ngược lại",
    async (t) => {
      const session = await create(t);
      await session.read();
      await session.read();
      await expectError(session.read(), 429, "rate_limited");
      expect((await session.teacher("GET", "attempts")).status).toBe(200);
      expect((await session.teacher("GET", "attempts")).status).toBe(200);
      await expectError(session.teacher("GET", "attempts"), 429, "rate_limited");
      const other = await create(t);
      expect((await other.read()).status).toBe(200);
    },
    { limits: { perSessionPerMinute: 2 } },
  );
});
