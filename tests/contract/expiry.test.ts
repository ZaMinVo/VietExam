// Giờ làm và hạn 24 giờ (task 2.3). Cần tua đồng hồ máy chủ.
import { describe, expect } from "vitest";
import { CT, DAY_MS, attemptId, call, create, createBody, ct, expectError } from "./client.ts";
import { driver, scenario } from "./target.ts";

const HOUR = 60 * 60 * 1000;

describe(`hợp đồng /v1 [${driver.name}]: hết giờ và hết hạn`, () => {
  scenario(
    "quá ends_at: closed, không nhận bài mới, giáo viên vẫn thao tác",
    async (t) => {
      const session = await create(t);
      const id = attemptId();
      await session.put(id, 1);
      await t.advance(HOUR);
      expect((await session.read()).json).toMatchObject({ status: "closed" });
      await expectError(session.put(id, 2), 409, "session_closed");
      expect((await session.put(id, 1)).status).toBe(200);
      expect((await session.teacher("GET", "attempts")).status).toBe(200);
    },
    { needs: ["clock"] },
  );

  scenario(
    "đúng expires_at thì 404 cho mọi thao tác, kể cả trước khi dọn",
    async (t) => {
      const session = await create(t);
      await t.advance(Date.parse(session.expires_at) - (await t.now()));
      await expectError(session.read(), 404, "not_found");
      await expectError(session.put(attemptId(), 1), 404, "not_found");
      await expectError(session.teacher("GET", "attempts"), 404, "not_found");
      await expectError(session.teacher("DELETE", ""), 404, "not_found");
    },
    { needs: ["clock"] },
  );

  scenario(
    "lượt dọn xoá phiên, bài và seen",
    async (t) => {
      const session = await create(t, { exam_ciphertext: ct(40) });
      const id = attemptId();
      await session.put(id, 1, { ciphertext: ct(44) });
      await t.advance(DAY_MS);
      await t.sweep();
      const stored = await t.dump();
      for (const gone of [session.session_id, id, ct(40), ct(44)]) expect(stored).not.toContain(gone);
    },
    { needs: ["clock", "inspect"] },
  );

  scenario(
    "hết hạn giải phóng dung lượng",
    async (t) => {
      await create(t);
      await expectError(call(t, "POST", "/v1/sessions", { body: await createBody(t) }), 507, "storage_full");
      await t.advance(DAY_MS);
      await t.sweep();
      await create(t);
    },
    { needs: ["clock"], limits: { storedBytes: CT.length } },
  );
});
