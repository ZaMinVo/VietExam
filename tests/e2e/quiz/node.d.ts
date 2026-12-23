// Phần Node tối thiểu mà bộ kiểm thử tải dùng. @types/node chưa nằm trong danh sách thư viện đã duyệt (ADR 0001).
declare module "node:child_process" {
  export interface ChildProcess {
    pid?: number;
    exitCode: number | null;
    kill(signal?: "SIGTERM" | "SIGKILL"): boolean;
    once(event: "exit", listener: () => void): void;
  }
  export function spawn(command: string, args: string[], options: { env: Record<string, string>; stdio: "inherit" }): ChildProcess;
  export function execFileSync(command: string, args: string[], options: { encoding: "utf8" }): string;
}
declare module "node:fs" {
  export function readdirSync(path: string): string[];
  export function statSync(path: string, options: { throwIfNoEntry: false }): { size: number } | undefined;
}
declare module "node:net" {
  export function createServer(): {
    listen(port: number, host: string, ready: () => void): void;
    address(): { port: number } | string | null;
    close(done: () => void): void;
  };
}
declare module "node:url" {
  export function fileURLToPath(url: object): string;
}
