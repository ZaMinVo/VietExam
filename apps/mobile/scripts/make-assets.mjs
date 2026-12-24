/** Dựng AppIcon, splash iOS và icon desktop từ icon của web. Chạy: node apps/mobile/scripts/make-assets.mjs */
/* global URL, document */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const dataUrl = (path) => `data:image/svg+xml;base64,${readFileSync(at(path)).toString("base64")}`;
const assets = "apps/mobile/ios/App/App/Assets.xcassets";

const browser = await chromium.launch();
const page = await browser.newPage();

async function render(size, html, targets, transparent = false) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;width:100%;height:100%}img{display:block}</style>${html}`);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  for (const target of targets) await page.screenshot({ path: at(target), omitBackground: transparent });
}

// App Store không nhận icon có kênh alpha: dùng bản maskable (nền kín).
await render(1024, `<img width="1024" height="1024" src="${dataUrl("apps/web/public/icons/icon-maskable.svg")}">`, [
  `${assets}/AppIcon.appiconset/AppIcon-512@2x.png`,
]);
await render(
  2732,
  `<body style="background:#f5f4ef;display:grid;place-items:center"><img width="512" height="512" style="border-radius:112px" src="${dataUrl("apps/web/public/icons/icon-maskable.svg")}">`,
  ["", "-1", "-2"].map((suffix) => `${assets}/Splash.imageset/splash-2732x2732${suffix}.png`),
);
await render(1024, `<img width="1024" height="1024" src="${dataUrl("apps/web/public/icons/icon.svg")}">`, ["apps/desktop/build/icon.png"], true);
await browser.close();
