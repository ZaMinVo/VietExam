import { createElement as h, type ReactElement } from "react";

export type IconName =
  | "upload"
  | "shuffle"
  | "timer"
  | "chart"
  | "check"
  | "warning"
  | "search"
  | "edit"
  | "download"
  | "print"
  | "menu"
  | "medal"
  | "chevron-down"
  | "chevron-right"
  | "close"
  | "info"
  | "check-circle"
  | "close-circle";

export interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Bộ 12 icon SVG inline tự vẽ cho VietExam (lưới 24×24, nét bo tròn, không thêm gói ngoài).
 */
export function renderIcon(name: IconName, props: IconProps = {}): ReactElement {
  const size = props.size ?? 20;
  const strokeWidth = 1.8;
  const baseProps = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: props.className,
    "aria-hidden": true,
  };

  switch (name) {
    case "upload":
      return h(
        "svg",
        baseProps,
        h("path", { d: "M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" }),
        h("polyline", { points: "14 2 14 7 19 7" }),
        h("polyline", { points: "9.5 14 12 11.5 14.5 14" }),
        h("line", { x1: "12", y1: "11.5", x2: "12", y2: "17.5" }),
      );
    case "shuffle":
      return h(
        "svg",
        baseProps,
        h("polyline", { points: "16 3 21 3 21 8" }),
        h("path", { d: "M4 20 21 3" }),
        h("polyline", { points: "21 16 21 21 16 21" }),
        h("path", { d: "M15 15 21 21" }),
        h("path", { d: "M4 4l5 5" }),
      );
    case "timer":
      return h(
        "svg",
        baseProps,
        h("line", { x1: "10", y1: "2", x2: "14", y2: "2" }),
        h("line", { x1: "12", y1: "14", x2: "15", y2: "11" }),
        h("circle", { cx: "12", cy: "14", r: "7.5" }),
      );
    case "chart":
      return h(
        "svg",
        baseProps,
        h("path", { d: "M4 20h16" }),
        h("rect", { x: "6", y: "12", width: "3", height: "5", rx: "0.8" }),
        h("rect", { x: "10.5", y: "6.5", width: "3", height: "10.5", rx: "0.8" }),
        h("rect", { x: "15", y: "10", width: "3", height: "7", rx: "0.8" }),
      );
    case "check":
      return h("svg", baseProps, h("polyline", { points: "20 6 9 17 4 12" }));
    case "warning":
      return h(
        "svg",
        baseProps,
        h("path", { d: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }),
        h("line", { x1: "12", y1: "9", x2: "12", y2: "13" }),
        h("line", { x1: "12", y1: "17", x2: "12.01", y2: "17" }),
      );
    case "search":
      return h(
        "svg",
        baseProps,
        h("circle", { cx: "11", cy: "11", r: "7.5" }),
        h("line", { x1: "20.5", y1: "20.5", x2: "16.5", y2: "16.5" }),
      );
    case "edit":
      return h(
        "svg",
        baseProps,
        h("path", { d: "M12 20h9" }),
        h("path", { d: "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" }),
      );
    case "download":
      return h(
        "svg",
        baseProps,
        h("path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }),
        h("polyline", { points: "7 10 12 15 17 10" }),
        h("line", { x1: "12", y1: "15", x2: "12", y2: "3" }),
      );
    case "print":
      return h(
        "svg",
        baseProps,
        h("polyline", { points: "6 9 6 2 18 2 18 9" }),
        h("path", { d: "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" }),
        h("rect", { x: "6", y: "14", width: "12", height: "8", rx: "1" }),
      );
    case "menu":
      return h(
        "svg",
        baseProps,
        h("line", { x1: "4", y1: "7", x2: "20", y2: "7" }),
        h("line", { x1: "4", y1: "12", x2: "20", y2: "12" }),
        h("line", { x1: "4", y1: "17", x2: "20", y2: "17" }),
      );
    case "medal":
      return h(
        "svg",
        baseProps,
        h("circle", { cx: "12", cy: "9", r: "6" }),
        h("path", { d: "M9 14.5 7.5 22l4.5-2.5L16.5 22 15 14.5" }),
        h("polyline", { points: "9.5 9 11.2 10.7 14.5 7.5" }),
      );
    case "chevron-down":
      return h("svg", baseProps, h("polyline", { points: "6 9 12 15 18 9" }));
    case "chevron-right":
      return h("svg", baseProps, h("polyline", { points: "9 18 15 12 9 6" }));
    case "close":
      return h(
        "svg",
        baseProps,
        h("line", { x1: "18", y1: "6", x2: "6", y2: "18" }),
        h("line", { x1: "6", y1: "6", x2: "18", y2: "18" }),
      );
    case "info":
      return h(
        "svg",
        baseProps,
        h("circle", { cx: "12", cy: "12", r: "9" }),
        h("line", { x1: "12", y1: "16", x2: "12", y2: "12" }),
        h("line", { x1: "12", y1: "8", x2: "12.01", y2: "8" }),
      );
    case "check-circle":
      return h(
        "svg",
        baseProps,
        h("circle", { cx: "12", cy: "12", r: "9" }),
        h("polyline", { points: "8.5 12 11 14.5 15.5 9.5" }),
      );
    case "close-circle":
      return h(
        "svg",
        baseProps,
        h("circle", { cx: "12", cy: "12", r: "9" }),
        h("line", { x1: "15", y1: "9", x2: "9", y2: "15" }),
        h("line", { x1: "9", y1: "9", x2: "15", y2: "15" }),
      );
  }
}
