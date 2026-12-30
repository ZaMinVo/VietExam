import { createElement as h, useRef, useState } from "react";
import { Alert, Button, Checkbox, Divider, Modal, Popconfirm, Radio, Space, Typography } from "antd";
import {
  BACKUP_FILE_EXTENSION,
  BackupError,
  createBackup,
  readBackup,
  restoreBackup,
  type Backup,
  type BackupSummary,
  type SkippedPaperResults,
} from "../backup";

export interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  onRestored: () => Promise<void>;
}

export const DESKTOP_SAVE_NOTICE = "Đã tạo tệp. Chọn nơi lưu trong hộp thoại.";

export function getBackupExportNotice(includeResults: boolean, protocol?: string): string {
  const current = protocol ?? (typeof window !== "undefined" ? window.location.protocol : "");
  if (current === "app:") {
    return DESKTOP_SAVE_NOTICE;
  }
  return includeResults
    ? "Đã tải tệp sao lưu (có kèm kết quả học sinh; không chứa khóa phiên thi)."
    : "Đã tải tệp sao lưu kho, câu hỏi, ảnh và đề thi (không kèm kết quả học sinh hay khóa phiên thi).";
}

export function BackupModal(props: BackupModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [includeResults, setIncludeResults] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [skippedPapers, setSkippedPapers] = useState<string[]>([]);
  const [skippedResults, setSkippedResults] = useState<SkippedPaperResults[]>([]);
  const [pendingBackup, setPendingBackup] = useState<{ backup: Backup; summary: BackupSummary; fileName: string } | null>(null);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setSkippedPapers([]);
    setSkippedResults([]);
    try {
      const blob = await createBackup({ includeResults });
      const dateStr = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `vietexam-sao-luu-${dateStr}${BACKUP_FILE_EXTENSION}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setNotice(getBackupExportNotice(includeResults));
    } catch (err) {
      setError(err instanceof BackupError || err instanceof Error ? err.message : "Không thể tạo bản sao lưu.");
    } finally {
      setBusy(false);
    }
  };

  const handleSelectFile = async (event: Event) => {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;
    if (input) input.value = "";
    setBusy(true);
    setError(null);
    setNotice(null);
    setSkippedPapers([]);
    setSkippedResults([]);
    setPendingBackup(null);
    try {
      const parsed = await readBackup(file);
      setPendingBackup({ backup: parsed.backup, summary: parsed.summary, fileName: file.name });
      setRestoreMode("merge");
    } catch (err) {
      setError(err instanceof BackupError || err instanceof Error ? err.message : "Tệp sao lưu không hợp lệ.");
    } finally {
      setBusy(false);
    }
  };

  const executeRestore = async () => {
    if (!pendingBackup) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setSkippedPapers([]);
    setSkippedResults([]);
    try {
      const { skippedPaperExams, skippedPaperResults = [] } = await restoreBackup(pendingBackup.backup, restoreMode);
      setSkippedPapers(skippedPaperExams);
      setSkippedResults(skippedPaperResults);
      await props.onRestored();
      setNotice(
        restoreMode === "merge"
          ? "Đã gộp dữ liệu từ bản sao lưu vào máy."
          : "Đã thay thế kho, câu hỏi, ảnh và đề thi từ bản sao lưu (phiên thi đang có được giữ nguyên).",
      );
      setPendingBackup(null);
    } catch (err) {
      setError(err instanceof BackupError || err instanceof Error ? err.message : "Không thể khôi phục bản sao lưu.");
    } finally {
      setBusy(false);
    }
  };

  return h(
    Modal,
    {
      title: "Sao lưu & Khôi phục dữ liệu",
      open: props.open,
      footer: h(Button, { onClick: props.onClose }, "Đóng"),
      onCancel: props.onClose,
      width: 560,
    },
    error ? h(Alert, { type: "error", showIcon: true, title: error, style: { marginBottom: 12 } }) : null,
    notice ? h(Alert, { type: "success", showIcon: true, title: notice, style: { marginBottom: 12 } }) : null,
    skippedPapers.length > 0
      ? h(
          "div",
          { "data-testid": "restore-skipped-papers", style: { marginBottom: 12 } },
          h(Alert, {
            type: "warning",
            showIcon: true,
            title: `Không nhập điểm từ tệp cho ${skippedPapers.length} đề phiếu giấy`,
            description: h(
              "div",
              null,
              "Đáp án hoặc mẫu phiếu trong tệp khác trên máy. Đề, đáp án và điểm trên máy được giữ nguyên:",
              h(
                "ul",
                { style: { margin: "4px 0 0", paddingLeft: 18, maxHeight: 160, overflowY: "auto" } },
                skippedPapers.map((title, i) => h("li", { key: i }, title)),
              ),
            ),
          }),
        )
      : null,
    skippedResults.length > 0
      ? h(
          "div",
          { "data-testid": "restore-skipped-results", style: { marginBottom: 12 } },
          h(Alert, {
            type: "warning",
            showIcon: true,
            title: `Không nhập ${skippedResults.reduce((sum, r) => sum + r.count, 0)} bài chấm từ tệp`,
            description: h(
              "div",
              null,
              "Các đề phiếu giấy này đã có bài chấm trên máy nên được giữ nguyên. Số bài trong tệp khác với trên máy và không được nhập:",
              h(
                "ul",
                { style: { margin: "4px 0 0", paddingLeft: 18, maxHeight: 160, overflowY: "auto" } },
                skippedResults.map(({ title, count }, i) => h("li", { key: i }, `${title}: ${count} bài`)),
              ),
            ),
          }),
        )
      : null,

    h(Typography.Title, { level: 5, style: { marginTop: 4 } }, "1. Sao lưu ra tệp (.vietexam)"),
    h(
      Typography.Paragraph,
      { type: "secondary", style: { fontSize: 13.5, marginBottom: 8 } },
      "Tệp nén gồm toàn bộ kho môn, câu hỏi, hình ảnh và đề đã tạo. Khóa phiên thi trực tiếp không bao giờ được đưa vào bản sao lưu.",
    ),
    h(
      Space,
      { direction: "vertical", size: 10 },
      h(
        Checkbox,
        {
          checked: includeResults,
          onChange: (e) => setIncludeResults(e.target.checked),
        },
        "Kèm kết quả bài làm của học sinh (mặc định tắt)",
      ),
      h(
        Button,
        { type: "primary", loading: busy, onClick: () => void handleExport() },
        "Tải tệp sao lưu (.vietexam)",
      ),
    ),

    h(Divider, { style: { margin: "18px 0" } }),

    h(Typography.Title, { level: 5, style: { marginTop: 0 } }, "2. Khôi phục từ tệp"),
    h("input", {
      ref: fileRef,
      id: "backup-file-upload",
      type: "file",
      accept: ".vietexam",
      className: "sr-only",
      "aria-label": "Chọn tệp sao lưu .vietexam",
      onChange: (e: Event) => void handleSelectFile(e),
    }),
    h(
      Button,
      { disabled: busy, onClick: () => fileRef.current?.click() },
      "Chọn tệp sao lưu (.vietexam)",
    ),

    pendingBackup
      ? h(
          "div",
          {
            "data-testid": "backup-preview",
            style: {
              marginTop: 14,
              padding: 12,
              borderRadius: 8,
              border: "1px solid var(--border, #dfdcd3)",
              background: "#faf9f5",
            },
          },
          h(Typography.Text, { strong: true }, `Xem trước: ${pendingBackup.fileName}`),
          h(
            "ul",
            { style: { margin: "6px 0 10px", paddingLeft: 18, fontSize: 13.5 } },
            h("li", null, `Số kho môn: ${pendingBackup.summary.banks}`),
            h("li", null, `Số câu hỏi: ${pendingBackup.summary.questions}`),
            h("li", null, `Số đề đã tạo: ${pendingBackup.summary.exams}`),
            h("li", null, `Số đề phiếu giấy: ${pendingBackup.summary.paperExams}`),
            h("li", null, `Phiên thi kèm theo: ${pendingBackup.summary.sessions} (${pendingBackup.summary.attempts} bài)`),
          ),
          h(
            Radio.Group,
            {
              value: restoreMode,
              onChange: (e) => setRestoreMode(e.target.value as "merge" | "replace"),
              style: { display: "flex", flexDirection: "column", gap: 6, marginBottom: 12 },
            },
            h(Radio, { value: "merge" }, "Gộp vào dữ liệu hiện có (mặc định, giữ đáp án và điểm trên máy)"),
            h(Radio, { value: "replace" }, "Thay thế toàn bộ kho, câu hỏi, ảnh và đề"),
          ),
          restoreMode === "replace"
            ? h(
                Popconfirm,
                {
                  title: "Xác nhận thay thế dữ liệu?",
                  description: `Mọi kho môn, câu hỏi và đề hiện tại sẽ bị thay bằng bản sao lưu. Phiên thi đang có vẫn được giữ. ${
                    pendingBackup.backup.version === 1
                      ? "Đề phiếu giấy trên máy được giữ nguyên."
                      : "Đề phiếu giấy chưa có kết quả và không có trong tệp cũng sẽ bị xóa; đề đã có kết quả được giữ nguyên."
                  }`,
                  styles: { root: { maxWidth: 420 } },
                  okText: "Thay thế ngay",
                  cancelText: "Hủy",
                  okButtonProps: { danger: true },
                  onConfirm: () => void executeRestore(),
                },
                h(Button, { type: "primary", danger: true, loading: busy }, "Khôi phục (Thay thế)"),
              )
            : h(
                Button,
                { type: "primary", loading: busy, onClick: () => void executeRestore() },
                "Khôi phục (Gộp)",
              ),
        )
      : null,
  );
}
