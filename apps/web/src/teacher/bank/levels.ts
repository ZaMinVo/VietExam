import type { Level } from "@vietexam/core/schema";

export function formatLevelLabel(level?: Level): string {
  switch (level) {
    case "nhan_biet":
      return "Nhận biết";
    case "thong_hieu":
      return "Thông hiểu";
    case "van_dung":
      return "Vận dụng";
    default:
      return "Chưa gán";
  }
}
