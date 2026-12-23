import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const INDEX = fileURLToPath(new URL("../dist/index.html", import.meta.url));
const SW = fileURLToPath(new URL("../dist/sw.js", import.meta.url));
const CACHE = /vietexam-teacher-shell-[\w]+/;

test("bản triển khai mới tới được người dùng cũ, và vẫn chạy offline", async ({ page, context }) => {
  const index = readFileSync(INDEX, "utf8");
  const sw = readFileSync(SW, "utf8");
  const oldCache = sw.match(CACHE)![0];
  const cacheNames = () => page.evaluate(() => caches.keys());
  const title = "VietExam bản mới";
  const heading = page.getByRole("heading", { name: "Nhập tệp đề thi" });

  try {
    await page.goto("/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // trang giờ do service worker phục vụ
    expect(oldCache).not.toContain("__BUILD_ID__");
    expect(await cacheNames()).toEqual([oldCache]);

    // Triển khai bản mới: index.html đổi, sw.js mang tên cache mới.
    writeFileSync(INDEX, index.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`));
    writeFileSync(SW, sw.replace(oldCache, "vietexam-teacher-shell-nextbuild"));

    await page.reload();
    await expect(page).toHaveTitle(title); // ngay lần tải đầu, không chờ worker mới

    // Worker mới phải chờ người dùng xác nhận (không skipWaiting vô điều kiện).
    const updateBanner = page.getByTestId("sw-update-banner");
    await expect(updateBanner).toBeVisible();
    expect(await cacheNames()).toContain(oldCache);

    await Promise.all([
      page.waitForEvent("load"),
      updateBanner.getByRole("button", { name: "Tải lại" }).click(),
    ]);
    await expect.poll(cacheNames).toEqual(["vietexam-teacher-shell-nextbuild"]);

    await context.setOffline(true);
    await page.reload();
    await expect(page).toHaveTitle(title);
    await expect(heading).toBeVisible();
  } finally {
    writeFileSync(INDEX, index);
    writeFileSync(SW, sw);
  }
});
