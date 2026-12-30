import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Empty, Input, Modal, Popconfirm, Radio, Space, Table, Tag } from "antd";
import { paperScoresCsv } from "@vietexam/core/export/paper-csv";
import { gradeExamSheet, type ConfirmedExamSheet, type ExamKey, type ExamScore } from "@vietexam/core/omr/grade";
import type { AnswerLabel, ReadErrorCode, ScannedExamSheet, TrueFalse } from "@vietexam/core/omr/types";
import type { PaperExam } from "../paperExam";
import { loadClassDataEpoch, updatePaperExam } from "../storage";
import { decodeFileToSheetImage, readExamSheetInWorker } from "./omrClient";
import { PaperExamReviewModal } from "./PaperExamReviewModal";
import {
  STATEMENT_LABELS,
  createEmptyKeyDraft,
  formatPoints100,
  getExamTemplate,
  keyToDraft,
  validateExamKeyDraft,
  type ExamKeyDraft,
} from "./paperExamValidation";

export interface PaperExamNotice {
  type: "success" | "warning" | "error" | "info";
  text: string;
}

export interface PaperExamWorkspaceProps {
  bankId: string;
  exam: PaperExam;
  onExamUpdated: (exam: PaperExam) => void;
  onConflict: (examId: string, latest: PaperExam | null) => Promise<void>;
  onNotify: (examId: string, notice: PaperExamNotice) => void;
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
  clearEpoch: number;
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
  variantCode: string;
  key: ExamKey | undefined;
  initialDraft: ExamKeyDraft;
}

const ANSWER_OPTIONS: AnswerLabel[] = ["A", "B", "C", "D"];

function sameKeyDraft(a: ExamKeyDraft | null, b: ExamKeyDraft | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return JSON.stringify([a.part1, a.part2, a.part3]) === JSON.stringify([b.part1, b.part2, b.part3]);
}

