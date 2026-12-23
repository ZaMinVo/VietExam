import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Playwright dùng *.spec.ts; Vitest chỉ chạy *.test.ts.
    include: ["{packages,apps}/*/{src,test}/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
  },
});
