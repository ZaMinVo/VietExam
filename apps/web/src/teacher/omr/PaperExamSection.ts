import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Empty, Input, Modal, Popconfirm, Radio, Select, Space, Table, Tag } from "antd";
import { paperScoresCsv } from "@vietexam/core/export/paper-csv";
import { gradeExamSheet, type ConfirmedExamSheet, type ExamKey, type ExamScore } from "@vietexam/core/omr/grade";
import { EXAM_TEMPLATES } from "@vietexam/core/omr/layout";
import type { AnswerLabel, ReadErrorCode, ScannedExamSheet, TrueFalse } from "@vietexam/core/omr/types";
import type { PaperExam } from "../paperExam";
import { deletePaperExam, listPaperExams, savePaperExam, updatePaperExam } from "../storage";
import { decodeFileToSheetImage, readExamSheetInWorker } from "./omrClient";
import { PaperExamReviewModal } from "./PaperExamReviewModal";
import {
  STATEMENT_LABELS,
  createEmptyKeyDraft,
  describeExamTemplate,
  formatPoints100,
  getExamTemplate,
  keyToDraft,
  validateExamKeyDraft,
  type ExamKeyDraft,
} from "./paperExamValidation";

export interface PaperExamSectionProps {
  bankId: string;
  /** Tăng khi khôi phục sao lưu hoặc xóa dữ liệu lớp để nạp lại danh sách. */
  refreshKey?: number;
  onOpenPrintTemplate: (templateId: number) => void;
  onDataChanged?: () => void;
}

interface PendingPaperScan {
  id: string;
  fileName: string;
  thumbnailUrl: string;
  elapsedMs: number;
  sheet: ScannedExamSheet | null;
  errorCode: ReadErrorCode | "TEMPLATE_MISMATCH" | "MISSING_KEY" | null;
  errorMessage: string | null;
  needsReview: boolean;
}

interface PendingDuplicateReplace {
  scanId: string;
  confirmed: ConfirmedExamSheet;
  oldResult: ConfirmedExamSheet & { scannedAt: string };
  oldScore: ExamScore;
  newScore: ExamScore;
  changedWhileOpen?: boolean;
}

interface DraftBase {
  examId: string;
  templateId: number;
  variantCode: string;
  key: ExamKey | undefined;
  initialDraft: ExamKeyDraft;
}

function sameKeyDraft(a: ExamKeyDraft | null, b: ExamKeyDraft | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return JSON.stringify([a.part1, a.part2, a.part3]) === JSON.stringify([b.part1, b.part2, b.part3]);
}

function sameExamResult(
  a: (ConfirmedExamSheet & { scannedAt: string }) | undefined,
  b: (ConfirmedExamSheet & { scannedAt: string }) | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.variantCode === b.variantCode &&
    a.essayPoints100 === b.essayPoints100 &&
    a.scannedAt === b.scannedAt &&
    JSON.stringify([a.part1, a.part2, a.part3]) === JSON.stringify([b.part1, b.part2, b.part3])
  );
}

function isDraftBaseDirty(base: DraftBase | null, draft: ExamKeyDraft | null): boolean {
  if (!base || !draft) return false;
  // Mã đề mới chưa lưu luôn xem là đang soạn dở để không bị mất khi khôi phục kiểu Gộp.
  if (base.key === undefined) return true;
  return !sameKeyDraft(draft, base.initialDraft);
}

const ANSWER_OPTIONS: AnswerLabel[] = ["A", "B", "C", "D"];

