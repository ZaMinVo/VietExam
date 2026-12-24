import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { stripLocalRelaySources } from "./csp.ts";

/**
 * Names the service worker cache after the build, so each deploy installs a new worker.
 * Also lists all emitted /assets/*.js|css (including Web Worker chunks) for offline precache.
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
      if (!source.includes("const EXTRA_PRECACHE_URLS = [];")) {
        throw new Error("sw.js: missing EXTRA_PRECACHE_URLS");
      }
      const assetsDir = join(outDir, "assets");
      const extraAssets = existsSync(assetsDir)
        ? readdirSync(assetsDir)
            .filter((name) => (name.endsWith(".js") || name.endsWith(".css")) && !name.endsWith(".map"))
            .sort()
            .map((name) => `/assets/${name}`)
        : [];
      const id = createHash("sha256")
        .update(readFileSync(join(outDir, "index.html")))
        .update(source)
        .update(extraAssets.join("\n"))
        .digest("hex")
        .slice(0, 12);
      const patched = source
        .replace("const EXTRA_PRECACHE_URLS = [];", `const EXTRA_PRECACHE_URLS = ${JSON.stringify(extraAssets)};`)
        .replace("`${CACHE_PREFIX}__BUILD_ID__`", `"vietexam-teacher-shell-${id}"`);
      writeFileSync(path, patched);
    },
  };
}

/**
 * Bản build không cho gọi http tới máy này. E2E cần relay tại máy nên đặt VIETEXAM_LOCAL_RELAY=1;
 * `vite dev` giữ nguyên CSP.
 */
function productionCsp(): Plugin {
  return {
    name: "production-csp",
    apply: "build",
    transformIndexHtml: (html) =>
      process.env.VIETEXAM_LOCAL_RELAY === "1" ? html : stripLocalRelaySources(html),
  };
}

export default defineConfig({
  plugins: [productionCsp(), serviceWorkerBuildId()],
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
