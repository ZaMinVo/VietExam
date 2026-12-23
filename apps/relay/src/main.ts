import process from "node:process";
import { startRelay } from "./server.ts";

const { env } = process;
const relay = await startRelay({
  database: env.RELAY_DB ?? "relay.sqlite",
  port: Number(env.PORT ?? 8787),
  host: env.HOST ?? "127.0.0.1",
  publicWebUrl: env.PUBLIC_WEB_URL,
  allowedOrigins: env.ALLOWED_ORIGINS?.split(",").map((o) => o.trim()).filter(Boolean),
  trustProxy: env.TRUST_PROXY === "1",
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void relay.close().then(() => process.exit(0)));
}
