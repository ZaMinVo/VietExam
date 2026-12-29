import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Playwright dùng *.spec.ts; Vitest chỉ chạy *.test.ts.
    include: ["{packages,apps}/*/{src,test}/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
    // Đo độ phủ của test Vitest, không tính e2e Playwright. Chưa đặt ngưỡng chặn.
    // `npm run coverage` bỏ ba bài đo tốc độ có ngưỡng sát (hai bài "readSheet speed", một bài tìm 5.000 câu dưới
    // 100 ms): bộ đo làm chậm quá ngưỡng; `npm test` vẫn chạy cả ba.
    coverage: {
      provider: "v8",
      // Liệt kê mã nguồn để file chưa có test nào vẫn được tính. Ngoài danh sách là file cấu hình,
      // script đóng gói, e2e và bench: không chạy trong sản phẩm.
      // Riêng apps/web/public/sw.js có chạy nhưng bộ đo v8 báo 0 dòng nên chưa tính được.
      include: ["{packages,apps}/*/src/**/*.{ts,tsx,js,mjs,cjs}", "apps/web/csp.ts"],
      // Khai báo kiểu không có mã chạy; file test không phải mã nguồn.
      exclude: ["**/*.d.ts", "**/*.test.{ts,tsx}"],
      reporter: ["text", "json-summary"],
      reportOnFailure: true,
    },
  },
});
