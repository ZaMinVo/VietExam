/** Nguồn relay chạy tại máy (http), chỉ dành cho dev và e2e. */
const LOCAL_RELAY_SOURCES = " http://127.0.0.1:* http://localhost:*";

/** Bỏ nguồn loopback khỏi CSP của `index.html` ở bản build. Lỗi ngay nếu CSP đổi mà chỗ này không theo. */
export function stripLocalRelaySources(html: string): string {
  if (!html.includes(LOCAL_RELAY_SOURCES)) throw new Error("index.html: không thấy nguồn relay tại máy trong CSP");
  return html.replace(LOCAL_RELAY_SOURCES, "");
}
