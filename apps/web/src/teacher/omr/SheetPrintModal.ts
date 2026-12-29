import { createElement as h, useEffect, useMemo, useState } from "react";
import { Alert, Button, InputNumber, Modal, Select, Space, Tag } from "antd";
import { EXAM_TEMPLATES, MAX_SHEET_QUESTIONS } from "@vietexam/core/omr/layout";
import { describeExamTemplate } from "./paperExamValidation";
import {
  buildPrintableExamSheetHtml,
  buildPrintableSheetHtml,
  renderExamSheetSvg,
  renderSheetSvg,
} from "./sheetSvg";

export interface SheetPrintModalProps {
  open: boolean;
  defaultQuestionCount: number;
  /** Nếu truyền mã 51–57, mở thẳng ở mẫu đó. */
  initialTemplateId?: number;
  onClose: () => void;
}

const CLASSIC_VALUE = "classic";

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
  const [selectedTemplate, setSelectedTemplate] = useState<string>(
    props.initialTemplateId ? String(props.initialTemplateId) : CLASSIC_VALUE,
  );
  const [printError, setPrintError] = useState<string | null>(null);

  useEffect(() => {
    if (props.open) {
      setSelectedTemplate(props.initialTemplateId ? String(props.initialTemplateId) : CLASSIC_VALUE);
      setPrintError(null);
    }
  }, [props.open, props.initialTemplateId]);

  const templateId = selectedTemplate === CLASSIC_VALUE ? null : Number(selectedTemplate);
  const activeTemplate = templateId === null ? undefined : EXAM_TEMPLATES.find((t) => t.id === templateId);

  const svgMarkup = useMemo(
    () => (templateId === null ? renderSheetSvg(questionCount) : renderExamSheetSvg(templateId)),
    [questionCount, templateId],
  );

  const buildHtml = () =>
    templateId === null ? buildPrintableSheetHtml(questionCount) : buildPrintableExamSheetHtml(templateId);

  const fileBaseName =
    templateId === null ? `phieu-tra-loi-${questionCount}-cau` : `phieu-tra-loi-mau-${templateId}`;

  const handleOpenPrint = () => {
    setPrintError(null);
    const html = buildHtml();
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
    downloadText(buildHtml(), `${fileBaseName}.html`, "text/html;charset=utf-8");
  };

  const handleDownloadSvg = () => {
    downloadText(svgMarkup, `${fileBaseName}.svg`, "image/svg+xml;charset=utf-8");
  };

  const templateOptions = [
    { value: CLASSIC_VALUE, label: "Phiếu 1–50 câu (ABCD)" },
    ...EXAM_TEMPLATES.map((t) => ({
      value: String(t.id),
      label: `Mẫu ${t.id} (thử nghiệm): ${t.name} — ${describeExamTemplate(t)}`,
    })),
  ];

  return h(
    Modal,
    {
      open: props.open,
      title: "In phiếu trả lời A4",
      onCancel: props.onClose,
      width: 720,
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
        { className: "ve-omr-print-controls", style: { flexWrap: "wrap", gap: 10 } },
        h("label", { htmlFor: "ve-omr-template-select", className: "ve-omr-label" }, "Mẫu phiếu:"),
        h(Select, {
          id: "ve-omr-template-select",
          value: selectedTemplate,
          options: templateOptions,
          onChange: (val) => setSelectedTemplate(String(val)),
          style: { minWidth: 280, flex: 1, minHeight: 44 },
        }),
      ),
      templateId === null
        ? h(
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
          )
        : activeTemplate
          ? h(
              "div",
              { className: "ve-omr-print-controls", "data-testid": "omr-template-summary", style: { flexWrap: "wrap", gap: 8 } },
              h(Tag, { color: "orange" }, "Thử nghiệm"),
              h("span", { className: "ve-omr-hint" }, `Mẫu ${activeTemplate.id} · ${describeExamTemplate(activeTemplate)} · Có ô viết tay SBD (6 số) và mã đề (3 số).`),
            )
          : null,
      h(Alert, {
        type: "info",
        showIcon: true,
        title: "Khi in, chọn khổ A4 và tỉ lệ 100% (tắt 'Vừa khít trang / Fit to page'). Giữ đủ 4 ô vuông đen ở góc và 9 ô mốc nhỏ.",
      }),
      printError ? h(Alert, { type: "warning", showIcon: true, title: printError }) : null,
      h("div", {
        className: "ve-omr-sheet-preview",
        "data-testid": "omr-sheet-preview",
        "data-template-id": templateId === null ? "classic" : String(templateId),
        dangerouslySetInnerHTML: { __html: svgMarkup },
      }),
    ),
  );
}
