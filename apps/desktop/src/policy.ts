/** Chính sách an toàn của vỏ desktop: thuần TypeScript, không import Electron để test được. */
import { extname, isAbsolute, join, relative } from "node:path";

export const APP_SCHEME = "app";
export const APP_HOST = "vietexam";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

// connect-src https: vì địa chỉ relay do giáo viên nhập lúc chạy.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  // Ant Design chèn thẻ <style> lúc chạy.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "manifest-src 'self'",
  "worker-src 'self'",
  "connect-src 'self' https:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function isAppUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${APP_SCHEME}:` && parsed.host === APP_HOST;
  } catch {
    return false;
  }
}

/** Chỉ https và mailto được chuyển cho trình duyệt hệ thống. */
export function isExternalUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "mailto:";
  } catch {
    return false;
  }
}

/** Đổi URL app:// thành tệp nằm trong `root`; trả null nếu URL lạ hoặc thoát ra ngoài. */
export function resolveAppFile(root: string, url: string): string | null {
  if (!isAppUrl(url)) return null;
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  if (pathname.includes("\0")) return null;
  // Đường dẫn không có đuôi là route của ứng dụng một trang.
  const file = join(root, extname(pathname) ? pathname : "index.html");
  const inside = relative(root, file);
  return inside.startsWith("..") || isAbsolute(inside) ? null : file;
}

/** Quyền trình duyệt được cấp: camera (không micro) và ghi clipboard, chỉ cho chính ứng dụng. */
export function isPermissionAllowed(permission: string, url: string, mediaTypes: readonly string[] = []): boolean {
  if (!isAppUrl(url)) return false;
  if (permission === "clipboard-sanitized-write") return true;
  return permission === "media" && mediaTypes.length > 0 && mediaTypes.every((type) => type === "video");
}

/**
 * Cờ mở cổng gỡ lỗi (CDP, Node inspector). Fuses không chặn `--remote-debugging-*`, nên bản đóng gói
 * phải tự thoát: ai gắn được vào cổng đó sẽ đọc được dữ liệu lớp.
 */
export const DEBUG_SWITCHES = [
  "remote-debugging-port",
  "remote-debugging-pipe",
  "inspect",
  "inspect-brk",
  "inspect-brk-node",
  "inspect-port",
  "inspect-publish-uid",
] as const;

/** Chỉ áp cho bản đóng gói: bản dev và e2e (Playwright) cần các cờ này. */
export function refusesToStart(isPackaged: boolean, hasSwitch: (name: string) => boolean): boolean {
  return isPackaged && DEBUG_SWITCHES.some((name) => hasSwitch(name));
}
