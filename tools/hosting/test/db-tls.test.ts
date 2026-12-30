import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { openSql } from "../../../supabase/functions/relay/db-tls.ts";

const BODY = "QUJD".repeat(30);
const PEM = `-----BEGIN CERTIFICATE-----\n${BODY.slice(0, 64)}\n${BODY.slice(64)}\n-----END CERTIFICATE-----\n`;
const REMOTE = "postgres://relay_fn.ref:secretpw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres";
// Dùng đúng bộ đọc chuỗi nối của thư viện; postgres() chưa mở kết nối nào cho tới truy vấn đầu.
const ssl = (url: string, ca?: string) => openSql(postgres, url, ca, {}).options.ssl as unknown;
const error = (url: string, ca?: string) => {
  try {
    ssl(url, ca);
  } catch (e) {
    return (e as Error).message;
  }
  return "không báo lỗi";
};

describe("TLS tới cơ sở dữ liệu", () => {
  it.each(["db", "localhost", "127.0.0.1", "[::1]", "host.docker.internal"])("tại máy (%s) không cần CA", (host) => {
    expect(ssl(`postgres://relay_fn:pw@${host}:5432/postgres`)).toBe(false);
    expect(ssl(`postgres://relay_fn:pw@${host}:5432/postgres`, "")).toBe(false);
  });

  it("từ xa có CA: kiểm chứng chỉ bằng CA đó", () => {
    expect(ssl(REMOTE, PEM)).toEqual({ ca: PEM, rejectUnauthorized: true });
  });

  it.each(["?sslmode=disable", "?sslmode=require", "?ssl=false"])("từ xa có CA: tham số %s trong URL không hạ được mức kiểm", (query) => {
    expect(ssl(REMOTE + query, PEM)).toEqual({ ca: PEM, rejectUnauthorized: true });
  });

  it.each([
    ["mất xuống dòng", PEM.replaceAll("\n", " ")],
    ["xuống dòng viết thành \\n", PEM.replaceAll("\n", "\\n")],
    ["xuống dòng kiểu Windows", PEM.replaceAll("\n", "\r\n")],
  ])("CA dán vào bị %s vẫn đọc được", (_, pasted) => {
    expect(ssl(REMOTE, pasted)).toEqual({ ca: PEM, rejectUnauthorized: true });
  });

  it("CA nhiều chứng chỉ được giữ đủ", () => {
    expect(ssl(REMOTE, PEM + PEM)).toEqual({ ca: PEM + PEM, rejectUnauthorized: true });
  });

  it.each([
    REMOTE,
    REMOTE + "?sslmode=require",
    "postgres://u:secretpw@db.example.com/postgres",
    "postgres://u:secretpw@db,db.example.com/postgres",
    "postgres://u:secretpw@localhost/postgres?host=db.example.com",
  ])("từ xa thiếu CA thì báo lỗi, không nối trần: %s", (url) => {
    const message = error(url);
    expect(message).toContain("thiếu biến môi trường RELAY_DB_CA");
    expect(message).not.toContain("secretpw");
  });

  it.each(["không phải chứng chỉ", "-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----"])("CA sai dạng thì báo lỗi: %j", (ca) => {
    expect(error(REMOTE, ca)).toContain("RELAY_DB_CA không phải chứng chỉ PEM");
    expect(error("postgres://relay_fn:pw@db:5432/postgres", ca)).toContain("RELAY_DB_CA không phải chứng chỉ PEM");
  });
});
