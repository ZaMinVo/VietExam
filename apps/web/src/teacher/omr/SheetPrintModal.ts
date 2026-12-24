import { createElement as h, useMemo, useState } from "react";
import { Alert, Button, InputNumber, Modal, Space } from "antd";
import { MAX_SHEET_QUESTIONS } from "@vietexam/core/omr/layout";
import { buildPrintableSheetHtml, renderSheetSvg } from "./sheetSvg";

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
    const triggerPrint = () => {
      if (printed) return;
      printed = true;
      try {
        const win = iframe.contentWindow;
        if (!win) {
          setPrintError("Không mở được hộp thoại in. Hãy tải tệp HTML bên cạnh rồi mở để in.");
          return;
        }
        win.focus();
        win.print();
      } catch {
        setPrintError("Không mở được hộp thoại in. Hãy tải tệp HTML bên cạnh rồi mở để in.");
      }
    };

    iframe.addEventListener("load", triggerPrint, { once: true });
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      // Phòng trường hợp một số môi trường không bắn lại sự kiện load sau doc.close().
      window.setTimeout(triggerPrint, 120);
    } else {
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
        title: "Khi in, chọn khổ A4 và tỉ lệ 100% (tắt 'Vừa khít trang / Fit to page'). Giữ đủ 4 ô vuông đen ở góc và 9 ô mốc nhỏ.",
      }),
      printError ? h(Alert, { type: "warning", showIcon: true, title: printError }) : null,
      h("div", {
        className: "ve-omr-sheet-preview",
        "data-testid": "omr-sheet-preview",
        dangerouslySetInnerHTML: { __html: svgMarkup },
      }),
    ),
  );
}
