import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";

/** IndexedDB chỉ có trong trình duyệt: máy không có Chromium của Playwright thì bỏ qua nhóm này. */
export const HAS_CHROMIUM = existsSync(chromium.executablePath());
// CI đặt REQUIRE_CHROMIUM: thiếu Chromium thì đỏ, không được lặng lẽ bỏ qua.
if (!HAS_CHROMIUM && process.env.REQUIRE_CHROMIUM) {
  throw new Error("REQUIRE_CHROMIUM đã đặt nhưng chưa cài Chromium của Playwright");
}
const ORIGIN = "https://vietexam.test/";

export async function startBrowser(): Promise<{ openPage: () => Promise<Page>; close: () => Promise<void> }> {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: { entry: fileURLToPath(new URL("./entry.ts", import.meta.url)), formats: ["iife"], name: "veEntry" },
    },
  });
  const output = (Array.isArray(result) ? result[0]! : result) as { output: { code?: string }[] };
  const code = output.output[0]!.code!;
  const browser: Browser = await chromium.launch();
  return {
    // Mỗi trang một context riêng nên IndexedDB luôn bắt đầu rỗng.
    openPage: async () => {
      const page = await (await browser.newContext()).newPage();
      await page.route("**/*", (route) =>
        route.request().url() === ORIGIN
          ? route.fulfill({ contentType: "text/html", body: "<!doctype html><meta charset=utf-8>" })
          : route.fulfill({ contentType: "text/javascript", body: code }),
      );
      const load = async () => {
        await page.addScriptTag({ url: `${ORIGIN}bundle.js` });
      };
      await page.goto(ORIGIN);
      await load();
      page.on("load", () => void load().catch(() => {}));
      return page;
    },
    close: () => browser.close(),
  };
}
