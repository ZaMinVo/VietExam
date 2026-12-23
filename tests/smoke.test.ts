import { expect, test } from "vitest";

// Test giữ chỗ để CI có thứ chạy; xóa khi các gói đã có test thật.
test("bộ chạy test hoạt động", () => {
  expect(1 + 1).toBe(2);
});
