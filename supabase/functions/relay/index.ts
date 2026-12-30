// Điểm vào trên Supabase (Deno). Chỉ đọc biến môi trường của ta: ba biến bắt buộc, và RELAY_DB_CA khi database ở xa.
import postgres from "postgres";
import { STATEMENTS, type Db } from "./db.ts";
import { openSql } from "./db-tls.ts";
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const required = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`thiếu biến môi trường ${name}`);
  return value;
};

// prepare: false vì pooler chạy theo giao dịch. onnotice rỗng để thư viện không tự ghi nhật ký.
const sql = openSql(postgres, required("RELAY_DB_URL"), Deno.env.get("RELAY_DB_CA"), {
  prepare: false,
  max: 3,
  idle_timeout: 20,
  connect_timeout: 10,
  onnotice: () => {},
});

const db: Db = async (name, ...args) => {
  const [row] = await sql.unsafe(STATEMENTS[name], args as never[]);
  return (row as unknown as { out: Record<string, unknown> }).out;
};

Deno.serve(createHandler({ db, secret: required("RELAY_GATEWAY_SECRET"), publicWebUrl: required("PUBLIC_WEB_URL") }));
