import { describe, expect, it } from "vitest";
import { encodeQr, qrToSvgMarkup } from "../src/teacher/live/qr";

describe("QR encoder (Model 2, Byte mode, ECC L, v1–v8)", () => {
  it("tạo đúng kích thước ma trận và vùng định vị cho link tham gia ~95 byte", () => {
    const link = "https://exam.example.com/s/AbCdEfGhIjKlMnOpQrStUv#k=0123456789abcdefghijklmnopqrstuvwxyzABCDEFG";
    const qr = encodeQr(link);

    expect(qr.version).toBe(5);
    expect(qr.size).toBe(37);
    expect(qr.modules).toHaveLength(37);
    expect(qr.modules[0]).toHaveLength(37);

    // Góc trên-trái finder 7x7: viền đen và tâm 3x3 đen.
    expect(qr.modules[0]?.[0]).toBe(true);
    expect(qr.modules[0]?.[6]).toBe(true);
    expect(qr.modules[6]?.[0]).toBe(true);
    expect(qr.modules[6]?.[6]).toBe(true);
    expect(qr.modules[3]?.[3]).toBe(true);
    expect(qr.modules[1]?.[1]).toBe(false);

    // Timing pattern (hàng 6, cột 6) luân phiên đen-trắng.
    expect(qr.modules[6]?.[8]).toBe(true);
    expect(qr.modules[6]?.[9]).toBe(false);
    expect(qr.modules[8]?.[6]).toBe(true);
    expect(qr.modules[9]?.[6]).toBe(false);

    // Dark module cố định ở (4*v + 9, 8).
    expect(qr.modules[4 * qr.version + 9]?.[8]).toBe(true);
  });

  it("xuất SVG hợp lệ có quiet zone và các ô rect", () => {
    const svg = qrToSvgMarkup("http://127.0.0.1:4173/s/test#k=abc", 4);
    expect(svg.startsWith("<svg ")).toBe(true);
    // 34 byte -> QR version 3 (29x29) + quiet zone 4*2 = 37.
    expect(svg).toContain('viewBox="0 0 37 37"');
    expect(svg).toContain("<rect x=");
    expect(svg.endsWith("</svg>")).toBe(true);
  });

  it("từ chối chuỗi vượt quá giới hạn 192 byte", () => {
    expect(() => encodeQr("a".repeat(193))).toThrow(RangeError);
  });
});
