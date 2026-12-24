import { describe, expect, it } from "vitest";
import { stripLocalRelaySources } from "../csp.ts";
import index from "../index.html?raw";

const connectSrc = (html: string) => /connect-src ([^;"]*)/.exec(html)?.[1];

describe("CSP của bản build", () => {
  it("chỉ còn 'self' và https: trong connect-src", () => {
    expect(connectSrc(index)).toContain("http://127.0.0.1:*");
    expect(connectSrc(stripLocalRelaySources(index))).toBe("'self' https:");
  });

  it("dừng build khi không còn khớp", () => {
    expect(() => stripLocalRelaySources("<html></html>")).toThrow();
  });
});
