// TLS tới Postgres. Trong Edge Runtime, `sslmode=require` không nối được với CA riêng của Supabase,
// còn không đặt gì thì nối trần. Nên: máy chủ ở xa bắt buộc có CA và luôn kiểm chứng chỉ.

/** Tên máy chỉ có khi chạy tại máy hoặc CI (xem tools/hosting/serve-local.sh). */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "db", "host.docker.internal"]);
const CERTIFICATE = /-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+?)-----END CERTIFICATE-----/g;

/** Dán vào ô một dòng dễ mất xuống dòng, nên ghép lại PEM từ phần base64. */
function certificates(value: string): string {
  const pem = [...value.replaceAll("\\n", "\n").matchAll(CERTIFICATE)]
    .map((match) => match[1]!.replace(/\s/g, ""))
    .filter(Boolean)
    .map((body) => `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`)
    .join("");
  if (!pem) throw new Error("biến RELAY_DB_CA không phải chứng chỉ PEM");
  return pem;
}

/**
 * Tạo client Postgres. `connect` là `postgres()`: nó chưa mở kết nối cho tới truy vấn đầu, nên client thăm dò
 * cho đúng danh sách máy chủ mà thư viện sẽ nối (kể cả `?host=` hay nhiều máy trong URL).
 * Thông báo lỗi không được chứa chuỗi nối.
 */
export function openSql<T extends { options: { host: string[] } }, O extends object>(
  connect: (url: string, options: O) => T,
  url: string,
  ca: string | undefined,
  base: O,
): T {
  if (ca) return connect(url, { ...base, ssl: { ca: certificates(ca), rejectUnauthorized: true } });
  const sql = connect(url, base);
  if (!sql.options.host.every((host) => LOCAL_HOSTS.has(host))) {
    throw new Error("thiếu biến môi trường RELAY_DB_CA: máy chủ cơ sở dữ liệu ở xa phải nối TLS có kiểm chứng chỉ");
  }
  return sql;
}
