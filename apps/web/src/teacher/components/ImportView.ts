import { createElement as h, useRef, useState } from "react";
import type { ParseWarning } from "@vietexam/core/schema";
import type { LastImportMeta, StoredWarning } from "../storage";
import { SAMPLE_CSV_NAME } from "../coreAdapter";

export interface ImportViewProps {
  importing: boolean;
  hasExistingQuestions: boolean;
  importMode: "merge" | "replace";
  onImportModeChange: (mode: "merge" | "replace") => void;
  lastImport: LastImportMeta | null;
  lastWarnings: StoredWarning[];
  errorMessage: string | null;
  onImportSample: () => Promise<void>;
  onImportFile: (file: File) => Promise<void>;
  onGoToWarnings: () => void;
  onGoToBank: () => void;
}

function severityLabel(severity: ParseWarning["severity"]): string {
  switch (severity) {
    case "error":
      return "Nghiêm trọng";
    case "warning":
      return "Cảnh báo";
    case "info":
      return "Thông tin";
  }
}

export function ImportView(props: ImportViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleFileChange = (event: Event) => {
    const target = event.target as HTMLInputElement | null;
    const file = target?.files?.[0];
    if (file) {
      void props.onImportFile(file);
      if (target) target.value = "";
    }
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void props.onImportFile(file);
    }
  };

  return h(
    "section",
    { "aria-labelledby": "import-heading" },
    h(
      "div",
      { className: "page-header" },
      h(
        "div",
        null,
        h("h1", { id: "import-heading", className: "page-title" }, "Nhập tệp đề thi"),
        h(
          "p",
          { className: "page-desc" },
          "Mọi thao tác đọc tệp và lưu kho câu hỏi diễn ra ngay trên trình duyệt, không gửi dữ liệu ra ngoài.",
        ),
      ),
    ),

    props.errorMessage
      ? h(
          "div",
          { className: "banner banner-error", role: "alert" },
          h("span", null, props.errorMessage),
        )
      : null,

    props.importing
      ? h(
          "div",
          { className: "banner banner-info", role: "status", "aria-live": "polite" },
          h("span", null, "Đang đọc và phân tích tệp đề thi… Tệp .docx được xử lý trong nền (Web Worker) để giao diện không bị treo."),
        )
      : null,

    props.lastImport && !props.importing && !props.errorMessage
      ? h(
          "div",
          {
            className: props.lastImport.rejected ? "banner banner-error" : "banner banner-success",
            role: "status",
            "aria-live": "polite",
          },
          h(
            "div",
            null,
            props.lastImport.rejected
              ? `Đã từ chối tệp ${props.lastImport.fileName}. Kiểm tra mục Cảnh báo để xem chi tiết.`
              : props.lastImport.mode === "merge"
                ? `Đã gộp ${props.lastImport.addedCount ?? props.lastImport.questionCount} câu mới từ ${props.lastImport.fileName} (${props.lastImport.warningCount} cảnh báo/thông tin). Câu trùng (nếu có) sẽ hiện ở tab Trùng lặp.`
                : `Đã nhập ${props.lastImport.questionCount} câu từ ${props.lastImport.fileName} (${props.lastImport.warningCount} cảnh báo/thông tin).`,
          ),
          h(
            "div",
            { className: "btn-row" },
            props.lastImport.warningCount > 0
              ? h(
                  "button",
                  { type: "button", className: "btn btn-sm", onClick: props.onGoToWarnings },
                  "Xem cảnh báo",
                )
              : null,
            !props.lastImport.rejected && props.lastImport.questionCount > 0
              ? h(
                  "button",
                  { type: "button", className: "btn btn-sm", onClick: props.onGoToBank },
                  "Mở kho câu hỏi",
                )
              : null,
          ),
        )
      : null,

    h(
      "div",
      { className: "card" },
      props.hasExistingQuestions
        ? h(
            "div",
            {
              className: "banner banner-info",
              role: "radiogroup",
              "aria-label": "Cách xử lý khi nhập tệp tiếp theo",
              style: { marginBottom: "14px" },
            },
            h("strong", { style: { fontSize: "13.5px" } }, "Kho đang có câu hỏi — chọn cách nhập:"),
            h(
              "div",
              { className: "btn-row" },
              h(
                "label",
                { className: "checkbox-row" },
                h("input", {
                  type: "radio",
                  name: "import-mode",
                  value: "merge",
                  checked: props.importMode === "merge",
                  onChange: () => props.onImportModeChange("merge"),
                }),
                h("span", null, "Gộp vào kho (mặc định)"),
              ),
              h(
                "label",
                { className: "checkbox-row" },
                h("input", {
                  type: "radio",
                  name: "import-mode",
                  value: "replace",
                  checked: props.importMode === "replace",
                  onChange: () => props.onImportModeChange("replace"),
                }),
                h("span", null, "Thay cả kho"),
              ),
            ),
          )
        : null,

      h(
        "div",
        {
          className: "dropzone",
          style: dragActive ? { borderColor: "var(--accent)", background: "var(--accent-soft)" } : undefined,
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
            setDragActive(true);
          },
          onDragLeave: () => setDragActive(false),
          onDrop: handleDrop,
        },
        h("p", { className: "dropzone-title" }, "Kéo thả tệp .csv hoặc .docx vào đây hoặc chọn từ máy"),
        h(
          "p",
          { className: "dropzone-hint" },
          "Giới hạn .csv ≤ 10 MB, .docx ≤ 20 MB (chạy trong Web Worker ngoài luồng chính, từ chối .doc/.docm và tệp có macro).",
        ),
        h("input", {
          ref: inputRef,
          id: "file-upload",
          type: "file",
          accept: ".csv,.docx",
          className: "sr-only",
          "aria-label": "Chọn tệp câu hỏi CSV hoặc DOCX",
          onChange: handleFileChange,
          disabled: props.importing,
        }),
        h(
          "div",
          { className: "btn-row" },
          h(
            "button",
            {
              type: "button",
              className: "btn btn-primary",
              disabled: props.importing,
              onClick: () => void props.onImportSample(),
            },
            props.importing ? "Đang nhập…" : "Nhập dữ liệu mẫu",
          ),
          h(
            "button",
            {
              type: "button",
              className: "btn",
              disabled: props.importing,
              onClick: () => inputRef.current?.click(),
            },
            "Chọn tệp từ máy",
          ),
        ),
        h(
          "p",
          { className: "dropzone-hint" },
          `Tệp mẫu: ${SAMPLE_CSV_NAME} (có câu hợp lệ, câu giữ thứ tự đáp án, cột ghi chú không nhận ra và dòng lỗi để kiểm tra cảnh báo).`,
        ),
      ),

      props.lastImport
        ? h(
            "div",
            { className: "summary-grid" },
            h(
              "div",
              { className: "stat-box" },
              h("p", { className: "stat-label" }, "Tệp gần nhất"),
              h("p", { className: "stat-value mono", style: { fontSize: "14px", wordBreak: "break-word" } }, props.lastImport.fileName),
            ),
            h(
              "div",
              { className: "stat-box" },
              h("p", { className: "stat-label" }, "Câu hỏi đã nhận"),
              h("p", { className: "stat-value" }, String(props.lastImport.questionCount)),
            ),
            h(
              "div",
              { className: "stat-box" },
              h("p", { className: "stat-label" }, "Cảnh báo / thông tin"),
              h("p", { className: "stat-value" }, String(props.lastImport.warningCount)),
            ),
          )
        : null,
      props.lastImport && props.lastWarnings.length > 0 && !props.importing
        ? h(
            "div",
            { style: { marginTop: "16px" } },
            h(
              "div",
              { className: "filter-bar" },
              h("strong", null, `Chi tiết cảnh báo / thông tin gần nhất (${props.lastWarnings.length})`),
              h(
                "button",
                { type: "button", className: "btn btn-sm", onClick: props.onGoToWarnings },
                "Mở màn Cảnh báo",
              ),
            ),
            h(
              "div",
              { className: "table-wrap" },
              h(
                "table",
                { className: "data-table", "aria-label": "Cảnh báo từ lần nhập gần nhất" },
                h(
                  "thead",
                  null,
                  h(
                    "tr",
                    null,
                    h("th", null, "Mức độ"),
                    h("th", null, "Mã"),
                    h("th", null, "Vị trí (locator)"),
                    h("th", null, "Nội dung"),
                  ),
                ),
                h(
                  "tbody",
                  null,
                  props.lastWarnings.map((item) =>
                    h(
                      "tr",
                      { key: item.id, "data-severity": item.severity },
                      h(
                        "td",
                        null,
                        h(
                          "span",
                          { className: `badge badge-${item.severity}` },
                          `${severityLabel(item.severity)} (${item.severity})`,
                        ),
                      ),
                      h("td", { className: "mono" }, item.code),
                      h("td", { className: "mono" }, item.locator),
                      h("td", null, item.message),
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,
    ),

    h(
      "div",
      { className: "card" },
      h("h2", { className: "card-title" }, "Định dạng hỗ trợ (.csv và .docx)"),
      h(
        "p",
        { className: "page-desc", style: { marginBottom: "10px" } },
        "Dòng đầu là tiêu đề (không phân biệt hoa thường hay dấu tiếng Việt). Hỗ trợ dấu phẩy, chấm phẩy hoặc tab; mã hóa UTF-8.",
      ),
      h(
        "div",
        { className: "table-wrap" },
        h(
          "table",
          { className: "data-table" },
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", null, "Cột"),
              h("th", null, "Bắt buộc"),
              h("th", null, "Mô tả"),
            ),
          ),
          h(
            "tbody",
            null,
            h(
              "tr",
              null,
              h("td", { className: "mono" }, "question, A, B, answer"),
              h("td", null, "Có"),
              h("td", null, "Nội dung câu hỏi, tối thiểu 2 phương án liên tục từ A và một đáp án đúng (A–F)."),
            ),
            h(
              "tr",
              null,
              h("td", { className: "mono" }, "C, D, E, F"),
              h("td", null, "Không"),
              h("td", null, "Các phương án bổ sung theo thứ tự gốc."),
            ),
            h(
              "tr",
              null,
              h("td", { className: "mono" }, "topic, tags, keep_order, explanation, type"),
              h("td", null, "Không"),
              h("td", null, "Chủ đề, nhãn (ngăn bằng ';' hoặc ','), giữ thứ tự (x/1/true/yes), lời giải, loại câu (chỉ nhận single)."),
            ),
          ),
        ),
      ),
    ),
  );
}
