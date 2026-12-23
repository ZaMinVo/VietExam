import type { ThemeConfig } from "antd";

/**
 * Token giao diện VietExam cho không gian giáo viên (khớp bảng màu sẵn có trong styles.css).
 * Không tải font hay CSS ngoài để giữ khả năng chạy ngoại tuyến hoàn toàn.
 */
export const vietExamTheme: ThemeConfig = {
  token: {
    colorPrimary: "#1d4e6f",
    colorInfo: "#175cd3",
    colorSuccess: "#067647",
    colorWarning: "#b54708",
    colorError: "#b42318",
    colorTextBase: "#1b2430",
    colorBgLayout: "#f5f4ef",
    colorBgContainer: "#ffffff",
    colorBorder: "#dfdcd3",
    colorBorderSecondary: "#e8e5dc",
    borderRadius: 10,
    borderRadiusSM: 6,
    fontSize: 15,
    fontFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  components: {
    Layout: {
      headerBg: "#ffffff",
      headerPadding: "0 20px",
      headerHeight: 64,
      siderBg: "#ffffff",
      bodyBg: "#f5f4ef",
      footerBg: "#f5f4ef",
      footerPadding: "16px 24px",
    },
    Menu: {
      itemBorderRadius: 8,
      itemMarginInline: 8,
      itemSelectedBg: "#e8f1f7",
      itemSelectedColor: "#1d4e6f",
      itemActiveBg: "#f0f5f8",
      activeBarBorderWidth: 0,
    },
  },
};
