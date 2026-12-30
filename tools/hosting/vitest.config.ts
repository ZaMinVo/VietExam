import { defineConfig } from "vitest/config";

// Test của phần máy chủ Supabase. Chạy: npx vitest run --root tools/hosting
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
