// Đích 3: ảnh Docker của relay hiện tại (apps/relay/Dockerfile), dùng trước khi phát hành (design D9).
// Chỉ đi qua HTTP nên không đổi hạn mức, không tua giờ, không đọc kho: các kịch bản đó bị bỏ qua.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { TargetDriver } from "./target.ts";

const WEB_URL = "http://web.example.test";
const ALLOWED_ORIGINS = [WEB_URL, "app://vietexam"] as const;
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const IMAGE = "vietexam-relay-contract";

const docker = async (...args: string[]) => (await promisify(execFile)("docker", args, { cwd: ROOT })).stdout.trim();
let built: Promise<string> | undefined;

export const dockerTarget: TargetDriver = {
  name: "docker",
  capabilities: new Set(),
  async start() {
    await (built ??= docker("build", "-q", "-f", "apps/relay/Dockerfile", "-t", IMAGE, "."));
    const id = await docker(
      "run", "-d", "--rm", "-p", "127.0.0.1::8787",
      "-e", `PUBLIC_WEB_URL=${WEB_URL}`, "-e", `ALLOWED_ORIGINS=${ALLOWED_ORIGINS.join(",")}`, IMAGE,
    );
    // Chỉ xóa đúng container vừa tạo.
    const close = async () => void (await docker("rm", "-f", id));
    const baseUrl = `http://${(await docker("port", id, "8787")).split("\n")[0]}`;
    const deadline = Date.now() + 30_000;
    while ((await fetch(`${baseUrl}/v1/khac`).then((r) => r.status, () => 0)) !== 404) {
      if (Date.now() > deadline) {
        await close();
        throw new Error("container relay không trả lời");
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const unsupported = async () => {
      throw new Error("đích docker không làm được việc này");
    };
    return {
      baseUrl,
      webUrl: WEB_URL,
      allowedOrigins: ALLOWED_ORIGINS,
      now: async () => Date.now(),
      advance: unsupported,
      sweep: unsupported,
      dump: unsupported,
      close,
    };
  },
};
