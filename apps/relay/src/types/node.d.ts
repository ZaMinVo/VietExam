// The small part of Node the relay uses. @types/node is not in the approved library list (ADR 0001).
declare module "node:sqlite" {
  type Value = string | number | null;
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      run: (...values: Value[]) => { changes: number | bigint };
      get: (...values: Value[]) => unknown;
      all: (...values: Value[]) => unknown[];
    };
    close(): void;
  }
}
declare module "node:crypto" {
  export function randomBytes(size: number): { toString: (encoding: "base64url") => string };
  export function createHash(algorithm: "sha256"): { update: (data: string) => { digest: (encoding: "hex") => string } };
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}
declare module "node:timers" {
  export function setInterval(run: () => void, ms: number): { unref: () => void };
  export function clearInterval(timer: object): void;
}
declare module "node:util" {
  export class TextDecoder {
    constructor(label: string, options: { fatal: boolean });
    decode(bytes: Uint8Array, options?: { stream: boolean }): string;
  }
  export class TextEncoder {
    encode(text: string): Uint8Array;
  }
}
declare module "node:http" {
  export interface IncomingMessage {
    method?: string;
    url?: string;
    headers: Record<string, string | string[] | undefined>;
    socket: { remoteAddress?: string };
    on(event: "data", listener: (chunk: Uint8Array) => void): void;
    on(event: "end" | "error" | "close", listener: () => void): void;
  }
  export interface ServerResponse {
    headersSent: boolean;
    writableLength: number;
    setHeader(name: string, value: string): void;
    writeHead(status: number, headers?: Record<string, string>): void;
    write(chunk: string): boolean;
    end(chunk?: string): void;
    destroy(): void;
    on(event: "close", listener: () => void): void;
  }
  export interface Server {
    requestTimeout: number;
    headersTimeout: number;
    maxConnections: number;
    listen(port: number, host: string, ready: () => void): void;
    once(event: "error", listener: (error: Error) => void): void;
    address(): { port: number } | string | null;
    close(done: () => void): void;
    closeAllConnections(): void;
  }
  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Server;
}
declare module "node:process" {
  const process: {
    env: Record<string, string | undefined>;
    exit(code: number): never;
    once(signal: "SIGINT" | "SIGTERM", listener: () => void): void;
  };
  export default process;
}
// Tests only.
declare module "node:fs" {
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
}
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
