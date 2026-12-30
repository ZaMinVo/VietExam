// Các hàm SQL mà Edge Function được gọi. Vai trò relay_fn chỉ có EXECUTE trên đúng những hàm này.
// Ép kiểu qua ::text để thư viện không tự đổi giá trị trước khi gửi.
export const STATEMENTS = {
  admit: "select relay.admit($1::text, $2::boolean, $3::text, $4::text, $5::text, $6::text, $7::text) as out",
  create_session: "select relay.create_session($1::text, $2::text, $3::text, $4::text::timestamptz, $5::text) as out",
  put_attempt: "select relay.put_attempt($1::text, $2::text, $3::text::bigint, $4::boolean, $5::text) as out",
  read_session: "select relay.read_session($1::text) as out",
  list_attempts: "select relay.list_attempts($1::text, $2::text, $3::text::bigint) as out",
  ack_attempts: "select relay.ack_attempts($1::text, $2::text, $3::text::jsonb) as out",
  set_reveal: "select relay.set_reveal($1::text, $2::text, $3::text) as out",
  close_session: "select relay.close_session($1::text, $2::text) as out",
  delete_session: "select relay.delete_session($1::text, $2::text) as out",
  live: "select relay.live($1::text, $2::text, $3::text::uuid) as out",
  end_live: "select relay.end_live($1::text, $2::text::uuid) as out",
} as const;

export type FunctionName = keyof typeof STATEMENTS;
/** Mọi hàm trả jsonb: `{"error": mã}` hoặc thân của `/v1`. */
export type Db = (name: FunctionName, ...args: unknown[]) => Promise<Record<string, unknown>>;
