import { _electron as electron, expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const electronPath = createRequire(import.meta.url)("electron") as string;
const appDir = fileURLToPath(new URL("..", import.meta.url));

// eslint-disable-next-line no-empty-pattern -- Playwright bắt buộc destructuring fixture ở tham số đầu.
test("bản chạy thử không tự kiểm; menu Trợ giúp kiểm bản mới và mở đúng trang", async ({}, testInfo) => {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir, `--user-data-dir=${testInfo.outputPath("profile")}`],
  });
  try {
    await app.firstWindow();
    // Phản hồi giả: không gọi GitHub, không hiện hộp thoại thật, không mở trình duyệt.
    await app.evaluate(({ net, dialog, shell }) => {
      const seen = { urls: [] as string[], messages: [] as string[], opened: [] as string[] };
      Object.assign(globalThis, { seen });
      const realFetch = net.fetch.bind(net);
      net.fetch = async (input, init) => {
        // App đọc tệp giao diện của chính nó cũng qua net.fetch: chỉ giả lời gọi mạng.
        if (!(input as string).startsWith("http")) return realFetch(input, init);
        seen.urls.push(input as string);
        const release = { tag_name: "v99.0.0", draft: false, assets: ["dmg", "exe", "AppImage"].map((e) => ({ name: `a.${e}` })) };
        return new Response(JSON.stringify([release]));
      };
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const options = args.at(-1) as { message: string; buttons: string[] };
        seen.messages.push(options.buttons.join("|"));
        return { response: 0, checkboxChecked: false };
      }) as typeof dialog.showMessageBox;
      shell.openExternal = async (url) => {
        seen.opened.push(url);
      };
    });
    const read = () => app.evaluate(() => (globalThis as unknown as { seen: Record<string, string[]> }).seen);
    expect((await read()).urls).toEqual([]);

    await app.evaluate(({ Menu }) => {
      const help = Menu.getApplicationMenu()?.items.find((item) => item.label === "Trợ giúp");
      const item = help?.submenu?.items.find((entry) => entry.label === "Kiểm tra bản mới…");
      if (!item) throw new Error("thiếu mục kiểm bản mới");
      (item.click as () => void)();
    });
    await expect.poll(async () => (await read()).opened).toEqual(["https://github.com/ZaMinVo/VietExam/releases/tag/v99.0.0"]);
    expect((await read()).urls).toEqual(["https://api.github.com/repos/ZaMinVo/VietExam/releases?per_page=20"]);
    expect((await read()).messages).toEqual(["Mở trang tải|Để sau"]);
  } finally {
    await app.close();
  }
});
