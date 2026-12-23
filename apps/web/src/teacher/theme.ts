import type { ThemeConfig } from "antd";

/**
 * Token giao diện VietExam — Hướng 3 "Giáo dục thân thiện" (nền kem ấm, nhấn xanh ngọc + hổ phách).
 * Không tải font hay CSS ngoài để giữ khả năng chạy ngoại tuyến hoàn toàn.
 */
export const vietExamTheme: ThemeConfig = {
  token: {
    colorPrimary: "#0f766e",
    colorInfo: "#0f766e",
    colorSuccess: "#065f46",
    colorWarning: "#b45309",
    colorError: "#991b1b",
    colorTextBase: "#1f2933",
    colorTextSecondary: "#52606d",
    colorBgLayout: "#faf6f0",
    colorBgContainer: "#ffffff",
    colorBorder: "#e7e0d6",
    colorBorderSecondary: "#efe9df",
    borderRadius: 10,
    borderRadiusLG: 16,
    borderRadiusSM: 8,
    fontSize: 15,
    fontFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  components: {
    Layout: {
      headerBg: "#ffffff",
      headerPadding: "0 28px",
      headerHeight: 60,
      bodyBg: "#faf6f0",
      footerBg: "#faf6f0",
      footerPadding: "14px 28px",
    },
    Menu: {
      itemBorderRadius: 8,
      itemMarginInline: 8,
      itemSelectedBg: "#e6f5f3",
      itemSelectedColor: "#0f766e",
      itemActiveBg: "#f0fdfa",
      activeBarBorderWidth: 0,
    },
    Card: {
      borderRadiusLG: 16,
    },
  },
};
