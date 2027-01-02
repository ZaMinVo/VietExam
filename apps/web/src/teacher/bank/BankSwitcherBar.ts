import { createElement as h, useState } from "react";
import { Button, Input, Modal, Popconfirm, Select, Space, Typography } from "antd";
import { renderIcon } from "../icons";
import { DEFAULT_BANK_ID, type Bank, type BankDetails } from "../storage";
import { toUserMessage } from "../userError";

export interface BankSwitcherBarProps {
  banks: Bank[];
  activeBankId: string;
  onSelectBank: (bankId: string) => void;
  onCreateBank: (details: BankDetails) => Promise<void>;
  onRenameBank: (bankId: string, details: BankDetails) => Promise<void>;
  onDeleteBank: (bankId: string) => Promise<void>;
  onOpenBackup: () => void;
}

export function BankSwitcherBar(props: BankSwitcherBarProps) {
  const [modalMode, setModalMode] = useState<"create" | "rename" | null>(null);
  const [subject, setSubject] = useState("");
  const [grade, setGrade] = useState("");
  const [schoolYear, setSchoolYear] = useState("2026–2027");
  const [formError, setFormError] = useState<string | null>(null);
  const [barError, setBarError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const activeBank = props.banks.find((b) => b.id === props.activeBankId) ?? props.banks[0] ?? null;
  const isDefault = props.activeBankId === DEFAULT_BANK_ID;

  const openCreate = () => {
    setSubject("");
    setGrade("");
    setSchoolYear("2026–2027");
    setFormError(null);
    setModalMode("create");
  };

  const openRename = () => {
    if (!activeBank || isDefault) return;
    setSubject(activeBank.subject);
    setGrade(activeBank.grade);
    setSchoolYear(activeBank.school_year);
    setFormError(null);
    setModalMode("rename");
  };

  const handleSubmit = async () => {
    setFormError(null);
    const details: BankDetails = {
      subject: subject.trim(),
      grade: grade.trim(),
      school_year: schoolYear.trim(),
    };
    if (!details.subject || !details.grade || !details.school_year) {
      setFormError("Vui lòng nhập đầy đủ Môn, Lớp và Năm học");
      return;
    }
    setSaving(true);
    try {
      if (modalMode === "create") {
        await props.onCreateBank(details);
      } else if (modalMode === "rename" && activeBank) {
        await props.onRenameBank(activeBank.id, details);
      }
      setModalMode(null);
    } catch (err) {
      setFormError(toUserMessage(err, "luu-kho"));
    } finally {
      setSaving(false);
    }
  };

  const previewName =
    subject.trim() && grade.trim() && schoolYear.trim()
      ? `${subject.trim()} ${grade.trim()} · ${schoolYear.trim()}`
      : "Ví dụ: Toán 10 · 2026–2027";

  return h(
    "div",
    { className: "ve-bank-bar", "aria-label": "Quản lý kho theo môn" },
    h(
      "div",
      { className: "ve-bank-bar-select-group" },
      h(Typography.Text, { strong: true, className: "ve-bank-bar-label", style: { fontSize: 13 } }, "Kho đang mở:"),
      h(Select, {
        value: props.activeBankId,
        "aria-label": "Chọn kho theo môn",
        className: "ve-bank-bar-select",
        options: props.banks.map((b) => ({ label: b.name, value: b.id })),
        onChange: (value: unknown) => {
          setBarError(null);
          props.onSelectBank(String(value));
        },
      }),
    ),
    h(
      Space,
      { wrap: true, size: 8, align: "center", className: "ve-bank-bar-actions" },
      h(Button, { size: "small", onClick: openCreate }, "+ Tạo kho"),
      h(Button, { size: "small", disabled: isDefault, onClick: openRename }, "Đổi tên"),
      isDefault
        ? null
        : h(
            Popconfirm,
            {
              icon: renderIcon("warning", { size: 16 }),
              title: `Xóa kho "${activeBank?.name ?? ""}"?`,
              description: "Toàn bộ câu hỏi, cảnh báo, đề thi và phiếu đã quét trong kho này sẽ bị xóa vĩnh viễn",
              okText: "Xóa kho",
              cancelText: "Hủy",
              okButtonProps: { danger: true },
              onConfirm: () => {
                setBarError(null);
                void props.onDeleteBank(props.activeBankId).catch((err) => {
                  setBarError(toUserMessage(err, "xoa-kho"));
                });
              },
            },
            h(Button, { size: "small", danger: true }, "Xóa kho này"),
          ),
      h(
        Button,
        { size: "small", className: "ve-bank-bar-backup", onClick: props.onOpenBackup },
        "Sao lưu / Khôi phục",
      ),
    ),
    barError
      ? h(
          Typography.Text,
          { type: "danger", role: "alert", style: { width: "100%", fontSize: 13 } },
          barError,
        )
      : null,

    h(
      Modal,
      {
        title: modalMode === "create" ? "Tạo kho câu hỏi mới" : "Đổi tên kho câu hỏi",
        open: modalMode !== null,
        okText: modalMode === "create" ? "Tạo kho" : "Lưu thay đổi",
        cancelText: "Hủy",
        confirmLoading: saving,
        onOk: () => void handleSubmit(),
        onCancel: () => setModalMode(null),
      },
      h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 12, marginTop: 8 } },
        formError
          ? h(Typography.Text, { type: "danger", role: "alert" }, formError)
          : null,
        h(
          "div",
          null,
          h("label", { htmlFor: "bank-subject", style: { display: "block", fontSize: 13, fontWeight: 600, marginBottom: 4 } }, "Môn học"),
          h(Input, {
            id: "bank-subject",
            placeholder: "Ví dụ: Toán, Vật lý, Ngữ văn",
            maxLength: 40,
            value: subject,
            onChange: (e) => setSubject(e.target.value),
          }),
        ),
        h(
          "div",
          null,
          h("label", { htmlFor: "bank-grade", style: { display: "block", fontSize: 13, fontWeight: 600, marginBottom: 4 } }, "Lớp / Khối"),
          h(Input, {
            id: "bank-grade",
            placeholder: "Ví dụ: 10, 12A1",
            maxLength: 40,
            value: grade,
            onChange: (e) => setGrade(e.target.value),
          }),
        ),
        h(
          "div",
          null,
          h("label", { htmlFor: "bank-year", style: { display: "block", fontSize: 13, fontWeight: 600, marginBottom: 4 } }, "Năm học"),
          h(Input, {
            id: "bank-year",
            placeholder: "Ví dụ: 2026–2027",
            maxLength: 40,
            value: schoolYear,
            onChange: (e) => setSchoolYear(e.target.value),
          }),
        ),
        h(
          Typography.Text,
          { type: "secondary", style: { fontSize: 12.5 } },
          `Tên kho sẽ hiển thị: ${previewName}`,
        ),
      ),
    ),
  );
}
