import { createElement as h, useRef, useState } from "react";
import { Alert, Button, Checkbox, Divider, Modal, Popconfirm, Radio, Space, Typography } from "antd";
import { renderIcon } from "../icons";
import {
  BACKUP_FILE_EXTENSION,
  BackupError,
  createBackup,
  readBackup,
  restoreBackup,
  type Backup,
  type BackupSummary,
  type RestoreResult,
} from "../backup";

export interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  /** Runs the restore between the pending sheet writes and the reload. */
  onRestore: (restore: () => Promise<RestoreResult>) => Promise<void>;
}

export const DESKTOP_SAVE_NOTICE = "Đã tạo tệp. Chọn nơi lưu trong hộp thoại.";

export function getBackupExportNotice(includeResults: boolean, protocol?: string): string {
  const current = protocol ?? (typeof window !== "undefined" ? window.location.protocol : "");
  if (current === "app:") {
    return DESKTOP_SAVE_NOTICE;
  }
  return includeResults
    ? "Đã tải tệp sao lưu (có kèm kết quả học sinh; không chứa khóa phiên thi)"
    : "Đã tải tệp sao lưu kho, câu hỏi, ảnh và đề thi (không kèm kết quả học sinh hay khóa phiên thi)";
}

export function BackupModal(props: BackupModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [includeResults, setIncludeResults] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{ backup: Backup; summary: BackupSummary; fileName: string } | null>(null);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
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
      setError(err instanceof BackupError || err instanceof Error ? err.message : "Không thể tạo bản sao lưu");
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
    setPendingBackup(null);
    try {
      const parsed = await readBackup(file);
      setPendingBackup({ backup: parsed.backup, summary: parsed.summary, fileName: file.name });
      setRestoreMode("merge");
    } catch (err) {
      setError(err instanceof BackupError || err instanceof Error ? err.message : "Tệp sao lưu không hợp lệ");
    } finally {
      setBusy(false);
    }
  };

  const executeRestore = async () => {
    if (!pendingBackup) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await props.onRestore(() => restoreBackup(pendingBackup.backup, restoreMode));
      setNotice(
        restoreMode === "merge"
          ? "Đã gộp dữ liệu từ bản sao lưu vào máy"
          : "Đã thay thế kho, câu hỏi, ảnh và đề thi từ bản sao lưu (phiên thi đang có được giữ nguyên)",
      );
      setPendingBackup(null);
    } catch (err) {
      setError(err instanceof BackupError || err instanceof Error ? err.message : "Không thể khôi phục bản sao lưu");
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
    error ? h(Alert, { type: "error", showIcon: true, icon: renderIcon("close-circle", { size: 16 }), title: error, style: { marginBottom: 12 } }) : null,
    notice ? h(Alert, { type: "success", showIcon: true, icon: renderIcon("check-circle", { size: 16 }), title: notice, style: { marginBottom: 12 } }) : null,

    h(Typography.Title, { level: 5, style: { marginTop: 4 } }, "1. Sao lưu ra tệp (.vietexam)"),
    h(
      Typography.Paragraph,
      { type: "secondary", style: { fontSize: 13.5, marginBottom: 8 } },
      "Tệp nén gồm toàn bộ kho môn, câu hỏi, hình ảnh và đề đã tạo; kết quả của học sinh chỉ có khi thầy cô chọn kèm. Khóa phiên thi trực tiếp không bao giờ được đưa vào bản sao lưu.",
    ),
    h(
      Space,
      { direction: "vertical", size: 12 },
      h(
        Checkbox,
        {
          checked: includeResults,
          onChange: (e) => setIncludeResults(e.target.checked),
        },
        "Kèm kết quả bài làm của học sinh (mặc định tắt)",
      ),
      includeResults
        ? h(
            "div",
            { "data-testid": "backup-student-data-warning" },
            h(Alert, {
              type: "warning",
              showIcon: true,
              icon: renderIcon("warning", { size: 16 }),
              title: "Tệp sẽ có dữ liệu học sinh và không được mã hóa",
              description:
                "Gồm bài làm, phiếu giấy đã quét (kèm ảnh thu nhỏ) và danh sách lớp. Ai có tệp đều đọc được: hãy giữ kín, không gửi qua nhóm chung.",
            }),
          )
        : null,
      h(
        Button,
        { type: "primary", loading: busy, onClick: () => void handleExport() },
        "Tải tệp sao lưu (.vietexam)",
      ),
    ),

    h(Divider, { style: { margin: "16px 0" } }),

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
              marginTop: 16,
              padding: 12,
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "var(--surface-subtle)",
            },
          },
          h(Typography.Text, { strong: true }, `Xem trước: ${pendingBackup.fileName}`),
          h(
            "ul",
            { style: { margin: "8px 0 12px", paddingLeft: 20, fontSize: 13.5 } },
            h("li", null, `Số kho môn: ${pendingBackup.summary.banks}`),
            h("li", null, `Số câu hỏi: ${pendingBackup.summary.questions}`),
            h("li", null, `Số đề đã tạo: ${pendingBackup.summary.exams}`),
            h("li", null, `Phiên thi kèm theo: ${pendingBackup.summary.sessions} (${pendingBackup.summary.attempts} bài)`),
            pendingBackup.summary.scans === undefined
              ? null
              : h("li", null, `Phiếu giấy đã quét: ${pendingBackup.summary.scans}`),
            pendingBackup.summary.rosters === undefined
              ? null
              : h("li", null, `Danh sách lớp: ${pendingBackup.summary.rosters}`),
          ),
          h(
            Radio.Group,
            {
              value: restoreMode,
              onChange: (e) => setRestoreMode(e.target.value as "merge" | "replace"),
              style: { display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 },
            },
            h(Radio, { value: "merge" }, "Gộp vào dữ liệu hiện có (mặc định, giữ nguyên dữ liệu cũ)"),
            h(Radio, { value: "replace" }, "Thay thế toàn bộ kho, câu hỏi, ảnh và đề"),
          ),
          restoreMode === "replace"
            ? h(
                Popconfirm,
                {
                  icon: renderIcon("warning", { size: 16 }),
                  title: "Xác nhận thay thế dữ liệu?",
                  description: "Mọi kho môn, câu hỏi và đề hiện tại sẽ bị thay bằng bản sao lưu. Phiên thi đang có vẫn được giữ.",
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
