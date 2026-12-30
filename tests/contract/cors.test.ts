// CORS và header chung (task 2.3; spec relay-api "Dạng phản hồi và CORS").
import { describe, expect } from "vitest";
import { call, create } from "./client.ts";
import { driver, scenario } from "./target.ts";

const common = (headers: Headers) => ({
  cache: headers.get("cache-control"),
  sniff: headers.get("x-content-type-options"),
  vary: headers.get("vary")?.toLowerCase(),
});

describe(`hợp đồng /v1 [${driver.name}]: CORS và header`, () => {
  scenario("mọi phản hồi, cả lỗi, có header chung", async (t) => {
    const session = await create(t);
    const responses = [
      await session.read(),
      await call(t, "GET", "/v1/khac"),
      await call(t, "POST", `${session.path}/close`),
      await call(t, "OPTIONS", session.path),
      await session.teacher("DELETE", ""),
    ];
    for (const res of responses) {
      expect([res.status, common(res.headers)]).toEqual([res.status, { cache: "no-store", sniff: "nosniff", vary: "origin" }]);
    }
  });

  scenario("preflight từ origin được phép: 204 và đủ header", async (t) => {
    expect(t.allowedOrigins).toContain("app://vietexam");
    for (const origin of t.allowedOrigins) {
      const res = await call(t, "OPTIONS", "/v1/sessions", {
        headers: { origin, "access-control-request-method": "POST" },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT, DELETE");
      expect(res.headers.get("access-control-allow-headers")).toBe("authorization, content-type");
      expect(res.headers.get("access-control-max-age")).toBe("600");
    }
  });

  scenario("phản hồi lỗi cho origin được phép vẫn đọc được từ trình duyệt", async (t) => {
    const origin = t.allowedOrigins[0]!;
    const res = await call(t, "GET", "/v1/khac", { headers: { origin } });
    expect([res.status, res.headers.get("access-control-allow-origin")]).toEqual([404, origin]);
  });

  scenario("origin ngoài danh sách hoặc gần giống không được cấp", async (t) => {
    const allowed = t.allowedOrigins[0]!;
    for (const origin of [`${allowed}:81`, `${allowed}.evil.test`, "http://evil.test", "null", "app://vietexam2"]) {
      for (const method of ["OPTIONS", "GET"]) {
        const res = await call(t, method, "/v1/sessions", { headers: { origin } });
        expect([origin, res.headers.get("access-control-allow-origin")]).toEqual([origin, null]);
      }
    }
  });
});
