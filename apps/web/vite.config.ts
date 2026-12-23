import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

/**
 * Names the service worker cache after the build, so each deploy installs a new worker.
 * index.html lists the hashed assets, so hashing it covers them.
 */
function serviceWorkerBuildId(): Plugin {
  let outDir = "";
  return {
    name: "sw-build-id",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const path = join(outDir, "sw.js");
      const source = readFileSync(path, "utf8");
      if (!source.includes("`${CACHE_PREFIX}__BUILD_ID__`")) throw new Error("sw.js: missing __BUILD_ID__");
      const id = createHash("sha256")
        .update(readFileSync(join(outDir, "index.html")))
        .update(source)
        .digest("hex")
        .slice(0, 12);
      writeFileSync(path, source.replace("`${CACHE_PREFIX}__BUILD_ID__`", `"vietexam-teacher-shell-${id}"`));
    },
  };
}

export default defineConfig({
  plugins: [serviceWorkerBuildId()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
});
