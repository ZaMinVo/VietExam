// Tạo phiên, nộp, đọc, kéo, ack, công bố, đóng, xoá (task 2.2; spec relay-api và online-relay).
import { describe, expect } from "vitest";
import { CT, DAY_MS, KIB, attemptId, call, create, createBody, ct, expectError, pull } from "./client.ts";
import { driver, scenario } from "./target.ts";

describe(`hợp đồng /v1 [${driver.name}]: vòng đời`, () => {
  scenario("một lượt thi trọn vẹn", async (t) => {
    const session = await create(t);
    expect(session.session_id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(session.teacher_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session.join_url_base).toBe(`${t.webUrl}/s`);
    expect(Math.abs(Date.parse(session.expires_at) - ((await t.now()) + DAY_MS))).toBeLessThan(60_000);
    expect(session.expires_at).toBe(new Date(session.expires_at).toISOString());

    expect((await session.read()).json).toEqual({ status: "open", exam_ciphertext: CT, reveal_ciphertext: null });

    const id = attemptId();
    expect((await session.put(id, 1)).json).toEqual({ stored_seq: 1 });
    expect((await session.put(id, 2, { submitted: true, ciphertext: ct(8) })).json).toEqual({ stored_seq: 2 });

    const pulled = await pull(session);
    expect(pulled.items).toEqual([{ attempt_id: id, seq: 2, submitted: true, ciphertext: ct(8), rev: expect.any(Number) }]);
    expect(pulled.cursor).toBe(String(pulled.items[0]!.rev));
    expect(await pull(session, pulled.cursor)).toEqual({ items: [], cursor: pulled.cursor });

    expect((await session.teacher("POST", "ack", { attempt_ids: [{ attempt_id: id, seq: 2 }] })).json).toEqual({ deleted: 1 });
    expect((await pull(session)).items).toEqual([]);

    const reveal = await session.teacher("POST", "reveal", { reveal_ciphertext: ct(12) });
    expect([reveal.status, reveal.json]).toEqual([200, {}]);
    const closed = await session.teacher("POST", "close");
    expect([closed.status, closed.json]).toEqual([200, { status: "closed" }]);
    expect((await session.read()).json).toEqual({ status: "closed", exam_ciphertext: CT, reveal_ciphertext: ct(12) });

    const removed = await session.teacher("DELETE", "");
    expect([removed.status, removed.text]).toEqual([204, ""]);
    await expectError(session.read(), 404, "not_found");
    await expectError(session.teacher("GET", "attempts?after=0"), 404, "not_found");
  });

  scenario("phiên quét: kind, đường dẫn /c và bắt buộc submitted", async (t) => {
    const session = await create(t, { kind: "scan" });
    expect(session.join_url_base).toBe(`${t.webUrl}/c`);
    expect((await session.read()).json).toEqual({ kind: "scan", status: "open", exam_ciphertext: CT, reveal_ciphertext: null });
    await expectError(session.put(attemptId(), 1), 400, "invalid_request");
    expect((await session.put(attemptId(), 1, { submitted: true })).status).toBe(200);
  });

  scenario("tạo phiên: thân sai thì 400, phương thức khác POST thì 404", async (t) => {
    const good = await createBody(t);
    const bad: unknown[] = [
      "not json",
      "[]",
      "null",
      { ...good, exam_ciphertext: undefined },
      { ...good, exam_ciphertext: "abc" },
      { ...good, exam_ciphertext: '{"q":1}' },
      { ...good, ends_at: "mai" },
      { ...good, ends_at: new Date((await t.now()) - 1000).toISOString() },
      { ...good, ends_at: new Date((await t.now()) + DAY_MS + 60_000).toISOString() },
      { ...good, kind: "x" },
    ];
    for (const body of bad) await expectError(call(t, "POST", "/v1/sessions", { body }), 400, "invalid_request");
    await expectError(call(t, "GET", "/v1/sessions"), 404, "not_found");
  });

  scenario("nộp bài: seq cũ không ghi đè, gửi lại được cả sau ack và sau khi đóng", async (t) => {
    const session = await create(t);
    const id = attemptId();
    await session.put(id, 5, { submitted: true, ciphertext: ct(8) });
    expect((await session.put(id, 4)).json).toEqual({ stored_seq: 5 });
    expect((await session.put(id, 5)).json).toEqual({ stored_seq: 5 });
    expect((await pull(session)).items.map((i) => [i.seq, i.ciphertext])).toEqual([[5, ct(8)]]);

    expect((await session.teacher("POST", "ack", { attempt_ids: [{ attempt_id: id, seq: 4 }] })).json).toEqual({ deleted: 0 });
    expect((await session.teacher("POST", "ack", { attempt_ids: [{ attempt_id: id, seq: 5 }] })).json).toEqual({ deleted: 1 });
    expect((await session.put(id, 5)).json).toEqual({ stored_seq: 5 });
    expect((await pull(session)).items).toEqual([]);

    await session.teacher("POST", "close");
    expect((await session.put(id, 5)).json).toEqual({ stored_seq: 5 });
    await expectError(session.put(id, 6), 409, "session_closed");
    await expectError(session.put(attemptId(), 1), 409, "session_closed");
  });

  scenario("ack không xoá bài chưa nộp", async (t) => {
    const session = await create(t);
    const id = attemptId();
    await session.put(id, 1);
    expect((await session.teacher("POST", "ack", { attempt_ids: [{ attempt_id: id, seq: 9 }] })).json).toEqual({ deleted: 0 });
    expect((await pull(session)).items).toHaveLength(1);
  });

  scenario("kéo bài: thứ tự theo lần đổi mới nhất, after tiếp đúng chỗ", async (t) => {
    const session = await create(t);
    const [a, b] = [attemptId(), attemptId()];
    await session.put(a, 1);
    await session.put(b, 1);
    const first = await pull(session);
    expect(first.items.map((i) => i.attempt_id)).toEqual([a, b]);
    await session.put(a, 2);
    const next = await pull(session, first.cursor);
    expect(next.items.map((i) => [i.attempt_id, i.seq])).toEqual([[a, 2]]);
    expect((await pull(session)).items.map((i) => i.attempt_id)).toEqual([b, a]);
  });

  scenario("nộp bài: thân và đường dẫn sai", async (t) => {
    const session = await create(t);
    const path = `${session.path}/attempts/${attemptId()}`;
    for (const body of [
      "x",
      { seq: -1, submitted: false, ciphertext: CT },
      { seq: 1.5, submitted: false, ciphertext: CT },
      { seq: "1", submitted: false, ciphertext: CT },
      { seq: 1, ciphertext: CT },
      { seq: 1, submitted: false, ciphertext: "a b c d " },
    ]) {
      await expectError(call(t, "PUT", path, { body }), 400, "invalid_request");
    }
    const body = { seq: 1, submitted: false, ciphertext: CT };
    await expectError(call(t, "PUT", `${session.path}/attempts/khong-phai-uuid`, { body }), 404, "not_found");
    await expectError(call(t, "POST", path, { body }), 404, "not_found");
    await expectError(call(t, "PUT", `${path}/thua`, { body }), 404, "not_found");
    await expectError(call(t, "PUT", `/v1/sessions/${"a".repeat(22)}/attempts/${attemptId()}`, { body }), 404, "not_found");
  });

  scenario("thao tác giáo viên: thiếu hoặc sai mã thì 401 trước khi đọc thân", async (t) => {
    const session = await create(t);
    const other = await create(t);
    const operations: [string, string][] = [
      ["GET", "/attempts?after=0"],
      ["GET", "/live"],
      ["POST", "/ack"],
      ["POST", "/reveal"],
      ["POST", "/close"],
      ["DELETE", ""],
    ];
    for (const [method, suffix] of operations) {
      for (const token of [undefined, "sai", other.teacher_token]) {
        const body = method === "POST" ? "khong phai json" : undefined;
        await expectError(call(t, method, `${session.path}${suffix}`, { token, body }), 401, "unauthorized");
      }
    }
    expect((await session.read()).status).toBe(200);
    await expectError(session.teacher("POST", "khac"), 404, "not_found");
    await expectError(call(t, "GET", "/v1/khac"), 404, "not_found");
    await expectError(call(t, "GET", `/v1/sessions/${"a".repeat(22)}`), 404, "not_found");
  });

  scenario("thân đúng giới hạn được nhận, thêm một byte thì 413", async (t) => {
    // Đệm khoảng trắng JSON cho đúng số byte.
    const sized = (body: unknown, bytes: number) => JSON.stringify(body).padEnd(bytes, " ");
    const quiz = await create(t);
    const scan = await create(t, { kind: "scan" });
    const exam = await createBody(t, { exam_ciphertext: ct(2 * KIB * KIB - 200) });
    const answer = { seq: 1, submitted: true, ciphertext: CT };
    const cases: [string, string, number, unknown, string?][] = [
      ["POST", "/v1/sessions", 2 * KIB * KIB, exam],
      ["PUT", `${quiz.path}/attempts/${attemptId()}`, 64 * KIB, answer],
      ["PUT", `${scan.path}/attempts/${attemptId()}`, 128 * KIB, answer],
      ["POST", `${quiz.path}/reveal`, 2 * KIB * KIB, { reveal_ciphertext: CT }, quiz.teacher_token],
      ["POST", `${quiz.path}/ack`, 64 * KIB, { attempt_ids: [] }, quiz.teacher_token],
    ];
    for (const [method, path, limit, body, token] of cases) {
      const exact = await call(t, method, path, { token, body: sized(body, limit) });
      expect([path, exact.status]).toEqual([path, 200]);
      await expectError(call(t, method, path, { token, body: sized(body, limit + 1) }), 413, "too_large");
    }
  });

  scenario("hai bản gửi đồng thời của một lượt giữ seq lớn nhất", async (t) => {
    const session = await create(t);
    for (let round = 0; round < 10; round++) {
      const id = attemptId();
      const results = await Promise.all([
        session.put(id, 6, { ciphertext: ct(8) }),
        session.put(id, 5, { ciphertext: ct(4) }),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const stored = (await pull(session)).items.find((i) => i.attempt_id === id);
      expect([stored?.seq, stored?.ciphertext]).toEqual([6, ct(8)]);
    }
  });

  scenario(
    "máy chủ không lưu mã giáo viên dạng gốc",
    async (t) => {
      const session = await create(t, { exam_ciphertext: ct(40) });
      await session.put(attemptId(), 1, { submitted: true });
      const stored = await t.dump();
      expect(stored).toContain(session.session_id);
      expect(stored).toContain(ct(40));
      expect(stored).not.toContain(session.teacher_token);
    },
    { needs: ["inspect"] },
  );
});
