// Minimal Node types used by apps/web/e2e and playwright.config.ts.
// @types/node is not in the approved library list (ADR 0001).
declare const process: {
  env: Record<string, string | undefined>;
};

interface Buffer extends Uint8Array {
  readonly byteLength: number;
}
declare const Buffer: {
  from(data: string, encoding?: "utf8"): Buffer;
  from(data: Uint8Array): Buffer;
};

declare module "node:crypto" {
  export function randomUUID(): string;
}
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string): void;
}
declare module "node:fs/promises" {
  export function readFile(path: string, encoding: "utf8"): Promise<string>;
  export function readFile(path: string): Promise<Buffer>;
}
declare module "node:url" {
  export function fileURLToPath(url: URL | string): string;
}
