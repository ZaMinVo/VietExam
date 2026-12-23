import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function entitlements(name: string): string[] {
  const plist = readFileSync(new URL(`../build/${name}`, import.meta.url), "utf8");
  return Array.from(plist.matchAll(/<key>([^<]+)<\/key>/g), (match) => match[1] ?? "").sort();
}

describe("entitlements", () => {
  it("bản Mac App Store chỉ xin đúng các quyền đã duyệt", () => {
    expect(entitlements("entitlements.mas.plist")).toEqual([
      "com.apple.security.app-sandbox",
      "com.apple.security.device.camera",
      "com.apple.security.files.user-selected.read-write",
      "com.apple.security.network.client",
      "com.apple.security.print",
    ]);
    expect(entitlements("entitlements.mas.inherit.plist")).toEqual([
      "com.apple.security.app-sandbox",
      "com.apple.security.inherit",
    ]);
  });

  it("bản V-Launcher chỉ xin JIT và camera", () => {
    expect(entitlements("entitlements.mac.plist")).toEqual([
      "com.apple.security.cs.allow-jit",
      "com.apple.security.device.camera",
    ]);
  });
});