function sameVariantKey(a: ExamKey | undefined, b: ExamKey | undefined): boolean {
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

function findVariantKey(exam: PaperExam, variantCode: string): ExamKey | undefined {
  return exam.keys.find((k) => k.variantCode === variantCode)?.key;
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

function safeGrade(templateId: number, exam: PaperExam, sheet: ConfirmedExamSheet): ExamScore | null {
  const entry = exam.keys.find((k) => k.variantCode === sheet.variantCode);
  if (!entry) return null;
  try {
    return gradeExamSheet(templateId, entry.key, sheet);
  } catch {
    return null;
  }
}

function initialDraftState(exam: PaperExam): { code: string; draft: ExamKeyDraft | null; base: DraftBase | null } {
  const first = exam.keys[0];
  if (!first) return { code: "", draft: null, base: null };
  const draft = keyToDraft(first.key);
  return {
    code: first.variantCode,
    draft,
    base: { variantCode: first.variantCode, key: first.key, initialDraft: draft },
  };
}

/**
 * Không gian làm việc gắn theo đúng cặp `exam.id:exam.templateId`.
 * Mọi trạng thái tạm (nháp đáp án, bản gốc, phiếu chờ, hộp xem lại, hộp trùng SBD, lượt quét)
 * tự reset khi React remount theo `key` khi đổi kho, đổi đề hoặc đổi mẫu.
 */
export function PaperExamWorkspace(props: PaperExamWorkspaceProps) {
  const { bankId, exam, onExamUpdated, onConflict, onNotify, onDataChanged } = props;
  const selectedTemplate = getExamTemplate(exam.templateId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [initial] = useState(() => initialDraftState(exam));

  // Đáp án theo mã đề
  const [newVariantCode, setNewVariantCode] = useState("");
  const [variantError, setVariantError] = useState<string | null>(null);
  const [activeVariantCode, setActiveVariantCode] = useState<string>(initial.code);
  const [draftKey, setDraftKey] = useState<ExamKeyDraft | null>(initial.draft);
  const [keyErrors, setKeyErrors] = useState<string[]>([]);
  const [savingKey, setSavingKey] = useState(false);

  // Quét & xem lại
  const [scanning, setScanning] = useState(false);
  const [scans, setScans] = useState<PendingPaperScan[]>([]);
  const [reviewScanId, setReviewScanId] = useState<string | null>(null);
  const [pendingDuplicate, setPendingDuplicate] = useState<PendingDuplicateReplace | null>(null);

  const activeVariantCodeRef = useRef(activeVariantCode);
  activeVariantCodeRef.current = activeVariantCode;
  const draftKeyRef = useRef<ExamKeyDraft | null>(draftKey);
  draftKeyRef.current = draftKey;
  const draftBaseRef = useRef<DraftBase | null>(initial.base);

  const syncDraftFromExam = useCallback((source: PaperExam, preferredVariantCode?: string) => {
    setKeyErrors([]);
    setVariantError(null);
    const preferred = preferredVariantCode ? source.keys.find((k) => k.variantCode === preferredVariantCode) : undefined;
    const chosen = preferred ?? source.keys[0];
    if (chosen) {
      const nextDraft = keyToDraft(chosen.key);
      activeVariantCodeRef.current = chosen.variantCode;
      draftKeyRef.current = nextDraft;
      draftBaseRef.current = {
        variantCode: chosen.variantCode,
        key: chosen.key,
        initialDraft: nextDraft,
      };
      setActiveVariantCode(chosen.variantCode);
      setDraftKey(nextDraft);
    } else {
      activeVariantCodeRef.current = "";
      draftKeyRef.current = null;
      draftBaseRef.current = null;
      setActiveVariantCode("");
      setDraftKey(null);
    }
  }, []);

  // Một effect duy nhất theo [exam]: chỉ đồng bộ bản nháp đáp án, không đụng phiếu chờ hay hộp trùng SBD.
  useEffect(() => {
    const base = draftBaseRef.current;
    const currentDraft = draftKeyRef.current;

    if (!base) {
      if (exam.keys.length > 0) {
        syncDraftFromExam(exam);
      }
      return;
    }

    const dirty = isDraftBaseDirty(base, currentDraft);
    const latestBaseKey = findVariantKey(exam, base.variantCode);
    const baseUnchanged = sameVariantKey(latestBaseKey, base.key);

    if (!dirty) {
      if (!baseUnchanged || !sameKeyDraft(currentDraft, base.initialDraft)) {
        syncDraftFromExam(exam, activeVariantCodeRef.current);
      }
      return;
    }

    if (baseUnchanged) return;

    syncDraftFromExam(exam, base.variantCode);
    onNotify(exam.id, {
      type: "warning",
      text: "Đáp án hoặc đề đã bị thay đổi ở nơi khác. Đã tải lại dữ liệu mới nhất, vui lòng kiểm tra trước khi lưu.",
    });
  }, [exam, onNotify, syncDraftFromExam]);

  const handleSelectVariant = (code: string) => {
    setKeyErrors([]);
    const found = exam.keys.find((k) => k.variantCode === code);
    const nextDraft = found ? keyToDraft(found.key) : createEmptyKeyDraft(exam.templateId);
    activeVariantCodeRef.current = code;
    draftKeyRef.current = nextDraft;
    draftBaseRef.current = {
      variantCode: code,
      key: found?.key,
      initialDraft: nextDraft,
    };
    setActiveVariantCode(code);
    setDraftKey(nextDraft);
  };

  const handleAddVariant = () => {
    setVariantError(null);
    setKeyErrors([]);
    const code = newVariantCode.trim();
    if (!/^\d{3}$/.test(code)) {
      setVariantError("Mã đề phải gồm đúng 3 chữ số (ví dụ: 101).");
      return;
    }
    if (exam.keys.some((k) => k.variantCode === code) || (activeVariantCode === code && draftKey)) {
      setVariantError(`Mã đề ${code} đã có trong đề này.`);
      return;
    }
    const nextDraft = createEmptyKeyDraft(exam.templateId);
    activeVariantCodeRef.current = code;
    draftKeyRef.current = nextDraft;
    draftBaseRef.current = {
      variantCode: code,
      key: undefined,
      initialDraft: nextDraft,
    };
    setActiveVariantCode(code);
    setDraftKey(nextDraft);
    setNewVariantCode("");
    onNotify(exam.id, {
      type: "info",
      text: `Đang soạn đáp án cho mã đề ${code}. Bấm "Lưu đáp án mã đề ${code}" khi điền xong.`,
    });
  };

  const handleSaveVariantKey = async () => {
    if (!activeVariantCode || !draftKey) return;
    setKeyErrors([]);
    const variantCode = activeVariantCode;
    const check = validateExamKeyDraft(exam.templateId, draftKey);
    if (!check.ok) {
      setKeyErrors(check.errors);
      onNotify(exam.id, {
        type: "error",
        text: `Chưa lưu đáp án mã đề ${variantCode}: có ${check.errors.length} mục thiếu hoặc không hợp lệ.`,
      });
      return;
    }
    const examId = exam.id;
    const expectedTemplateId = exam.templateId;
    const base = draftBaseRef.current;
    const expectedKey =
      base && base.variantCode === variantCode ? base.key : findVariantKey(exam, variantCode);

    setSavingKey(true);
    try {
      const result = await updatePaperExam(bankId, examId, (latest) => {
        if (!latest || latest.templateId !== expectedTemplateId) return { abort: true };
        if (!sameVariantKey(findVariantKey(latest, variantCode), expectedKey)) return { abort: true };
        const nextKeys = latest.keys.some((k) => k.variantCode === variantCode)
          ? latest.keys.map((k) => (k.variantCode === variantCode ? { variantCode, key: check.key } : k))
          : [...latest.keys, { variantCode, key: check.key }];
        return { ...latest, keys: nextKeys };
      });
      if (result.status === "aborted") {
        await onConflict(examId, result.latest);
        return;
      }
      // Cập nhật bản gốc trước khi báo đề mới lên trên để effect [exam] không báo xung đột giả.
      if (mountedRef.current) {
        syncDraftFromExam(result.exam, variantCode);
      }
      onExamUpdated(result.exam);
      onNotify(examId, { type: "success", text: `Đã lưu đáp án mã đề ${variantCode}.` });
      onDataChanged?.();
    } catch (err) {
      onNotify(examId, {
        type: "error",
        text: err instanceof Error ? err.message : "Không lưu được đáp án.",
      });
    } finally {
      if (mountedRef.current) setSavingKey(false);
    }
  };

  const handleDeleteVariant = async (code: string) => {
    const examId = exam.id;
    const expectedTemplateId = exam.templateId;
    const base = draftBaseRef.current;
    const expectedKey = base && base.variantCode === code ? base.key : findVariantKey(exam, code);
    const deletingActive = activeVariantCodeRef.current === code;

    try {
      const result = await updatePaperExam(bankId, examId, (latest) => {
        if (!latest || latest.templateId !== expectedTemplateId) return { abort: true };
        if (!sameVariantKey(findVariantKey(latest, code), expectedKey)) return { abort: true };
        return { ...latest, keys: latest.keys.filter((k) => k.variantCode !== code) };
      });
      if (result.status === "aborted") {
        await onConflict(examId, result.latest);
        return;
      }
      // Cập nhật bản gốc trước khi báo đề mới lên trên khi xóa mã đề đang mở.
      if (mountedRef.current && deletingActive) {
        syncDraftFromExam(result.exam, undefined);
      }
      onExamUpdated(result.exam);
      onNotify(examId, { type: "success", text: `Đã xóa đáp án mã đề ${code}.` });
      onDataChanged?.();
    } catch (err) {
      onNotify(examId, {
        type: "error",
        text: err instanceof Error ? err.message : "Không xóa được mã đề.",
      });
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setScanning(true);
    const list = Array.from(files);
    if (fileInputRef.current) fileInputRef.current.value = "";

    const capturedTemplateId = exam.templateId;
    const capturedKeys = exam.keys;
    const clearEpoch = await loadClassDataEpoch().catch(() => 0);

    try {
      const added: PendingPaperScan[] = [];
      for (const file of list) {
        const id = `pscan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        try {
          const decoded = await decodeFileToSheetImage(file);
          if (!mountedRef.current) return;
          const { result, elapsedMs } = await readExamSheetInWorker(decoded.image);
          if (!mountedRef.current) return;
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
              clearEpoch,
            });
            continue;
          }
          const sheet = result.sheet;
          if (sheet.templateId !== capturedTemplateId) {
            added.push({
              id,
              fileName: file.name,
              thumbnailUrl: decoded.thumbnailUrl,
              elapsedMs,
              sheet: null,
              errorCode: "TEMPLATE_MISMATCH",
              errorMessage: `Sai mẫu phiếu: đề đang dùng mẫu ${capturedTemplateId} nhưng ảnh là mẫu ${sheet.templateId}. Không chấm phiếu này.`,
              needsReview: false,
              clearEpoch,
            });
            continue;
          }
          const hasKey = capturedKeys.some((k) => k.variantCode === sheet.variantCode.value);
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
              clearEpoch,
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
            clearEpoch,
          });
        } catch (err) {
          if (!mountedRef.current) return;
          added.push({
            id,
            fileName: file.name,
            thumbnailUrl: "",
            elapsedMs: 0,
            sheet: null,
            errorCode: "BAD_IMAGE",
            errorMessage: err instanceof Error ? err.message : "Không đọc được tệp ảnh.",
            needsReview: false,
            clearEpoch,
          });
        }
      }
      if (mountedRef.current) {
        setScans((prev) => [...added, ...prev]);
      }
    } finally {
      if (mountedRef.current) setScanning(false);
    }
  };

  const commitConfirmedResult = async (
    scanId: string,
    confirmed: ConfirmedExamSheet,
    expectedOldResult?: ConfirmedExamSheet & { scannedAt: string },
  ) => {
    const score = safeGrade(exam.templateId, exam, confirmed);
    if (!score) {
      onNotify(exam.id, {
        type: "error",
        text: `Không chấm được phiếu: kiểm tra lại mã đề ${confirmed.variantCode} và đáp án.`,
      });
      return;
    }
    const examId = exam.id;
    const expectedTemplateId = exam.templateId;
    const expectedKey = findVariantKey(exam, confirmed.variantCode);
    const pendingScan = scans.find((s) => s.id === scanId);
    const record: ConfirmedExamSheet & { scannedAt: string } = {
      ...confirmed,
      scannedAt: new Date().toISOString(),
    };
    try {
      const result = await updatePaperExam(
        bankId,
        examId,
        (latest) => {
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
        },
        pendingScan ? { expectedClassDataEpoch: pendingScan.clearEpoch } : undefined,
      );
      if (result.status === "aborted") {
        if (result.reason === "class_data_cleared") {
          if (mountedRef.current) {
            setScans([]);
            setReviewScanId(null);
            setPendingDuplicate(null);
          }
          if (result.latest) {
            onExamUpdated(result.latest);
          }
          onNotify(examId, {
            type: "warning",
            text: "Dữ liệu lớp đã được xóa ở nơi khác. Phiếu chờ đã bị bỏ và không ghi lại điểm.",
          });
          return;
        }
        const latest = result.latest;
        const keyStillMatches =
          latest !== null &&
          latest.templateId === expectedTemplateId &&
          sameVariantKey(findVariantKey(latest, confirmed.variantCode), expectedKey);
        const currentExisting = keyStillMatches
          ? latest.results.find((r) => r.studentCode === confirmed.studentCode)
          : undefined;
        if (latest && keyStillMatches && currentExisting) {
          onExamUpdated(latest);
          if (mountedRef.current) {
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
          }
          return;
        }
        if (mountedRef.current) {
          setReviewScanId(null);
          setPendingDuplicate(null);
        }
        await onConflict(examId, latest);
        return;
      }
      onExamUpdated(result.exam);
      if (mountedRef.current) {
        setScans((prev) => prev.filter((s) => s.id !== scanId));
        setReviewScanId(null);
        setPendingDuplicate(null);
      }
      onNotify(examId, {
        type: "success",
        text: `Đã chấm SBD ${confirmed.studentCode} (mã đề ${confirmed.variantCode}): ${formatPoints100(score.total)} điểm.`,
      });
      onDataChanged?.();
    } catch (err) {
      onNotify(examId, {
        type: "error",
        text: err instanceof Error ? err.message : "Không lưu được kết quả.",
      });
    }
  };

  const handleConfirmReview = (scanId: string, confirmed: ConfirmedExamSheet) => {
    const newScore = safeGrade(exam.templateId, exam, confirmed);
    if (!newScore) {
      onNotify(exam.id, {
        type: "error",
        text: `Mã đề ${confirmed.variantCode} chưa có đáp án hoặc dữ liệu không hợp lệ.`,
      });
      return;
    }
    void commitConfirmedResult(scanId, confirmed);
  };

  const handleDeleteResult = async (studentCode: string) => {
    const examId = exam.id;
    const expectedResult = exam.results.find((r) => r.studentCode === studentCode);
    try {
      const result = await updatePaperExam(bankId, examId, (latest) => {
        if (!latest) return { abort: true };
        const currentResult = latest.results.find((r) => r.studentCode === studentCode);
        if (!sameExamResult(currentResult, expectedResult)) return { abort: true };
        return { ...latest, results: latest.results.filter((r) => r.studentCode !== studentCode) };
      });
      if (result.status === "aborted") {
        await onConflict(examId, result.latest);
        return;
      }
      onExamUpdated(result.exam);
      onNotify(examId, { type: "success", text: `Đã xóa điểm của SBD ${studentCode}.` });
      onDataChanged?.();
    } catch (err) {
      onNotify(examId, {
        type: "error",
        text: err instanceof Error ? err.message : "Không xóa được điểm.",
      });
    }
  };

  const handleExportCsv = () => {
    const rows = exam.results.map((r) => ({
      studentCode: r.studentCode,
      variantCode: r.variantCode,
      score: safeGrade(exam.templateId, exam, r) ?? {
        part1: 0,
        part2: 0,
        part3: 0,
        essay: 0,
        total: 0,
      },
    }));
    const csv = paperScoresCsv(rows);
    downloadCsvWithBom(csv, `diem-phieu-mau-${exam.templateId}-${exam.id}.csv`);
    onNotify(exam.id, { type: "success", text: `Đã tải tệp CSV điểm (${rows.length} bài, mã UTF-8 có BOM).` });
  };

  const activeReviewScan = useMemo(
    () => scans.find((s) => s.id === reviewScanId) ?? null,
    [scans, reviewScanId],
  );

  const scoreRows = useMemo(
    () =>
      exam.results.map((r) => {
        const score = safeGrade(exam.templateId, exam, r) ?? {
          part1: 0,
          part2: 0,
          part3: 0,
          essay: 0,
          total: 0,
        };
        return { key: r.studentCode, studentCode: r.studentCode, variantCode: r.variantCode, score };
      }),
    [exam],
  );

  if (!selectedTemplate) return null;

  const validVariantCodes = exam.keys.map((k) => k.variantCode);
  const allVariantTabs = [
    ...exam.keys.map((k) => k.variantCode),
    ...(activeVariantCode && !exam.keys.some((k) => k.variantCode === activeVariantCode)
      ? [activeVariantCode]
      : []),
  ];

  return h(
    "div",
    { "data-testid": "paper-exam-workspace" },
    // Bước 1: Nhập đáp án theo mã đề
    h(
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
                {
                  style: {
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 10,
                  },
                },
                h("strong", null, `Đáp án mã đề ${activeVariantCode}`),
                h(
                  Space,
                  { wrap: true },
                  exam.keys.some((k) => k.variantCode === activeVariantCode)
                    ? (() => {
                        const affectedCount = exam.results.filter((r) => r.variantCode === activeVariantCode).length;
                        return h(
                          Popconfirm,
                          {
                            title: `Xóa mã đề ${activeVariantCode}?`,
                            description:
                              affectedCount > 0
                                ? `Có ${affectedCount} bài đã chấm theo mã đề ${activeVariantCode}. Nếu xóa mã đề này, điểm của các bài đó sẽ hiển thị là 0.`
                                : undefined,
                            okText: "Xóa",
                            cancelText: "Hủy",
                            okButtonProps: { danger: true },
                            onConfirm: () => void handleDeleteVariant(activeVariantCode),
                          },
                          h(Button, { size: "small", danger: true }, "Xóa mã đề"),
                        );
                      })()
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
                      {
                        style: {
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))",
                          gap: 8,
                          marginTop: 8,
                        },
                      },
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
                            ...ANSWER_OPTIONS.map((opt) => h(Radio.Button, { key: opt, value: opt }, opt)),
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
                    h(
                      "strong",
                      null,
                      `Phần III (${selectedTemplate.part3} câu — trả lời ngắn tối đa 4 ký tự, dấu '-' ở cột 1, dấu ',' ở cột 2–3)`,
                    ),
                    h(
                      "div",
                      {
                        style: {
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
                          gap: 8,
                          marginTop: 8,
                        },
                      },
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
          : h(
              "p",
              { className: "ve-omr-hint", style: { margin: 0 } },
              'Nhập mã đề 3 chữ số rồi bấm "Thêm mã đề" để bắt đầu nhập đáp án.',
            ),
      ),
    ),

    // Bước 2: Quét & chấm phiếu
    h(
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
        ? h(
            "p",
            { className: "ve-omr-hint", style: { margin: 0 } },
            `Chọn ảnh phiếu (PNG/JPG) đã tô theo mẫu ${exam.templateId}. Mọi ô nghi ngờ, SBD/mã đề mờ hoặc điểm tự luận đều chờ bạn xác nhận trước khi chấm.`,
          )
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
    ),

    // Bước 3: Bảng điểm & xuất CSV
    h(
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
    ),

    // Modal xem lại phiếu đã quét
    h(PaperExamReviewModal, {
      open: activeReviewScan !== null && activeReviewScan.sheet !== null,
      fileName: activeReviewScan?.fileName ?? "",
      templateId: exam.templateId,
      sheet: activeReviewScan?.sheet ?? null,
      thumbnailUrl: activeReviewScan?.thumbnailUrl ?? "",
      validVariantCodes,
      onCancel: () => setReviewScanId(null),
      onConfirm: (confirmed) => {
        if (activeReviewScan) handleConfirmReview(activeReviewScan.id, confirmed);
      },
    }),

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
              h(
                "li",
                null,
                `Cũ: mã đề ${pendingDuplicate.oldResult.variantCode}, ${formatPoints100(pendingDuplicate.oldScore.total)} điểm`,
              ),
              h(
                "li",
                null,
                `Mới: mã đề ${pendingDuplicate.confirmed.variantCode}, ${formatPoints100(pendingDuplicate.newScore.total)} điểm`,
              ),
            ),
          )
        : null,
    ),
  );
}
