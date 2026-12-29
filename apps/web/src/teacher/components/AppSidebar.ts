import { createElement as h, type ReactNode } from "react";

export interface AppSidebarProps {
  /** Dạng hiển thị: cột trái 276px (>=992px) hoặc thanh gập trên nội dung (768–991px). */
  compact: boolean;
  /** Thanh chọn/quản lý kho câu hỏi (.ve-bank-bar). */
  bankBar: ReactNode;
  /** Tên kho đang mở, hiển thị ngay trên tiêu đề khối gập ở màn 768–991px. */
  activeBankName?: string;
  /** Vùng điều hướng mục con ("Mục con của …"). Luôn hiển thị ở cả desktop và 768–991px. */
  subNav: ReactNode;
  /** Chỗ dành cho bộ lọc / chú giải riêng của từng màn ở các đợt sau. */
  children?: ReactNode;
}

/**
 * Cột trái của khung atlat.
 * - Từ 992px: cột 276px cố định bên trái (chọn kho, mục con, nội dung riêng).
 * - Từ 768–991px: mục con luôn hiện ngay trên nội dung; phần kho/lọc gập vào khối "Lọc và chú giải".
 */
export function AppSidebar(props: AppSidebarProps) {
  if (props.compact) {
    const bankLabel = props.activeBankName?.trim();
    return h(
      "div",
      { className: "ve-sidebar ve-sidebar-compact" },
      h("div", { className: "ve-sidebar-compact-nav" }, props.subNav),
      h(
        "details",
        { className: "ve-sidebar-collapse" },
        h(
          "summary",
          { className: "ve-sidebar-collapse-summary" },
          h("span", { className: "ve-sidebar-collapse-label" }, "Lọc và chú giải"),
          bankLabel
            ? h(
                "span",
                {
                  className: "ve-sidebar-collapse-bank",
                  title: bankLabel,
                },
                `Kho: ${bankLabel}`,
              )
            : null,
        ),
        h(
          "div",
          { className: "ve-sidebar-collapse-body" },
          props.bankBar,
          props.children ?? null,
        ),
      ),
    );
  }

  return h(
    "aside",
    { className: "ve-sidebar", "aria-label": "Kho và mục con" },
    h("div", { className: "ve-sidebar-section" }, props.bankBar),
    h("div", { className: "ve-sidebar-section ve-sidebar-nav-section" }, props.subNav),
    props.children
      ? h("div", { className: "ve-sidebar-section" }, props.children)
      : null,
  );
}
