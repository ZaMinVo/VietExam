import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Empty, Input, Modal, Popconfirm, Select, Space, Tag } from "antd";
import { EXAM_TEMPLATES } from "@vietexam/core/omr/layout";
import type { PaperExam } from "../paperExam";
import { deletePaperExamIfUnchanged, listPaperExams, savePaperExam } from "../storage";
import { PaperExamWorkspace, type PaperExamNotice } from "./PaperExamWorkspace";
import { describeExamTemplate, getExamTemplate } from "./paperExamValidation";

export interface PaperExamSectionProps {
  bankId: string;
  /** Tăng khi khôi phục sao lưu hoặc xóa dữ liệu lớp để nạp lại danh sách. */
  refreshKey?: number;
  /** Tăng chỉ khi xóa dữ liệu lớp để remount và bỏ phiếu chờ; Gộp không đổi giá trị này. */
  clearKey?: number;
  onOpenPrintTemplate: (templateId: number) => void;
  onDataChanged?: () => void;
}

function makeExamId(): string {
  return `paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Gắn toàn bộ trạng thái màn phiếu giấy theo `bankId` để đổi kho luôn remount sạch.
 */
export function PaperExamSection(props: PaperExamSectionProps) {
  return h(PaperExamBank, { ...props, key: props.bankId });
}

function PaperExamBank(props: PaperExamSectionProps) {
  const { bankId, refreshKey, clearKey, onOpenPrintTemplate, onDataChanged } = props;
  const [exams, setExams] = useState<PaperExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedExamId, setSelectedExamId] = useState<string>("");
  const [notice, setNotice] = useState<PaperExamNotice | null>(null);

  // Form tạo đề mới
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newTemplateId, setNewTemplateId] = useState<number>(51);
  const [createError, setCreateError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const selectedExamIdRef = useRef(selectedExamId);
  selectedExamIdRef.current = selectedExamId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadList = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const list = await listPaperExams(bankId);
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      const prevId = selectedExamIdRef.current;
      const prevMissing = Boolean(prevId && !list.some((e) => e.id === prevId));
      const nextId = prevId && !prevMissing ? prevId : (list[0]?.id ?? "");
      setExams(list);
      selectedExamIdRef.current = nextId;
      setSelectedExamId(nextId);
      if (prevMissing) {
        setNotice({
          type: "warning",
          text: "Đề phiếu giấy đang mở đã bị xóa ở nơi khác. Đã tải lại danh sách.",
        });
      }
    } catch (err) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setNotice({
        type: "error",
        text: err instanceof Error ? `Không tải được đề phiếu giấy: ${err.message}` : "Không tải được đề phiếu giấy.",
      });
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [bankId]);

  useEffect(() => {
    void loadList();
  }, [loadList, refreshKey]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) ?? null,
    [exams, selectedExamId],
  );
  const selectedTemplate = selectedExam ? getExamTemplate(selectedExam.templateId) : undefined;

  const handleExamUpdated = useCallback((updated: PaperExam) => {
    if (!mountedRef.current) return;
    setExams((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
  }, []);

  const handleNotify = useCallback((examId: string, nextNotice: PaperExamNotice) => {
    if (!mountedRef.current || selectedExamIdRef.current !== examId) return;
    setNotice(nextNotice);
  }, []);

  const handleConflict = useCallback(
    async (examId: string, latest: PaperExam | null) => {
      const wasSelected = selectedExamIdRef.current === examId;
      await loadList();
      if (!mountedRef.current || !wasSelected) return;
      if (latest !== null && selectedExamIdRef.current !== examId) return;
      setNotice({
        type: "warning",
        text: latest
          ? "Đáp án hoặc đề đã bị thay đổi ở nơi khác. Đã tải lại dữ liệu mới nhất, vui lòng kiểm tra trước khi lưu."
          : "Đề phiếu giấy đã bị xóa ở nơi khác. Đã tải lại danh sách.",
      });
    },
    [loadList],
  );

  const handleCreateExam = async () => {
    setCreateError(null);
    const title = newTitle.trim();
    if (!title) {
      setCreateError("Hãy nhập tên bài kiểm tra.");
      return;
    }
    const exam: PaperExam = {
      id: makeExamId(),
      title,
      templateId: newTemplateId,
      createdAt: new Date().toISOString(),
      keys: [],
      results: [],
    };
    try {
      await savePaperExam(bankId, exam);
      if (!mountedRef.current) return;
      setExams((prev) => [...prev, exam]);
      selectedExamIdRef.current = exam.id;
      setSelectedExamId(exam.id);
      setCreateOpen(false);
      setNewTitle("");
      setNotice({ type: "success", text: `Đã tạo đề phiếu giấy "${exam.title}" (mẫu ${exam.templateId}).` });
      onDataChanged?.();
    } catch (err) {
      if (!mountedRef.current) return;
      setCreateError(err instanceof Error ? err.message : "Không lưu được đề mới.");
    }
  };

  const handleDeleteExam = async () => {
    if (!selectedExam) return;
    const deleting = selectedExam;
    try {
      const result = await deletePaperExamIfUnchanged(bankId, deleting.id, deleting);
      if (!mountedRef.current) return;
      if (result.status === "aborted") {
        await loadList();
        if (!mountedRef.current) return;
        setNotice({
          type: "warning",
          text: result.latest
            ? "Đề phiếu giấy đã bị thay đổi ở nơi khác. Đã tải lại dữ liệu mới nhất, vui lòng kiểm tra trước khi xóa."
            : "Đề phiếu giấy đã bị xóa ở nơi khác. Đã tải lại danh sách.",
        });
        return;
      }
      setExams((prev) => {
        const next = prev.filter((e) => e.id !== deleting.id);
        const nextId = next[0]?.id ?? "";
        selectedExamIdRef.current = nextId;
        setSelectedExamId(nextId);
        return next;
      });
      setNotice({ type: "success", text: `Đã xóa đề phiếu giấy "${deleting.title}".` });
      onDataChanged?.();
    } catch (err) {
      if (!mountedRef.current) return;
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Không xóa được đề." });
    }
  };

  return h(
    "div",
    { "data-testid": "paper-exam-section" },
    h(
      "div",
      { "data-testid": "paper-exam-experimental-alert", style: { marginBottom: 16 } },
      h(Alert, {
        type: "warning",
        showIcon: true,
        title: "Tính năng thử nghiệm (phiếu THPT & kiểm tra định kỳ mẫu 51–57)",
        description:
          "Độ chính xác hiện mới kiểm chứng trên ảnh giả lập, chưa in giấy và chụp thử bằng điện thoại thật. Luôn kiểm tra lại các ô được đánh dấu trước khi lưu điểm.",
      }),
    ),

    notice
      ? h(
          "div",
          { "data-testid": "paper-exam-notice", style: { marginBottom: 16 } },
          h(Alert, {
            type: notice.type,
            showIcon: true,
            closable: true,
            onClose: () => setNotice(null),
            title: notice.text,
          }),
        )
      : null,

    // Thanh chọn / tạo đề phiếu giấy
    h(
      Card,
      {
        size: "small",
        title: "Đề phiếu giấy (THPT & định kỳ)",
        extra: h(
          Space,
          { wrap: true },
          h(
            Button,
            {
              type: "primary",
              onClick: () => {
                setCreateError(null);
                setCreateOpen(true);
              },
              style: { minHeight: 40 },
              "data-testid": "paper-exam-create-btn",
            },
            "+ Tạo đề phiếu giấy",
          ),
        ),
      },
      loading
        ? h("p", { role: "status" }, "Đang tải danh sách đề phiếu giấy…")
        : exams.length === 0
          ? h(Empty, {
              description: "Chưa có đề phiếu giấy nào trong kho này. Tạo đề mới để chọn mẫu 51–57, nhập đáp án và quét phiếu.",
            })
          : h(
              Space,
              { direction: "vertical", size: 10, style: { width: "100%" } },
              h(
                "div",
                { style: { display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" } },
                h(Select, {
                  value: selectedExamId || undefined,
                  onChange: (val) => {
                    const nextId = String(val);
                    selectedExamIdRef.current = nextId;
                    setSelectedExamId(nextId);
                  },
                  options: exams.map((e) => ({
                    value: e.id,
                    label: `${e.title} (Mẫu ${e.templateId} · ${e.keys.length} mã đề · ${e.results.length} bài)`,
                  })),
                  style: { minWidth: 280, flex: 1, minHeight: 44 },
                  "aria-label": "Chọn đề phiếu giấy",
                }),
                selectedExam
                  ? h(
                      Button,
                      {
                        onClick: () => onOpenPrintTemplate(selectedExam.templateId),
                        style: { minHeight: 44 },
                        "data-testid": "paper-exam-print-btn",
                      },
                      `In phiếu mẫu ${selectedExam.templateId}`,
                    )
                  : null,
                selectedExam
                  ? h(
                      Popconfirm,
                      {
                        title: `Xóa đề "${selectedExam.title}"?`,
                        description: "Đáp án và toàn bộ kết quả chấm của đề này sẽ bị xóa.",
                        okText: "Xóa",
                        cancelText: "Hủy",
                        okButtonProps: { danger: true },
                        onConfirm: () => void handleDeleteExam(),
                      },
                      h(Button, { danger: true, style: { minHeight: 44 } }, "Xóa đề"),
                    )
                  : null,
              ),
              selectedTemplate
                ? h(
                    Space,
                    { wrap: true, size: 6 },
                    h(Tag, { color: "orange" }, "Thử nghiệm"),
                    h(Tag, { color: "blue" }, `Mẫu ${selectedTemplate.id}`),
                    h(
                      "span",
                      { className: "ve-omr-hint" },
                      `${selectedTemplate.name} — ${describeExamTemplate(selectedTemplate)}`,
                    ),
                  )
                : null,
            ),
    ),

    // Không gian làm việc theo từng đề và mẫu; không gỡ khi đang loading để giữ phiếu chờ khi Gộp.
    selectedExam && selectedTemplate
      ? h(PaperExamWorkspace, {
          key: `${selectedExam.id}:${selectedExam.templateId}:${clearKey ?? 0}`,
          bankId,
          exam: selectedExam,
          onExamUpdated: handleExamUpdated,
          onConflict: handleConflict,
          onNotify: handleNotify,
          onDataChanged,
        })
      : null,

    // Modal tạo đề phiếu giấy
    h(
      Modal,
      {
        open: createOpen,
        title: "Tạo đề phiếu giấy (thử nghiệm)",
        onCancel: () => setCreateOpen(false),
        onOk: () => void handleCreateExam(),
        okText: "Tạo đề",
        cancelText: "Hủy",
      },
      h(
        Space,
        { direction: "vertical", size: 12, style: { width: "100%" } },
        createError ? h(Alert, { type: "error", showIcon: true, title: createError }) : null,
        h(
          "div",
          null,
          h("label", { htmlFor: "paper-exam-title-input", className: "ve-omr-label" }, "Tên bài kiểm tra"),
          h(Input, {
            id: "paper-exam-title-input",
            value: newTitle,
            placeholder: "Ví dụ: Kiểm tra Toán GK1",
            onChange: (e) => setNewTitle(e.target.value),
            style: { marginTop: 4, minHeight: 40 },
            "data-testid": "paper-exam-title-input",
          }),
        ),
        h(
          "div",
          null,
          h("label", { htmlFor: "paper-exam-template-input", className: "ve-omr-label" }, "Mẫu phiếu (51–57)"),
          h(Select, {
            id: "paper-exam-template-input",
            value: newTemplateId,
            onChange: (val) => setNewTemplateId(Number(val)),
            options: EXAM_TEMPLATES.map((t) => ({
              value: t.id,
              label: `Mẫu ${t.id}: ${t.name} — ${describeExamTemplate(t)}`,
            })),
            style: { width: "100%", marginTop: 4, minHeight: 44 },
          }),
        ),
      ),
    ),
  );
}
