import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "vn.vietexam.app",
  appName: "VietExam",
  webDir: "../web/dist",
  // Chỉ ghi log cầu nối gốc ở bản debug.
  loggingBehavior: "debug",
};

export default config;
