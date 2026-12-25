import { describe, expect, it } from "vitest";
import {
  assertSameOriginJoinUrl,
  validateJpegBytesAndDimensions,
} from "../src/teacher/omr/imageValidation";

function makeMinimalJpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0 (16 bytes total)
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, // SOF0
    0x00, 0x0b, // length 11
    0x08, // precision
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
}

describe("P2 điểm 4: assertSameOriginJoinUrl", () => {
  it("chấp nhận join_url_base cùng origin với relayBase", () => {
    expect(assertSameOriginJoinUrl("https://relay.example.com/c/", "https://relay.example.com")).toBe(
      "https://relay.example.com/c",
    );
  });

  it("từ chối join_url_base khác origin hoặc scheme", () => {
    expect(() =>
      assertSameOriginJoinUrl("https://evil.example.com/c", "https://relay.example.com"),
    ).toThrow(/khác địa chỉ relay/);
    expect(() =>
      assertSameOriginJoinUrl("http://relay.example.com/c", "https://relay.example.com"),
    ).toThrow(/khác địa chỉ relay/);
  });

  it("từ chối URL không hợp lệ", () => {
    expect(() => assertSameOriginJoinUrl("not-a-url", "https://relay.example.com")).toThrow(
      /không hợp lệ/,
    );
  });
});

describe("P2 điểm 5: validateJpegBytesAndDimensions", () => {
  it("đọc đúng kích thước ảnh JPEG hợp lệ ≤ 4000 px", () => {
    expect(validateJpegBytesAndDimensions(makeMinimalJpegHeader(1200, 1600))).toEqual({
      width: 1200,
      height: 1600,
    });
    expect(validateJpegBytesAndDimensions(makeMinimalJpegHeader(4000, 4000))).toEqual({
      width: 4000,
      height: 4000,
    });
  });

  it("từ chối PNG giả mạo nhãn JPEG", () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(() => validateJpegBytesAndDimensions(pngBytes)).toThrow(/JPEG/);
  });

  it("từ chối ảnh JPEG vượt 4000 px mỗi chiều (bom pixel)", () => {
    expect(() => validateJpegBytesAndDimensions(makeMinimalJpegHeader(4001, 1000))).toThrow(
      /4001×1000 px/,
    );
    expect(() => validateJpegBytesAndDimensions(makeMinimalJpegHeader(1000, 12000))).toThrow(
      /1000×12000 px/,
    );
  });

  it("từ chối ảnh JPEG thiếu SOF header", () => {
    const noSof = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    expect(() => validateJpegBytesAndDimensions(noSof)).toThrow(/header/);
  });
});
