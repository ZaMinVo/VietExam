// Kiểu thật của "vite" tham chiếu @types/node (có mặt vì desktop cài Electron), làm setInterval trong
// relay đổi kiểu khi e2e của web import relay. E2e chỉ dùng build() để đóng gói một tệp thành script.
interface Output {
  output: { type: "chunk" | "asset"; code: string }[];
}
export function build(config: {
  configFile: false;
  logLevel: "silent";
  build: { write: false; minify?: boolean; lib: { entry: string; formats: "iife"[]; name: string } };
}): Promise<Output | Output[]>;
