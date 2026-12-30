import { describe, expect, it } from "vitest";
import { signedHeaders, verify } from "../../../supabase/functions/relay/signature.ts";

const SECRET = "s".repeat(32);
const NOW = 1_800_000_000_000;
const request = { method: "PUT", path: "/v1/sessions/abc/attempts/x", ip: "a".repeat(64), segment: "" };
const headers = async (at = NOW) => new Headers(await signedHeaders(SECRET, at, request));

describe("chữ ký cổng", () => {
  it("chữ ký đúng, chưa quá 60 giây thì trả lại đúng nội dung đã ký", async () => {
    expect(await verify(SECRET, NOW + 60_000, await headers())).toEqual(request);
  });
  it("quá 60 giây, hoặc đề ngày tương lai quá 60 giây, thì từ chối", async () => {
    expect(await verify(SECRET, NOW + 60_001, await headers())).toBeNull();
    expect(await verify(SECRET, NOW - 60_001, await headers())).toBeNull();
  });
  it("sai khóa thì từ chối", async () => {
    expect(await verify("t".repeat(32), NOW, await headers())).toBeNull();
  });
  it.each([
    ["x-relay-method", "DELETE"],
    ["x-relay-path", "/v1/sessions/abd"],
    ["x-relay-ip", "b".repeat(64)],
    ["x-relay-segment", "3"],
    ["x-relay-timestamp", String(NOW + 1)],
    ["x-relay-signature", "0".repeat(64)],
  ])("đổi %s sau khi ký thì từ chối", async (name, value) => {
    const h = await headers();
    h.set(name, value);
    expect(await verify(SECRET, NOW, h)).toBeNull();
  });
  it("thiếu một header thì từ chối", async () => {
    for (const name of (await headers()).keys()) {
      if (name === "x-relay-segment") continue;
      const h = await headers();
      h.delete(name);
      expect(await verify(SECRET, NOW, h)).toBeNull();
    }
  });
});
