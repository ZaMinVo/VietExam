import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64 } from "../src/scanner/imageCompress";
import {
  isScannerLocation,
  MAX_SCAN_PAYLOAD_BYTES,
  measureScanBodyBytes,
  parseScannerLink,
} from "../src/scanner/relayScannerClient";

describe("scanner route and link parsing", () => {
  it("recognizes /c/<session_id> routes only", () => {
    expect(isScannerLocation("/c/abc123")).toBe(true);
    expect(isScannerLocation("/c/AbCdEfGhIjKlMnOpQrStUv/")).toBe(true);
    expect(isScannerLocation("/s/abc123")).toBe(false);
    expect(isScannerLocation("/c/")).toBe(false);
    expect(isScannerLocation("/")).toBe(false);
    expect(isScannerLocation("/c/a/b")).toBe(false);
  });

  it("parses session id and hash key while ignoring ?relay= override", () => {
    const parsed = parseScannerLink(
      "https://exam.example.com/c/AbCdEfGhIjKlMnOpQrStUv?relay=https://evil.test#k=myKey_123",
    );
    expect(parsed).toEqual({
      sessionId: "AbCdEfGhIjKlMnOpQrStUv",
      key: "myKey_123",
      relayBase: "https://exam.example.com",
    });
  });

  it("returns null when #k= is missing or path is invalid", () => {
    expect(parseScannerLink("https://exam.example.com/c/abc123")).toBeNull();
    expect(parseScannerLink("https://exam.example.com/c/abc123#k=")).toBeNull();
    expect(parseScannerLink("https://exam.example.com/s/abc123#k=abc")).toBeNull();
    expect(parseScannerLink("not-a-url")).toBeNull();
  });

  it("round-trips base64 byte encoding", () => {
    const raw = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    const encoded = bytesToBase64(raw);
    expect(Array.from(base64ToBytes(encoded))).toEqual(Array.from(raw));
  });

  it("measures JSON payload size against MAX_SCAN_PAYLOAD_BYTES (128 KB)", () => {
    expect(MAX_SCAN_PAYLOAD_BYTES).toBe(128 * 1024);
    const size = measureScanBodyBytes({ seq: 1, submitted: true, ciphertext: "abc" });
    expect(size).toBe(new TextEncoder().encode(JSON.stringify({ seq: 1, submitted: true, ciphertext: "abc" })).byteLength);
  });
});
