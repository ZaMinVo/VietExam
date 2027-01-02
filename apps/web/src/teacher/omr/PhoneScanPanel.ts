import { createElement as h, useMemo } from "react";
import { Alert, Button, Card, Input, Space, Tag } from "antd";
import { qrToSvgMarkup } from "../live/qr";
import { renderIcon } from "../icons";
import type { PhoneScanController } from "./usePhoneScanSession";

export interface PhoneScanPanelProps {
  bankId: string;
  examTitle?: string;
  disabled?: boolean;
  controller: PhoneScanController;
}

export function PhoneScanPanel(props: PhoneScanPanelProps) {
  const { bankId, examTitle, disabled, controller } = props;
  const {
    relayUrl,
    setRelayUrl,
    session,
    counts,
    streamStatus,
    receivedCount,
    rejectedCount,
    creating,
    pulling,
    closing,
    notice,
    error,
    startSession,
    pullNow,
    closeSession,
    deleteSession,
  } = controller;

  const qrSvgDataUrl = useMemo(() => {
    if (!session) return null;
    try {
      const svg = qrToSvgMarkup(session.joinLink, 4);
      return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    } catch {
      return null;
    }
  }, [session]);

  const handleCopyLink = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.joinLink);
    } catch {
      // Teacher can still copy from the readonly input.
    }
  };

  return h(
    "div",
    { "data-testid": "phone-scan-panel" },
    h(
      Card,
      {
        title: "Nhận ảnh từ điện thoại",
        size: "small",
      },
      h(
        Space,
        { direction: "vertical", size: 12, style: { width: "100%" } },
        error ? h(Alert, { type: "error", message: error, showIcon: true, icon: renderIcon("close-circle", { size: 16 }) }) : null,
        notice ? h(Alert, { type: "info", message: notice, showIcon: true, icon: renderIcon("info", { size: 16 }) }) : null,
        rejectedCount > 0
          ? h(
              "div",
              { "data-testid": "phone-scan-rejected-alert" },
              h(Alert, {
                type: "warning",
                showIcon: true,
                icon: renderIcon("warning", { size: 16 }),
                message: `Đã loại ${rejectedCount} bản mã không giải mã được`,
              }),
            )
          : null,

        !session
          ? h(
              Space,
              { direction: "vertical", size: 8, style: { width: "100%" } },
              h(
                "p",
                { className: "ve-omr-hint" },
                "Tạo mã QR tạm thời để điện thoại chụp phiếu và gửi ảnh đã khóa kín về máy này. Máy chủ không đọc được ảnh.",
              ),
              h(Input, {
                value: relayUrl,
                onChange: (e) => setRelayUrl(e.target.value),
                placeholder: "Địa chỉ máy chủ (vd: https://exam.example.com)",
                "aria-label": "Địa chỉ máy chủ cho phiên chụp phiếu",
                "data-testid": "phone-scan-relay-input",
                disabled: creating,
              }),
              h(
                Button,
                {
                  type: "primary",
                  loading: creating,
                  disabled: Boolean(disabled),
                  onClick: () => void startSession(bankId, examTitle),
                  "data-testid": "phone-scan-start-btn",
                  style: { minHeight: 44 },
                },
                "Tạo mã QR nhận ảnh",
              ),
            )
          : h(
              Space,
              { direction: "vertical", size: 12, style: { width: "100%" } },
              h(
                Space,
                { wrap: true, size: 8 },
                h(
                  Tag,
                  { color: session.status === "open" ? "green" : "default" },
                  session.status === "open" ? "Đang mở" : "Đã đóng",
                ),
                streamStatus === "connected" ? h(Tag, { color: "blue" }, "Đang lắng nghe") : null,
                h(Tag, null, `Đã nhận: ${receivedCount}`),
                h(Tag, null, `Trên máy chủ: ${counts.submitted}`),
              ),
              qrSvgDataUrl
                ? h(
                    "div",
                    { className: "live-qr-card" },
                    h("img", {
                      src: qrSvgDataUrl,
                      alt: "Mã QR chụp phiếu từ điện thoại",
                      className: "live-qr-img",
                      style: { width: 176, height: 176 },
                    }),
                  )
                : h("p", { className: "ve-omr-hint" }, "Liên kết quá dài để tạo mã QR"),
              h(
                "div",
                { "data-testid": "phone-scan-qr-warning" },
                h(Alert, {
                  type: "warning",
                  showIcon: true,
                  icon: renderIcon("warning", { size: 16 }),
                  message: "Không chiếu mã này cho học sinh xem",
                }),
              ),
              h(Input, {
                value: session.joinLink,
                readOnly: true,
                "aria-label": "Liên kết chụp phiếu trên điện thoại",
                "data-testid": "phone-scan-link-input",
              }),
              h(
                Space,
                { wrap: true },
                h(
                  Button,
                  {
                    onClick: () => void handleCopyLink(),
                    "data-testid": "phone-scan-copy-btn",
                  },
                  "Sao chép liên kết",
                ),
                h(
                  Button,
                  {
                    type: "primary",
                    loading: pulling,
                    onClick: () => void pullNow(),
                    "data-testid": "phone-scan-pull-btn",
                  },
                  "Kéo ảnh ngay",
                ),
                session.status === "open"
                  ? h(
                      Button,
                      {
                        loading: closing,
                        onClick: () => void closeSession(),
                        "data-testid": "phone-scan-close-btn",
                      },
                      "Đóng phiên",
                    )
                  : null,
                h(
                  Button,
                  {
                    danger: true,
                    loading: closing,
                    onClick: () => void deleteSession(),
                    "data-testid": "phone-scan-delete-btn",
                  },
                  "Xóa phiên",
                ),
              ),
            ),
      ),
    ),
  );
}
