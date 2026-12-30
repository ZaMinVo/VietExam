import { describe, expect, it } from "vitest";
import caddy from "../../../deploy/Caddyfile?raw";
import netlify from "../../../netlify.toml?raw";

function parseCaddyHeaders(source: string): Record<string, string> {
  const blockMatch = /\{\$RELAY_DOMAIN\}\s*\{[\s\S]*?header\s*\{([\s\S]*?)\}/.exec(source);
  if (!blockMatch?.[1]) {
    throw new Error("Không tìm thấy khối header trong deploy/Caddyfile");
  }
  const headers: Record<string, string> = {};
  for (const rawLine of blockMatch[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z0-9-]+)\s+"([^"]*)"$/.exec(line);
    if (match?.[1] && match[2] !== undefined) {
      headers[match[1]] = match[2];
    }
  }
  return headers;
}

function parseNetlifyRootHeaders(source: string): Record<string, string> {
  const blockMatch = /\[\[headers\]\]\s*\n\s*for\s*=\s*"\/\*"\s*\n\s*\[headers\.values\]([\s\S]*?)(?=\n\[|\s*$)/.exec(
    source,
  );
  if (!blockMatch?.[1]) {
    throw new Error("Không tìm thấy khối [[headers]] cho /* trong netlify.toml");
  }
  const headers: Record<string, string> = {};
  for (const rawLine of blockMatch[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z0-9-]+)\s*=\s*"([^"]*)"$/.exec(line);
    if (match?.[1] && match[2] !== undefined) {
      headers[match[1]] = match[2];
    }
  }
  return headers;
}

describe("netlify.toml (design D8)", () => {
  it("header cho /* khớp nguyên văn với deploy/Caddyfile", () => {
    const caddyHeaders = parseCaddyHeaders(caddy);
    const netlifyHeaders = parseNetlifyRootHeaders(netlify);
    expect(netlifyHeaders).toEqual(caddyHeaders);
    expect(netlifyHeaders["Permissions-Policy"]).toBe("camera=(self), microphone=(), geolocation=()");
  });

  it("tắt Pretty URLs", () => {
    expect(netlify).toMatch(/\[build\.processing\.html\]\s*\n\s*pretty_urls\s*=\s*false/);
  });

  it("giữ 404 cho /assets/* và /icons/* thiếu, và fallback /* về /index.html 200", () => {
    expect(netlify).toMatch(/from\s*=\s*"\/assets\/\*"[\s\S]*?status\s*=\s*404/);
    expect(netlify).toMatch(/from\s*=\s*"\/icons\/\*"[\s\S]*?status\s*=\s*404/);
    expect(netlify).toMatch(/from\s*=\s*"\/\*"[\s\S]*?to\s*=\s*"\/index\.html"[\s\S]*?status\s*=\s*200/);
  });
});
