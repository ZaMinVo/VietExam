import type { ThemeConfig } from "antd";

/**
 * Token giao diện VietExam — Khung "atlat" (thanh trên xanh đậm, nền biển nhạt, nhấn hổ phách).
 * Không tải font hay CSS ngoài để giữ khả năng chạy ngoại tuyến hoàn toàn.
 */
export const vietExamTheme: ThemeConfig = {
  token: {
    colorPrimary: "#0f4c6b",
    colorInfo: "#0f4c6b",
    colorSuccess: "#1d6136",
    colorWarning: "#9a3a10",
    colorError: "#991b1b",
    colorTextBase: "#12303f",
    colorTextSecondary: "#3f5a67",
    colorBgLayout: "#d8ebf3",
    colorBgContainer: "#ffffff",
    colorBorder: "#a9cbd9",
    colorBorderSecondary: "#dbe9ef",
    borderRadius: 6,
    borderRadiusLG: 8,
    borderRadiusSM: 4,
    fontSize: 15,
    fontFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  components: {
    Layout: {
      headerBg: "#0f4c6b",
      headerPadding: "0 28px",
      headerHeight: 58,
      bodyBg: "#d8ebf3",
      footerBg: "#d8ebf3",
      footerPadding: "14px 28px",
    },
    Menu: {
      itemBorderRadius: 4,
      itemMarginInline: 8,
      itemSelectedBg: "#c3e1ec",
      itemSelectedColor: "#0f4c6b",
      itemActiveBg: "#edf6f9",
      activeBarBorderWidth: 0,
    },
    Card: {
      borderRadiusLG: 8,
    },
  },
};
