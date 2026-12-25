import { describe, expect, it } from "vitest";
import { computeNextPhoneScanCursor } from "./usePhoneScanSession";

describe("computeNextPhoneScanCursor", () => {
  it("tiến tới responseCursor khi cả lô đều thành công", () => {
    expect(
      computeNextPhoneScanCursor({
        currentCursor: "10",
        responseCursor: "25",
        allItemsHaveRev: true,
        outcomes: [
          { rev: 12, ackable: true },
          { rev: 25, ackable: true },
        ],
        hasUnsavedItem: false,
        ackFailed: false,
      }),
    ).toBe("25");
  });

  it("chỉ tiến tới rev của phiếu cuối trong đoạn liên tiếp (hỗ trợ rev cách quãng)", () => {
    expect(
      computeNextPhoneScanCursor({
        currentCursor: "0",
        responseCursor: "11",
        allItemsHaveRev: true,
        outcomes: [
          { rev: 2, ackable: true },
          { rev: 7, ackable: false },
          { rev: 11, ackable: true },
        ],
        hasUnsavedItem: true,
        ackFailed: false,
      }),
    ).toBe("2");
  });

  it("giữ nguyên cursor khi phiếu đầu tiên lỗi", () => {
    expect(
      computeNextPhoneScanCursor({
        currentCursor: "4",
        responseCursor: "12",
        allItemsHaveRev: true,
        outcomes: [
          { rev: 5, ackable: false },
          { rev: 9, ackable: true },
          { rev: 12, ackable: true },
        ],
        hasUnsavedItem: true,
        ackFailed: false,
      }),
    ).toBe("4");
  });

  it("giữ nguyên cursor khi mất mạng lúc ack", () => {
    expect(
      computeNextPhoneScanCursor({
        currentCursor: "4",
        responseCursor: "12",
        allItemsHaveRev: true,
        outcomes: [
          { rev: 5, ackable: true },
          { rev: 9, ackable: true },
        ],
        hasUnsavedItem: false,
        ackFailed: true,
      }),
    ).toBe("4");
  });

  it("giữ hành vi cũ khi relay không trả rev", () => {
    expect(
      computeNextPhoneScanCursor({
        currentCursor: "",
        responseCursor: "3",
        allItemsHaveRev: false,
        outcomes: [
          { rev: undefined, ackable: true },
          { rev: undefined, ackable: false },
          { rev: undefined, ackable: true },
        ],
        hasUnsavedItem: true,
        ackFailed: false,
      }),
    ).toBe("");
  });
});
