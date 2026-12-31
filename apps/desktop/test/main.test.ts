// Phần nối kiểm bản mới trong main.ts. Electron và bộ kiểm đều giả nên không có lời gọi mạng nào.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  isPackaged: true,
  windows: 0,
  menu: [] as { role?: string; label?: string; submenu?: { label?: string; click?: () => void }[] }[],
  checker: { checkOnStart: vi.fn(async () => {}), checkNow: vi.fn(async () => {}) },
  create: vi.fn(),
}));

vi.mock("../src/updateCheck.js", async (original) => ({
  ...(await original<object>()),
  createUpdateChecker: fake.create,
}));

vi.mock("electron", () => ({
  app: {
    get isPackaged() {
      return fake.isPackaged;
    },
    commandLine: { hasSwitch: () => false },
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    getVersion: () => "0.1.0",
    getPath: () => "/khong-dung-toi",
    on: () => {},
    quit: () => {},
    exit: () => {},
  },
  BrowserWindow: class {
    static getAllWindows = () => [];
    constructor() {
      fake.windows += 1;
    }
    loadURL = async () => {};
  },
  Menu: {
    buildFromTemplate: (template: typeof fake.menu) => template,
    setApplicationMenu: (template: typeof fake.menu) => {
      fake.menu = template;
    },
  },
  protocol: { registerSchemesAsPrivileged: () => {}, handle: () => {} },
  session: {
    defaultSession: {
      setPermissionRequestHandler: () => {},
      setPermissionCheckHandler: () => {},
      setSpellCheckerEnabled: () => {},
    },
  },
  dialog: {},
  net: {},
  shell: {},
}));

async function start({ isPackaged = true, mas = false } = {}) {
  fake.isPackaged = isPackaged;
  Object.defineProperty(process, "mas", { value: mas, configurable: true });
  await import("../src/main.js");
  await vi.waitFor(() => expect(fake.windows).toBe(1));
}

const helpMenu = () => fake.menu.find((item) => item.role === "help");

beforeEach(() => {
  vi.resetModules();
  fake.windows = 0;
  fake.menu = [];
  fake.create.mockReset().mockReturnValue(fake.checker);
  fake.checker.checkOnStart.mockClear();
  fake.checker.checkNow.mockClear();
});

afterEach(() => {
  Reflect.deleteProperty(process, "mas");
});

describe("main.ts nối kiểm bản mới", () => {
  it("bản đóng gói tự kiểm một lần khi mở và có mục kiểm trong menu", async () => {
    await start();
    expect(fake.checker.checkOnStart).toHaveBeenCalledTimes(1);
    expect(fake.checker.checkNow).not.toHaveBeenCalled();
    helpMenu()?.submenu?.[0]?.click?.();
    expect(fake.checker.checkNow).toHaveBeenCalledTimes(1);
  });

  it("bản chạy thử không tự kiểm khi mở", async () => {
    await start({ isPackaged: false });
    expect(helpMenu()).toBeDefined();
    expect(fake.checker.checkOnStart).not.toHaveBeenCalled();
  });

  it("bản Mac App Store không tạo bộ kiểm và không có mục menu", async () => {
    await start({ mas: true });
    expect(fake.create).not.toHaveBeenCalled();
    expect(fake.checker.checkOnStart).not.toHaveBeenCalled();
    expect(helpMenu()).toBeUndefined();
  });
});
