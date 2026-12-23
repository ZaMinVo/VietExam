import { execFileSync } from "node:child_process";
import { join } from "node:path";

// Info.plist mặc định của Electron khai quyền mà VietExam không dùng và mở ATS cho mọi địa chỉ.
const UNUSED_KEYS = [
  "NSAppTransportSecurity",
  "NSAudioCaptureUsageDescription",
  "NSBluetoothAlwaysUsageDescription",
  "NSBluetoothPeripheralUsageDescription",
  "NSMicrophoneUsageDescription",
];

export default async function afterPack(context) {
  if (context.electronPlatformName !== "darwin" && context.electronPlatformName !== "mas") return;
  const app = `${context.packager.appInfo.productFilename}.app`;
  const plist = join(context.appOutDir, app, "Contents", "Info.plist");
  for (const key of UNUSED_KEYS) {
    try {
      execFileSync("plutil", ["-remove", key, plist], { stdio: "pipe" });
    } catch (error) {
      // Khóa có thể không còn ở bản Electron khác.
      if (!String(error.stdout).includes("No value to remove")) throw error;
    }
  }
}
