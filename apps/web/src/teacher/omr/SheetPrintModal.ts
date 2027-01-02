import { createElement as h, useMemo, useState } from "react";
import { Alert, Button, InputNumber, Modal, Space } from "antd";
import { MAX_SHEET_QUESTIONS } from "@vietexam/core/omr/layout";
import { buildPrintableSheetHtml, renderSheetSvg } from "./sheetSvg";
import { renderIcon } from "../icons";

export interface SheetPrintModalProps {
  open: boolean;
  defaultQuestionCount: number;
  onClose: () => void;
}

function downloadText(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function SheetPrintModal(props: SheetPrintModalProps) {
  const initialCount = Math.max(1, Math.min(MAX_SHEET_QUESTIONS, props.defaultQuestionCount || 40));
  const [questionCount, setQuestionCount] = useState<number>(initialCount);
  const [printError, setPrintError] = useState<string | null>(null);

  const svgMarkup = useMemo(() => renderSheetSvg(questionCount), [questionCount]);

  const handleOpenPrint = () => {
    setPrintError(null);
    const html = buildPrintableSheetHtml(questionCount);
    const existing = document.getElementById("ve-omr-print-iframe");
    if (existing) existing.remove();

    const iframe = document.createElement("iframe");
    iframe.id = "ve-omr-print-iframe";
    iframe.title = "In phiếu trả lời A4";
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.opacity = "0";
    iframe.style.pointerEvents = "none";

    let printed = false;
    let pollTimer: number | null = null;
    const isSheetReady = (): boolean => {
      const doc = iframe.contentDocument;
      return Boolean(doc?.querySelector('[data-testid="printable-omr-sheet"] svg circle'));
    };

    const executePrint = () => {
      if (printed || !iframe.isConnected) return;
      const win = iframe.contentWindow;
      const doc = iframe.contentDocument;
      if (!win || !doc || !isSheetReady()) {
        setPrintError("Chưa nạp xong nội dung phiếu để in. Hãy thử lại hoặc tải tệp HTML bên cạnh.");
        return;
      }
      printed = true;
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
      try {
        win.focus();
        win.print();
      } catch {
        setPrintError("Không mở được hộp thoại in. Hãy tải tệp HTML bên cạnh rồi mở để in.");
      }
    };

    const waitAndPrint = (attemptsLeft: number) => {
      if (printed || !iframe.isConnected) return;
      if (isSheetReady()) {
        const win = iframe.contentWindow;
        const doc = iframe.contentDocument;
        const raf = win?.requestAnimationFrame?.bind(win) ?? window.requestAnimationFrame.bind(window);
        const fontsReady =
          doc && "fonts" in doc && doc.fonts?.ready
            ? doc.fonts.ready.catch(() => undefined)
            : Promise.resolve();
        void fontsReady.then(() => {
          raf(() => {
            raf(() => executePrint());
          });
        });
        return;
      }
      if (attemptsLeft <= 0) {
        setPrintError("Chưa nạp xong nội dung phiếu để in. Hãy thử lại hoặc tải tệp HTML bên cạnh.");
        return;
      }
      pollTimer = window.setTimeout(() => waitAndPrint(attemptsLeft - 1), 25);
    };

    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      waitAndPrint(40);
    } else {
      iframe.addEventListener("load", () => waitAndPrint(20), { once: true });
      iframe.srcdoc = html;
    }
  };

  const handleDownloadHtml = () => {
    const html = buildPrintableSheetHtml(questionCount);
    downloadText(html, `phieu-tra-loi-${questionCount}-cau.html`, "text/html;charset=utf-8");
  };

  const handleDownloadSvg = () => {
    downloadText(svgMarkup, `phieu-tra-loi-${questionCount}-cau.svg`, "image/svg+xml;charset=utf-8");
  };

  return h(
    Modal,
    {
      open: props.open,
      title: "In phiếu trả lời A4",
      onCancel: props.onClose,
      width: 680,
      footer: [
        h(Button, { key: "close", onClick: props.onClose, style: { minHeight: 44 } }, "Đóng"),
        h(Button, { key: "svg", onClick: handleDownloadSvg, style: { minHeight: 44 } }, "Tải SVG"),
        h(Button, { key: "html", onClick: handleDownloadHtml, style: { minHeight: 44 } }, "Tải trang in"),
        h(
          Button,
          { key: "print", type: "primary", onClick: handleOpenPrint, style: { minHeight: 44 } },
          "Mở trang in A4",
        ),
      ],
    },
    h(
      Space,
      { direction: "vertical", size: 12, style: { width: "100%" } },
      h(
        "div",
        { className: "ve-omr-print-controls" },
        h("label", { htmlFor: "ve-omr-question-count", className: "ve-omr-label" }, "Số câu trên phiếu (1–50):"),
        h(InputNumber, {
          id: "ve-omr-question-count",
          controls: false,
          min: 1,
          max: MAX_SHEET_QUESTIONS,
          value: questionCount,
          onChange: (val) => {
            if (typeof val === "number" && Number.isFinite(val)) {
              setQuestionCount(Math.max(1, Math.min(MAX_SHEET_QUESTIONS, Math.round(val))));
            }
          },
          style: { width: 110, minHeight: 44 },
        }),
      ),
      h(Alert, {
        type: "info",
        showIcon: true,
        icon: renderIcon("info", { size: 16 }),
        title: "Khi in, chọn khổ A4 và tỉ lệ 100% (tắt 'Vừa khít trang / Fit to page'). Giữ đủ 4 ô vuông đen ở góc và 9 ô mốc nhỏ.",
      }),
      printError ? h(Alert, { type: "warning", showIcon: true, icon: renderIcon("warning", { size: 16 }), title: printError }) : null,
      h("div", {
        className: "ve-omr-sheet-preview",
        "data-testid": "omr-sheet-preview",
        dangerouslySetInnerHTML: { __html: svgMarkup },
      }),
    ),
  );
}
