import process from "node:process";
import { parseAllowedOrigins, parseStoredBytes, startRelay } from "./server.ts";

const { env } = process;
const storedBytes = parseStoredBytes(env.RELAY_MAX_STORED_BYTES);
const relay = await startRelay({
  database: env.RELAY_DB ?? "relay.sqlite",
  port: Number(env.PORT ?? 8787),
  host: env.HOST ?? "127.0.0.1",
  publicWebUrl: env.PUBLIC_WEB_URL,
  allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
  trustProxy: env.TRUST_PROXY === "1",
  limits: storedBytes === undefined ? {} : { storedBytes },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void relay.close().then(() => process.exit(0)));
}
