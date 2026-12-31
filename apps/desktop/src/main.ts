import { app, BrowserWindow, dialog, Menu, net, protocol, session, shell } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  APP_ORIGIN,
  APP_SCHEME,
  CONTENT_SECURITY_POLICY,
  isAppUrl,
  isExternalUrl,
  isPermissionAllowed,
  refusesToStart,
  resolveAppFile,
} from "./policy.js";
import { createUpdateChecker, UPDATE_TEXT } from "./updateCheck.js";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, app.isPackaged ? "../web" : "../../web/dist");

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function serveWebApp(): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppFile(webRoot, request.url);
    if (!file) return new Response(null, { status: 404 });
    try {
      const response = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(response.headers);
      headers.set("content-security-policy", CONTENT_SECURITY_POLICY);
      headers.set("x-content-type-options", "nosniff");
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function restrictPermissions(): void {
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const mediaTypes = "mediaTypes" in details ? details.mediaTypes : undefined;
    callback(isPermissionAllowed(permission, details.requestingUrl, mediaTypes));
  });
  defaultSession.setPermissionCheckHandler((_contents, permission, origin, details) =>
    isPermissionAllowed(permission, origin, details.mediaType ? [details.mediaType] : []),
  );
  // Trình kiểm tra chính tả tải từ điển từ máy chủ ngoài trên Windows/Linux.
  defaultSession.setSpellCheckerEnabled(false);
}

function openOutside(url: string): void {
  if (isExternalUrl(url)) void shell.openExternal(url);
}

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openOutside(url);
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
});

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 832,
    minWidth: 390,
    minHeight: 600,
    title: "VietExam",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      webviewTag: false,
    },
  });
  void window.loadURL(`${APP_ORIGIN}/`);
}

function updateChecker() {
  return createUpdateChecker({
    currentVersion: app.getVersion(),
    platform: process.platform,
    stateFile: join(app.getPath("userData"), "update-check.json"),
    now: Date.now,
    fetch: (url, init) => net.fetch(url, init),
    showMessage: (message) => {
      const options = { type: "info" as const, ...message };
      const [window] = BrowserWindow.getAllWindows();
      return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
    },
    openExternal: (url) => shell.openExternal(url),
  });
}

if (refusesToStart(app.isPackaged, (name) => app.commandLine.hasSwitch(name))) {
  app.exit(1);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  void app.whenReady().then(() => {
    serveWebApp();
    restrictPermissions();
    // Bản Mac App Store cập nhật qua store nên không tự kiểm và không có mục menu.
    const updates = process.mas ? null : updateChecker();
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
        { role: "fileMenu" },
        { role: "editMenu" },
        { label: "View", submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" }] },
        { role: "windowMenu" },
        ...(updates
          ? [{ role: "help" as const, label: UPDATE_TEXT.helpMenu, submenu: [{ label: UPDATE_TEXT.checkItem, click: () => void updates.checkNow() }] }]
          : []),
      ]),
    );
    createWindow();
    if (app.isPackaged) void updates?.checkOnStart();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