function makeExamId(): string {
  return `paper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function downloadCsvWithBom(csvContent: string, fileName: string): void {
  const blob = new Blob(["\uFEFF", csvContent], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function sheetNeedsReview(sheet: ScannedExamSheet): boolean {
  if (sheet.blocked) return true;
  if (sheet.part1.some((q) => q.uncertain)) return true;
  if (sheet.part2.some((q) => q.statements.some((s) => s.uncertain))) return true;
  if (sheet.part3.some((q) => q.uncertain)) return true;
  if (sheet.essay?.uncertain) return true;
  return false;
}

function sameVariantKey(a: ExamKey | undefined, b: ExamKey | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return JSON.stringify([a.part1, a.part2, a.part3]) === JSON.stringify([b.part1, b.part2, b.part3]);
}

function findVariantKey(exam: PaperExam, variantCode: string): ExamKey | undefined {
  return exam.keys.find((k) => k.variantCode === variantCode)?.key;
}

function safeGrade(templateId: number, exam: PaperExam, sheet: ConfirmedExamSheet): ExamScore | null {
  const entry = exam.keys.find((k) => k.variantCode === sheet.variantCode);
  if (!entry) return null;
  try {
    return gradeExamSheet(templateId, entry.key, sheet);
  } catch {
    return null;
  }
}

export function PaperExamSection(props: PaperExamSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [exams, setExams] = useState<PaperExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedExamId, setSelectedExamId] = useState<string>("");
  const [notice, setNotice] = useState<{ type: "success" | "warning" | "error" | "info"; text: string } | null>(null);

  // Form tạo đề mới
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newTemplateId, setNewTemplateId] = useState<number>(51);
  const [createError, setCreateError] = useState<string | null>(null);

  // Đáp án theo mã đề
  const [newVariantCode, setNewVariantCode] = useState("");
  const [variantError, setVariantError] = useState<string | null>(null);
  const [activeVariantCode, setActiveVariantCode] = useState<string>("");
  const [draftKey, setDraftKey] = useState<ExamKeyDraft | null>(null);
  const [keyErrors, setKeyErrors] = useState<string[]>([]);
  const [savingKey, setSavingKey] = useState(false);

  // Quét & xem lại
  const [scanning, setScanning] = useState(false);
  const [scans, setScans] = useState<PendingPaperScan[]>([]);
  const [reviewScanId, setReviewScanId] = useState<string | null>(null);
  const [pendingDuplicate, setPendingDuplicate] = useState<PendingDuplicateReplace | null>(null);

  const selectedExamIdRef = useRef(selectedExamId);
  selectedExamIdRef.current = selectedExamId;
  const activeVariantCodeRef = useRef(activeVariantCode);
  activeVariantCodeRef.current = activeVariantCode;
  const draftKeyRef = useRef<ExamKeyDraft | null>(null);
  draftKeyRef.current = draftKey;
  const draftBaseRef = useRef<DraftBase | null>(null);

  const syncDraftFromExam = useCallback((exam: PaperExam | null, preferredVariantCode?: string, clearPending = true) => {
    setKeyErrors([]);
    setVariantError(null);
    if (clearPending) setPendingDuplicate(null);
    if (!exam) {
      setActiveVariantCode("");
      setDraftKey(null);
      draftBaseRef.current = null;
      return;
    }
    const preferred = preferredVariantCode ? exam.keys.find((k) => k.variantCode === preferredVariantCode) : undefined;
    const chosen = preferred ?? exam.keys[0];
    if (chosen) {
      const nextDraft = keyToDraft(chosen.key);
      setActiveVariantCode(chosen.variantCode);
      setDraftKey(nextDraft);
      draftBaseRef.current = {
        examId: exam.id,
        templateId: exam.templateId,
        variantCode: chosen.variantCode,
        key: chosen.key,
        initialDraft: nextDraft,
      };
    } else {
      setActiveVariantCode("");
      setDraftKey(null);
      draftBaseRef.current = null;
    }
  }, []);

  /**
   * Quy tắc chung cho mọi đường nạp lại (khôi phục, xóa điểm, xác nhận phiếu, lưu):
   * - Nháp sạch: đồng bộ theo kho (cả ô đang hiển thị và bản gốc).
   * - Nháp dở: nếu đáp án gốc không đổi thì giữ nháp; nếu đã đổi thì báo giáo viên và tải lại.
   * Trả về `true` nếu phát hiện xung đột trên nháp dở và đã hiện cảnh báo.
   */
  const applyReloadedExam = useCallback(
    (exam: PaperExam | null, options?: { clearPending?: boolean; notifyOnDirtyConflict?: boolean }): boolean => {
      const base = draftBaseRef.current;
      const currentDraft = draftKeyRef.current;
      const dirty = isDraftBaseDirty(base, currentDraft);

      if (!exam) {
        syncDraftFromExam(null, undefined, options?.clearPending ?? true);
        if (dirty && options?.notifyOnDirtyConflict !== false) {
          setNotice({
            type: "warning",
            text: "Đề phiếu giấy đang sửa đã bị xóa ở nơi khác. Đã tải lại danh sách.",
          });
          return true;
        }
        return false;
      }

      if (!base || base.examId !== exam.id || !dirty) {
        syncDraftFromExam(exam, activeVariantCodeRef.current, options?.clearPending ?? false);
        return false;
      }

      const latestBaseKey = findVariantKey(exam, base.variantCode);
      const baseUnchanged = exam.templateId === base.templateId && sameVariantKey(latestBaseKey, base.key);
      if (baseUnchanged) {
        if (options?.clearPending) setPendingDuplicate(null);
        return false;
      }

      syncDraftFromExam(exam, base.variantCode, options?.clearPending ?? true);
      if (options?.notifyOnDirtyConflict !== false) {
        setNotice({
          type: "warning",
          text: "Đáp án hoặc đề đã bị thay đổi ở nơi khác. Đã tải lại dữ liệu mới nhất, vui lòng kiểm tra trước khi lưu.",
        });
        return true;
      }
      return false;
    },
    [syncDraftFromExam],
  );

  const loadList = useCallback(async (options?: { syncDraft?: boolean }) => {
    setLoading(true);
    try {
      const list = await listPaperExams(props.bankId);
      setExams(list);
      const prevId = selectedExamIdRef.current;
      const prevMissing = Boolean(prevId && !list.some((e) => e.id === prevId));
      const nextId = prevId && !prevMissing ? prevId : (list[0]?.id ?? "");
      setSelectedExamId(nextId);
      if (options?.syncDraft) {
        const nextExam = list.find((e) => e.id === nextId) ?? null;
        if (prevMissing && isDraftBaseDirty(draftBaseRef.current, draftKeyRef.current)) {
          syncDraftFromExam(nextExam, undefined, true);
          setNotice({
            type: "warning",
            text: "Đề phiếu giấy đang sửa đã bị xóa ở nơi khác. Đã tải lại danh sách.",
          });
        } else {
          applyReloadedExam(nextExam, { clearPending: true, notifyOnDirtyConflict: true });
        }
      }
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? `Không tải được đề phiếu giấy: ${err.message}` : "Không tải được đề phiếu giấy.",
      });
    } finally {
      setLoading(false);
    }
  }, [applyReloadedExam, props.bankId, syncDraftFromExam]);

  useEffect(() => {
    void loadList({ syncDraft: true });
  }, [loadList, props.refreshKey]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) ?? null,
    [exams, selectedExamId],
  );
  const selectedTemplate = selectedExam ? getExamTemplate(selectedExam.templateId) : undefined;

  // Khi đổi đề, reset danh sách chờ quét và chọn mã đề đầu tiên
  useEffect(() => {
    if (draftBaseRef.current?.examId === (selectedExam?.id ?? "")) return;
    setScans([]);
    setReviewScanId(null);
    syncDraftFromExam(selectedExam, undefined, true);
  }, [selectedExam, selectedExam?.id, syncDraftFromExam]);

  // Đồng bộ bản nháp đáp án khi chuyển mã đề trong cùng đề
  const handleSelectVariant = (code: string) => {
    setActiveVariantCode(code);
    setKeyErrors([]);
    if (!selectedExam) return;
    const found = selectedExam.keys.find((k) => k.variantCode === code);
    const nextDraft = found ? keyToDraft(found.key) : createEmptyKeyDraft(selectedExam.templateId);
    setDraftKey(nextDraft);
    draftBaseRef.current = {
      examId: selectedExam.id,
      templateId: selectedExam.templateId,
      variantCode: code,
      key: found?.key,
      initialDraft: nextDraft,
    };
  };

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
      await savePaperExam(props.bankId, exam);
      setExams((prev) => [...prev, exam]);
      setSelectedExamId(exam.id);
      setCreateOpen(false);
      setNewTitle("");
      setNotice({ type: "success", text: `Đã tạo đề phiếu giấy "${exam.title}" (mẫu ${exam.templateId}).` });
      props.onDataChanged?.();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Không lưu được đề mới.");
    }
  };

  const handleDeleteExam = async () => {
    if (!selectedExam) return;
    try {
      await deletePaperExam(props.bankId, selectedExam.id);
      setExams((prev) => {
        const next = prev.filter((e) => e.id !== selectedExam.id);
        setSelectedExamId(next[0]?.id ?? "");
        return next;
      });
      setNotice({ type: "success", text: `Đã xóa đề phiếu giấy "${selectedExam.title}".` });
      props.onDataChanged?.();
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Không xóa được đề." });
    }
  };

  const handleAddVariant = () => {
    setVariantError(null);
    setKeyErrors([]);
    if (!selectedExam) return;
    const code = newVariantCode.trim();
    if (!/^\d{3}$/.test(code)) {
      setVariantError("Mã đề phải gồm đúng 3 chữ số (ví dụ: 101).");
      return;
    }
    if (selectedExam.keys.some((k) => k.variantCode === code) || (activeVariantCode === code && draftKey)) {
      setVariantError(`Mã đề ${code} đã có trong đề này.`);
      return;
    }
    const nextDraft = createEmptyKeyDraft(selectedExam.templateId);
    setActiveVariantCode(code);
    setDraftKey(nextDraft);
    draftBaseRef.current = {
      examId: selectedExam.id,
      templateId: selectedExam.templateId,
      variantCode: code,
      key: undefined,
      initialDraft: nextDraft,
    };
    setNewVariantCode("");
    setNotice({
      type: "info",
      text: `Đang soạn đáp án cho mã đề ${code}. Bấm "Lưu đáp án mã đề ${code}" khi điền xong.`,
    });
  };

  const handleConflict = useCallback(async (latest: PaperExam | null) => {
    await loadList({ syncDraft: true });
    setNotice({
      type: "warning",
      text: latest
        ? "Đáp án hoặc đề đã bị thay đổi ở nơi khác. Đã tải lại dữ liệu mới nhất, vui lòng kiểm tra trước khi lưu."
        : "Đề phiếu giấy đã bị xóa ở nơi khác. Đã tải lại danh sách.",
    });
  }, [loadList]);

  const handleSaveVariantKey = async () => {
    if (!selectedExam || !activeVariantCode || !draftKey) return;
    setKeyErrors([]);
    const check = validateExamKeyDraft(selectedExam.templateId, draftKey);
    if (!check.ok) {
      setKeyErrors(check.errors);
      setNotice({ type: "error", text: `Chưa lưu đáp án mã đề ${activeVariantCode}: có ${check.errors.length} mục thiếu hoặc không hợp lệ.` });
      return;
    }
    const examId = selectedExam.id;
    const base = draftBaseRef.current;
    const useBase = Boolean(base && base.examId === examId && base.variantCode === activeVariantCode);
    const expectedTemplateId = useBase ? base!.templateId : selectedExam.templateId;
    const expectedKey = useBase ? base!.key : findVariantKey(selectedExam, activeVariantCode);
    setSavingKey(true);
    try {
      const result = await updatePaperExam(props.bankId, examId, (latest) => {
        if (!latest || latest.templateId !== expectedTemplateId) return { abort: true };
        if (!sameVariantKey(findVariantKey(latest, activeVariantCode), expectedKey)) return { abort: true };
        const nextKeys = latest.keys.some((k) => k.variantCode === activeVariantCode)
          ? latest.keys.map((k) => (k.variantCode === activeVariantCode ? { variantCode: activeVariantCode, key: check.key } : k))
          : [...latest.keys, { variantCode: activeVariantCode, key: check.key }];
        return { ...latest, keys: nextKeys };
      });
      if (result.status === "aborted") {
        await handleConflict(result.latest);
        return;
      }
      setExams((prev) => prev.map((e) => (e.id === result.exam.id ? result.exam : e)));
      syncDraftFromExam(result.exam, activeVariantCode, false);
      setNotice({ type: "success", text: `Đã lưu đáp án mã đề ${activeVariantCode}.` });
      props.onDataChanged?.();
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Không lưu được đáp án." });
    } finally {
      setSavingKey(false);
    }
  };

  const handleDeleteVariant = async (code: string) => {
    if (!selectedExam) return;
    const examId = selectedExam.id;
    const base = draftBaseRef.current;
    const useBase = Boolean(base && base.examId === examId && base.variantCode === code);
    const expectedTemplateId = useBase ? base!.templateId : selectedExam.templateId;
    const expectedKey = useBase ? base!.key : findVariantKey(selectedExam, code);
    try {
      const result = await updatePaperExam(props.bankId, examId, (latest) => {
        if (!latest || latest.templateId !== expectedTemplateId) return { abort: true };
        if (!sameVariantKey(findVariantKey(latest, code), expectedKey)) return { abort: true };
        return { ...latest, keys: latest.keys.filter((k) => k.variantCode !== code) };
      });
      if (result.status === "aborted") {
        await handleConflict(result.latest);
        return;
      }
      setExams((prev) => prev.map((e) => (e.id === result.exam.id ? result.exam : e)));
      let conflictWarned = false;
      if (activeVariantCode === code) {
        syncDraftFromExam(result.exam, undefined, false);
      } else {
        conflictWarned = applyReloadedExam(result.exam, { clearPending: false, notifyOnDirtyConflict: true });
      }
      if (!conflictWarned) {
        setNotice({ type: "success", text: `Đã xóa đáp án mã đề ${code}.` });
      }
      props.onDataChanged?.();
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Không xóa được mã đề." });
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0 || !selectedExam) return;
    setScanning(true);
    setNotice(null);
    const list = Array.from(files);
    if (fileInputRef.current) fileInputRef.current.value = "";

    try {
      const added: PendingPaperScan[] = [];
      for (const file of list) {
        const id = `pscan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        try {
          const decoded = await decodeFileToSheetImage(file);
          const { result, elapsedMs } = await readExamSheetInWorker(decoded.image);
          if (!result.ok) {
            added.push({
              id,
              fileName: file.name,
              thumbnailUrl: decoded.thumbnailUrl,
              elapsedMs,
              sheet: null,
              errorCode: result.error.code,
              errorMessage: result.error.message,
              needsReview: false,
            });
            continue;
          }
          const sheet = result.sheet;
          if (sheet.templateId !== selectedExam.templateId) {
            added.push({
              id,
              fileName: file.name,
              thumbnailUrl: decoded.thumbnailUrl,
              elapsedMs,
              sheet: null,
              errorCode: "TEMPLATE_MISMATCH",
              errorMessage: `Sai mẫu phiếu: đề đang dùng mẫu ${selectedExam.templateId} nhưng ảnh là mẫu ${sheet.templateId}. Không chấm phiếu này.`,
              needsReview: false,
            });
            continue;
          }
          const hasKey = selectedExam.keys.some((k) => k.variantCode === sheet.variantCode.value);
          if (!sheet.variantCode.uncertain && !hasKey) {
            added.push({
              id,
              fileName: file.name,
              thumbnailUrl: decoded.thumbnailUrl,
              elapsedMs,
              sheet,
              errorCode: "MISSING_KEY",
              errorMessage: `Mã đề ${sheet.variantCode.value} chưa có đáp án trong đề này. Hãy thêm đáp án hoặc chọn lại mã đề khi xem lại.`,
              needsReview: true,
            });
            continue;
          }
          added.push({
            id,
            fileName: file.name,
            thumbnailUrl: decoded.thumbnailUrl,
            elapsedMs,
            sheet,
            errorCode: null,
            errorMessage: null,
            needsReview: sheetNeedsReview(sheet),
          });
        } catch (err) {
          added.push({
            id,
            fileName: file.name,
            thumbnailUrl: "",
            elapsedMs: 0,
            sheet: null,
            errorCode: "BAD_IMAGE",
            errorMessage: err instanceof Error ? err.message : "Không đọc được tệp ảnh.",
            needsReview: false,
          });
        }
      }
      setScans((prev) => [...added, ...prev]);
    } finally {
      setScanning(false);
    }
  };

  const commitConfirmedResult = async (
    scanId: string,
    confirmed: ConfirmedExamSheet,
    expectedOldResult?: ConfirmedExamSheet & { scannedAt: string },
  ) => {
    if (!selectedExam) return;
    const score = safeGrade(selectedExam.templateId, selectedExam, confirmed);
    if (!score) {
      setNotice({ type: "error", text: `Không chấm được phiếu: kiểm tra lại mã đề ${confirmed.variantCode} và đáp án.` });
      return;
    }
    const examId = selectedExam.id;
    const expectedTemplateId = selectedExam.templateId;
    const expectedKey = findVariantKey(selectedExam, confirmed.variantCode);
    const record: ConfirmedExamSheet & { scannedAt: string } = {
      ...confirmed,
      scannedAt: new Date().toISOString(),
    };
    try {
      const result = await updatePaperExam(props.bankId, examId, (latest) => {
        if (!latest || latest.templateId !== expectedTemplateId) return { abort: true };
        if (!sameVariantKey(findVariantKey(latest, confirmed.variantCode), expectedKey)) return { abort: true };
        const currentExisting = latest.results.find((r) => r.studentCode === confirmed.studentCode);
        if (currentExisting && !sameExamResult(currentExisting, expectedOldResult)) {
          return { abort: true };
        }
        const nextResults = currentExisting
          ? latest.results.map((r) => (r.studentCode === confirmed.studentCode ? record : r))
          : [...latest.results, record];
        return { ...latest, results: nextResults };
      });
      if (result.status === "aborted") {
        const latest = result.latest;
        const keyStillMatches =
          latest !== null &&
          latest.templateId === expectedTemplateId &&
          sameVariantKey(findVariantKey(latest, confirmed.variantCode), expectedKey);
        const currentExisting = keyStillMatches
          ? latest.results.find((r) => r.studentCode === confirmed.studentCode)
          : undefined;
        if (latest && keyStillMatches && currentExisting) {
          setExams((prev) => prev.map((e) => (e.id === latest.id ? latest : e)));
          applyReloadedExam(latest, { clearPending: false, notifyOnDirtyConflict: true });
          const oldScore = safeGrade(latest.templateId, latest, currentExisting) ?? {
            part1: 0,
            part2: 0,
            part3: 0,
            essay: 0,
            total: 0,
          };
          const newScore = safeGrade(latest.templateId, latest, confirmed) ?? score;
          setReviewScanId(null);
          setPendingDuplicate({
            scanId,
            confirmed,
            oldResult: currentExisting,
            oldScore,
            newScore,
            changedWhileOpen: Boolean(expectedOldResult),
          });
          return;
        }
        setReviewScanId(null);
        setPendingDuplicate(null);
        await handleConflict(latest);
        return;
      }
      setExams((prev) => prev.map((e) => (e.id === result.exam.id ? result.exam : e)));
      setScans((prev) => prev.filter((s) => s.id !== scanId));
      setReviewScanId(null);
      setPendingDuplicate(null);
      const conflictWarned = applyReloadedExam(result.exam, { clearPending: false, notifyOnDirtyConflict: true });
      if (!conflictWarned) {
        setNotice({
          type: "success",
          text: `Đã chấm SBD ${confirmed.studentCode} (mã đề ${confirmed.variantCode}): ${formatPoints100(score.total)} điểm.`,
        });
      }
      props.onDataChanged?.();
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Không lưu được kết quả." });
    }
  };

  const handleConfirmReview = (scanId: string, confirmed: ConfirmedExamSheet) => {
    if (!selectedExam) return;
    const newScore = safeGrade(selectedExam.templateId, selectedExam, confirmed);
    if (!newScore) {
      setNotice({ type: "error", text: `Mã đề ${confirmed.variantCode} chưa có đáp án hoặc dữ liệu không hợp lệ.` });
      return;
    }
    void commitConfirmedResult(scanId, confirmed);
  };

  const handleDeleteResult = async (studentCode: string) => {
    if (!selectedExam) return;
    const examId = selectedExam.id;
    try {
      const result = await updatePaperExam(props.bankId, examId, (latest) => {
        if (!latest) return { abort: true };
        return { ...latest, results: latest.results.filter((r) => r.studentCode !== studentCode) };
      });
      if (result.status === "aborted") {
        await handleConflict(result.latest);
        return;
      }
      setExams((prev) => prev.map((e) => (e.id === result.exam.id ? result.exam : e)));
      const conflictWarned = applyReloadedExam(result.exam, { clearPending: false, notifyOnDirtyConflict: true });
      if (!conflictWarned) {
        setNotice({ type: "success", text: `Đã xóa điểm của SBD ${studentCode}.` });
      }
      props.onDataChanged?.();
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Không xóa được điểm." });
    }
  };

  const handleExportCsv = () => {
    if (!selectedExam) return;
    const rows = selectedExam.results.map((r) => ({
      studentCode: r.studentCode,
      variantCode: r.variantCode,
      score: safeGrade(selectedExam.templateId, selectedExam, r) ?? {
        part1: 0,
        part2: 0,
        part3: 0,
        essay: 0,
        total: 0,
      },
    }));
    const csv = paperScoresCsv(rows);
    downloadCsvWithBom(csv, `diem-phieu-mau-${selectedExam.templateId}-${selectedExam.id}.csv`);
    setNotice({ type: "success", text: `Đã tải tệp CSV điểm (${rows.length} bài, mã UTF-8 có BOM).` });
  };

  const activeReviewScan = useMemo(
    () => scans.find((s) => s.id === reviewScanId) ?? null,
    [scans, reviewScanId],
  );

  const scoreRows = useMemo(() => {
    if (!selectedExam) return [];
    return selectedExam.results.map((r) => {
      const score = safeGrade(selectedExam.templateId, selectedExam, r) ?? {
        part1: 0,
        part2: 0,
        part3: 0,
        essay: 0,
        total: 0,
      };
      return { key: r.studentCode, studentCode: r.studentCode, variantCode: r.variantCode, score };
    });
  }, [selectedExam]);

  const validVariantCodes = selectedExam ? selectedExam.keys.map((k) => k.variantCode) : [];
  const allVariantTabs = selectedExam
    ? [
        ...selectedExam.keys.map((k) => k.variantCode),
        ...(activeVariantCode && !selectedExam.keys.some((k) => k.variantCode === activeVariantCode)
          ? [activeVariantCode]
          : []),
      ]
    : [];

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
                  onChange: (val) => setSelectedExamId(String(val)),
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
                        onClick: () => props.onOpenPrintTemplate(selectedExam.templateId),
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
                    h("span", { className: "ve-omr-hint" }, `${selectedTemplate.name} — ${describeExamTemplate(selectedTemplate)}`),
                  )
                : null,
            ),
    ),

    // Bước 1: Nhập đáp án theo mã đề
    selectedExam && selectedTemplate
      ? h(
          Card,
          {
            size: "small",
            style: { marginTop: 16 },
            title: "1. Đáp án theo mã đề (3 chữ số)",
          },
          h(
            Space,
            { direction: "vertical", size: 12, style: { width: "100%" } },
            h(
              "div",
              { style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" } },
              h(Input, {
                value: newVariantCode,
                maxLength: 3,
                placeholder: "Mã đề (vd: 101)",
                onChange: (e) => setNewVariantCode(e.target.value.replace(/\D/g, "").slice(0, 3)),
                style: { width: 150, minHeight: 40 },
                "aria-label": "Mã đề mới",
                "data-testid": "paper-variant-input",
              }),
              h(
                Button,
                {
                  onClick: handleAddVariant,
                  style: { minHeight: 40 },
                  "data-testid": "paper-variant-add-btn",
                },
                "Thêm mã đề",
              ),
              ...allVariantTabs.map((code) =>
                h(
                  Button,
                  {
                    key: code,
                    type: activeVariantCode === code ? "primary" : "default",
                    onClick: () => handleSelectVariant(code),
                    style: { minHeight: 40 },
                    "data-testid": `paper-variant-tab-${code}`,
                  },
                  `Mã ${code}`,
                ),
              ),
            ),
            variantError
              ? h(
                  "div",
                  { "data-testid": "paper-variant-error" },
                  h(Alert, {
                    type: "error",
                    showIcon: true,
                    title: variantError,
                  }),
                )
              : null,

            activeVariantCode && draftKey
              ? h(
                  "div",
                  { style: { borderTop: "1px solid var(--border, #e5e7eb)", paddingTop: 12 } },
                  h(
                    "div",
                    { style: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 } },
                    h("strong", null, `Đáp án mã đề ${activeVariantCode}`),
                    h(
                      Space,
                      { wrap: true },
                      selectedExam.keys.some((k) => k.variantCode === activeVariantCode)
                        ? h(
                            Popconfirm,
                            {
                              title: `Xóa mã đề ${activeVariantCode}?`,
                              okText: "Xóa",
                              cancelText: "Hủy",
                              okButtonProps: { danger: true },
                              onConfirm: () => void handleDeleteVariant(activeVariantCode),
                            },
                            h(Button, { size: "small", danger: true }, "Xóa mã đề"),
                          )
                        : null,
                      h(
                        Button,
                        {
                          type: "primary",
                          loading: savingKey,
                          onClick: () => void handleSaveVariantKey(),
                          style: { minHeight: 40 },
                          "data-testid": "paper-key-save-btn",
                        },
                        `Lưu đáp án mã đề ${activeVariantCode}`,
                      ),
                    ),
                  ),

                  keyErrors.length > 0
                    ? h(
                        "div",
                        { "data-testid": "paper-key-errors", style: { marginBottom: 12 } },
                        h(Alert, {
                          type: "error",
                          showIcon: true,
                          title: `Không thể lưu đáp án mã đề ${activeVariantCode}`,
                          description: h(
                            "ul",
                            { style: { margin: "4px 0 0", paddingLeft: 18 } },
                            ...keyErrors.map((e, i) => h("li", { key: i }, e)),
                          ),
                        }),
                      )
                    : null,

                  // Phần I
                  selectedTemplate.part1 > 0
                    ? h(
                        "div",
                        { style: { marginBottom: 14 } },
                        h("strong", null, `Phần I (${selectedTemplate.part1} câu — A/B/C/D)`),
                        h(
                          "div",
                          { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 8, marginTop: 8 } },
                          ...draftKey.part1.map((val, idx) =>
                            h(
                              "div",
                              { key: idx, style: { display: "flex", alignItems: "center", gap: 6 } },
                              h("span", { style: { minWidth: 44, fontSize: 13 } }, `Câu ${idx + 1}:`),
                              h(
                                Radio.Group,
                                {
                                  size: "small",
                                  value: val ?? undefined,
                                  onChange: (e) => {
                                    const next = e.target.value as AnswerLabel;
                                    setDraftKey((prev) =>
                                      prev ? { ...prev, part1: prev.part1.map((c, i) => (i === idx ? next : c)) } : prev,
                                    );
                                  },
                                  optionType: "button",
                                  buttonStyle: "solid",
                                },
                                ...ANSWER_OPTIONS.map((opt) =>
                                  h(
                                    Radio.Button,
                                    { key: opt, value: opt },
                                    opt,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      )
                    : null,

                  // Phần II
                  selectedTemplate.part2 > 0
                    ? h(
                        "div",
                        { style: { marginBottom: 14 } },
                        h("strong", null, `Phần II (${selectedTemplate.part2} câu — mỗi câu 4 ý a–d Đúng/Sai)`),
                        h(
                          Space,
                          { direction: "vertical", size: 8, style: { width: "100%", marginTop: 8 } },
                          ...draftKey.part2.map((row, qi) =>
                            h(
                              "div",
                              { key: qi, style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 } },
                              h("span", { style: { minWidth: 54, fontSize: 13, fontWeight: 600 } }, `Câu ${qi + 1}:`),
                              ...row.map((val, si) =>
                                h(
                                  "div",
                                  { key: si, style: { display: "flex", alignItems: "center", gap: 4 } },
                                  h("span", { style: { fontSize: 13 } }, `${STATEMENT_LABELS[si]})`),
                                  h(
                                    Radio.Group,
                                    {
                                      size: "small",
                                      value: val ?? undefined,
                                      onChange: (e) => {
                                        const next = e.target.value as TrueFalse;
                                        setDraftKey((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                part2: prev.part2.map((r, ri) =>
                                                  ri === qi ? r.map((c, ci) => (ci === si ? next : c)) : r,
                                                ),
                                              }
                                            : prev,
                                        );
                                      },
                                      optionType: "button",
                                      buttonStyle: "solid",
                                    },
                                    h(Radio.Button, { value: "D" }, "Đ"),
                                    h(Radio.Button, { value: "S" }, "S"),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      )
                    : null,

                  // Phần III
                  selectedTemplate.part3 > 0
                    ? h(
                        "div",
                        null,
                        h("strong", null, `Phần III (${selectedTemplate.part3} câu — trả lời ngắn tối đa 4 ký tự, dấu '-' ở cột 1, dấu ',' ở cột 2–3)`),
                        h(
                          "div",
                          { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 8, marginTop: 8 } },
                          ...draftKey.part3.map((val, idx) =>
                            h(
                              "div",
                              { key: idx, style: { display: "flex", alignItems: "center", gap: 6 } },
                              h("label", { htmlFor: `key-p3-${idx + 1}`, style: { minWidth: 44, fontSize: 13 } }, `Câu ${idx + 1}:`),
                              h(Input, {
                                id: `key-p3-${idx + 1}`,
                                value: val,
                                placeholder: "vd: -1,5",
                                onChange: (e) =>
                                  setDraftKey((prev) =>
                                    prev ? { ...prev, part3: prev.part3.map((c, i) => (i === idx ? e.target.value : c)) } : prev,
                                  ),
                                style: { width: 110, minHeight: 38 },
                                "data-testid": `key-p3-${idx + 1}`,
                              }),
                            ),
                          ),
                        ),
                      )
                    : null,
                )
              : h("p", { className: "ve-omr-hint", style: { margin: 0 } }, "Nhập mã đề 3 chữ số rồi bấm \"Thêm mã đề\" để bắt đầu nhập đáp án."),
          ),
        )
      : null,

    // Bước 2: Quét & chấm phiếu
    selectedExam && selectedTemplate
      ? h(
          Card,
          {
            size: "small",
            style: { marginTop: 16 },
            title: "2. Quét ảnh phiếu & xem lại",
            extra: h(
              Space,
              { wrap: true },
              h("input", {
                ref: fileInputRef,
                type: "file",
                accept: "image/*",
                multiple: true,
                className: "sr-only",
                "data-testid": "paper-scan-file-input",
                onChange: (e) => void handleFilesSelected(e.target.files),
              }),
              h(
                Button,
                {
                  type: "primary",
                  loading: scanning,
                  onClick: () => fileInputRef.current?.click(),
                  style: { minHeight: 40 },
                  "data-testid": "paper-scan-upload-btn",
                },
                "Chọn ảnh phiếu",
              ),
            ),
          },
          scans.length === 0
            ? h("p", { className: "ve-omr-hint", style: { margin: 0 } }, "Chọn ảnh phiếu (PNG/JPG) đã tô theo mẫu " + selectedExam.templateId + ". Mọi ô nghi ngờ, SBD/mã đề mờ hoặc điểm tự luận đều chờ bạn xác nhận trước khi chấm.")
            : h(
                "div",
                { className: "ve-omr-list" },
                ...scans.map((scan) =>
                  h(
                    "div",
                    {
                      key: scan.id,
                      className: `ve-omr-item ${scan.errorCode ? "is-error" : scan.needsReview ? "is-needs_review" : ""}`,
                      "data-testid": `paper-scan-item-${scan.fileName}`,
                    },
                    h(
                      "div",
                      { className: "ve-omr-item-main" },
                      h(
                        "div",
                        { className: "ve-omr-item-head" },
                        h("strong", null, scan.fileName),
                        scan.errorCode === "TEMPLATE_MISMATCH"
                          ? h(Tag, { color: "red" }, "Sai mẫu phiếu")
                          : scan.errorCode === "WRONG_SHEET"
                            ? h(Tag, { color: "red" }, "Sai loại phiếu")
                            : scan.errorCode === "MISSING_KEY"
                              ? h(Tag, { color: "orange" }, "Chưa có đáp án")
                              : scan.errorCode
                                ? h(Tag, { color: "red" }, "Không đọc được")
                                : scan.needsReview
                                  ? h(Tag, { color: "orange" }, "Cần xác nhận")
                                  : h(Tag, { color: "green" }, "Đọc rõ"),
                        h("span", { className: "ve-omr-elapsed" }, `${scan.elapsedMs} ms`),
                      ),
                      scan.errorMessage
                        ? h("p", { className: "ve-omr-error-msg" }, scan.errorMessage)
                        : scan.sheet
                          ? h(
                              "p",
                              { className: "ve-omr-meta" },
                              `SBD: ${scan.sheet.studentCode.value || "?"} · Mã đề: ${scan.sheet.variantCode.value || "?"}`,
                            )
                          : null,
                    ),
                    h(
                      Space,
                      { wrap: true },
                      scan.sheet
                        ? h(
                            Button,
                            {
                              type: "primary",
                              onClick: () => setReviewScanId(scan.id),
                              style: { minHeight: 40 },
                              "data-testid": `paper-scan-review-btn-${scan.fileName}`,
                            },
                            "Xem lại & chấm",
                          )
                        : null,
                      h(
                        Button,
                        {
                          onClick: () => setScans((prev) => prev.filter((s) => s.id !== scan.id)),
                          style: { minHeight: 40 },
                        },
                        "Bỏ",
                      ),
                    ),
                  ),
                ),
              ),
        )
      : null,

    // Bước 3: Bảng điểm & xuất CSV
    selectedExam && selectedTemplate
      ? h(
          Card,
          {
            size: "small",
            style: { marginTop: 16 },
            title: `3. Bảng điểm (${scoreRows.length} bài)`,
            extra: h(
              Button,
              {
                onClick: handleExportCsv,
                disabled: scoreRows.length === 0,
                style: { minHeight: 40 },
                "data-testid": "paper-export-csv-btn",
              },
              "Tải CSV điểm",
            ),
          },
          scoreRows.length === 0
            ? h(Empty, { description: "Chưa có bài nào được chấm cho đề này." })
            : h(Table, {
                size: "small",
                pagination: false,
                scroll: { x: 560 },
                dataSource: scoreRows,
                columns: [
                  { title: "SBD", dataIndex: "studentCode", key: "studentCode" },
                  { title: "Mã đề", dataIndex: "variantCode", key: "variantCode" },
                  { title: "Phần I", key: "p1", render: (_: unknown, r: unknown) => formatPoints100((r as (typeof scoreRows)[number]).score.part1) },
                  { title: "Phần II", key: "p2", render: (_: unknown, r: unknown) => formatPoints100((r as (typeof scoreRows)[number]).score.part2) },
                  { title: "Phần III", key: "p3", render: (_: unknown, r: unknown) => formatPoints100((r as (typeof scoreRows)[number]).score.part3) },
                  { title: "Tự luận", key: "essay", render: (_: unknown, r: unknown) => formatPoints100((r as (typeof scoreRows)[number]).score.essay) },
                  {
                    title: "Tổng",
                    key: "total",
                    render: (_: unknown, r: unknown) => h("strong", null, formatPoints100((r as (typeof scoreRows)[number]).score.total)),
                  },
                  {
                    title: "",
                    key: "actions",
                    width: 80,
                    render: (_: unknown, r: unknown) => {
                      const row = r as (typeof scoreRows)[number];
                      return h(
                        Popconfirm,
                        {
                          title: `Xóa điểm SBD ${row.studentCode}?`,
                          okText: "Xóa",
                          cancelText: "Hủy",
                          okButtonProps: { danger: true },
                          onConfirm: () => void handleDeleteResult(row.studentCode),
                        },
                        h(Button, { size: "small", danger: true }, "Xóa"),
                      );
                    },
                  },
                ],
              }),
        )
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

    // Modal xem lại phiếu đã quét
    selectedExam
      ? h(PaperExamReviewModal, {
          open: activeReviewScan !== null && activeReviewScan.sheet !== null,
          fileName: activeReviewScan?.fileName ?? "",
          templateId: selectedExam.templateId,
          sheet: activeReviewScan?.sheet ?? null,
          thumbnailUrl: activeReviewScan?.thumbnailUrl ?? "",
          validVariantCodes,
          onCancel: () => setReviewScanId(null),
          onConfirm: (confirmed) => {
            if (activeReviewScan) handleConfirmReview(activeReviewScan.id, confirmed);
          },
        })
      : null,

    // Modal hỏi trước khi ghi đè kết quả cùng SBD
    h(
      Modal,
      {
        open: pendingDuplicate !== null,
        title: "SBD đã có kết quả",
        onCancel: () => setPendingDuplicate(null),
        footer: [
          h(Button, { key: "cancel", onClick: () => setPendingDuplicate(null), style: { minHeight: 44 } }, "Hủy"),
          h(
            Button,
            {
              key: "replace",
              type: "primary",
              danger: true,
              onClick: () => {
                if (pendingDuplicate) {
                  void commitConfirmedResult(pendingDuplicate.scanId, pendingDuplicate.confirmed, pendingDuplicate.oldResult);
                }
              },
              style: { minHeight: 44 },
              "data-testid": "paper-duplicate-replace-btn",
            },
            "Thay kết quả cũ",
          ),
        ],
      },
      pendingDuplicate
        ? h(
            Space,
            { direction: "vertical", size: 8, style: { width: "100%" } },
            pendingDuplicate.changedWhileOpen
              ? h(Alert, {
                  type: "warning",
                  showIcon: true,
                  title: "Kết quả cũ vừa thay đổi ở nơi khác. Vui lòng kiểm tra lại trước khi thay.",
                })
              : null,
            h(
              "p",
              { style: { margin: 0 } },
              `SBD ${pendingDuplicate.confirmed.studentCode} đã có kết quả trong đề này. Bạn có muốn thay bằng bài vừa quét?`,
            ),
            h(
              "ul",
              { style: { margin: 0, paddingLeft: 18 } },
              h("li", null, `Cũ: mã đề ${pendingDuplicate.oldResult.variantCode}, ${formatPoints100(pendingDuplicate.oldScore.total)} điểm`),
              h("li", null, `Mới: mã đề ${pendingDuplicate.confirmed.variantCode}, ${formatPoints100(pendingDuplicate.newScore.total)} điểm`),
            ),
          )
        : null,
    ),
  );
}
