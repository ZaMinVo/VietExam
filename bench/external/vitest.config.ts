import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["bench/external/**/*.bench.ts"], disableConsoleIntercept: true } });
