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
    colorBgLayout: "#f3f6f8",
    colorBgContainer: "#ffffff",
    colorBorder: "#6e8795",
    colorBorderSecondary: "#d4dfe5",
    borderRadius: 8,
    borderRadiusLG: 12,
    borderRadiusSM: 8,
    motionEaseInOut: "cubic-bezier(0.22, 1, 0.36, 1)",
    motionEaseOut: "cubic-bezier(0.22, 1, 0.36, 1)",
    motionEaseInOutCirc: "cubic-bezier(0.22, 1, 0.36, 1)",
    motionEaseInBack: "cubic-bezier(0.22, 1, 0.36, 1)",
    motionEaseOutBack: "cubic-bezier(0.22, 1, 0.36, 1)",
    motionEaseOutCirc: "cubic-bezier(0.22, 1, 0.36, 1)",
    motionEaseOutQuint: "cubic-bezier(0.22, 1, 0.36, 1)",
    fontSize: 15,
    fontFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  components: {
    Layout: {
      headerBg: "#0f4c6b",
      headerPadding: "0 24px",
      headerHeight: 60,
      bodyBg: "#f3f6f8",
      footerBg: "#f3f6f8",
      footerPadding: "16px 24px",
    },
    Menu: {
      itemBorderRadius: 8,
      itemMarginInline: 8,
      itemSelectedBg: "#e6eff4",
      itemSelectedColor: "#0f4c6b",
      itemActiveBg: "#f3f6f8",
      activeBarBorderWidth: 0,
    },
    Card: {
      borderRadiusLG: 12,
    },
    Button: {
      paddingInline: 17,
      paddingInlineSM: 9,
    },
    Input: {
      paddingInline: 13,
    },
    InputNumber: {
      paddingInline: 13,
    },
  },
};
