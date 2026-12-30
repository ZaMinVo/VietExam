import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Input, Modal, Radio, Select, Space, Tag } from "antd";
import { analyze } from "@vietexam/core/analyze";
import { confirmedFromScan, toAttemptEvents } from "@vietexam/core/omr/events";
import type { AnswerKey, AttemptEvent, ExamVariant, ParseWarning, Question } from "@vietexam/core/schema";
import type { ConfirmedSheet, ReadErrorCode, ScannedSheet } from "@vietexam/core/omr/types";
import type { PaperAnswerSnapshot, PaperImport } from "../report/ReportView";
import type { StoredExam } from "../storage";
import {
  captureVideoFrame,
  decodeFileToSheetImage,
  normalizeStudentCode,
  readSheetInWorker,
} from "./omrClient";
import { answerNeedsReview, ScanReviewModal } from "./ScanReviewModal";
import { SheetPrintModal } from "./SheetPrintModal";
import { PaperExamSection } from "./PaperExamSection";
import { PhoneScanPanel } from "./PhoneScanPanel";
import type { PhoneScanController } from "./usePhoneScanSession";
import type { ImageLike } from "@vietexam/core/omr/types";

export type ScanItemStatus = "confirmed" | "needs_review" | "error";

export type SavePhoneItemResult = "saved" | "duplicate" | "stale";

export type SavePhoneItemFn = (
  targetBankId: string,
  item: ScannedItem,
  expectedEpoch: number,
) => Promise<SavePhoneItemResult>;

export interface ScannedItem {
  id: string;
  /** Khóa ổn định cho phiếu nhận từ điện thoại (`phone:<sessionId>:<attemptId>:<seq>`) để chống trùng khi kéo lại. */
  phoneKey?: string;
  fileName: string;
  source: "file" | "camera" | "phone";
  scannedAt?: string;
  status: ScanItemStatus;
  elapsedMs: number;
  thumbnailUrl: string;
  sheet: ScannedSheet | null;
  confirmed: ConfirmedSheet | null;
  examId?: string;
  manualConfirmed?: boolean;
  /** Phiếu được quét sau khi có đề mới trùng mã đề; chờ giáo viên xác nhận đề đang chấm cho cả đợt. */
  awaitingExamConfirm?: boolean;
  /** Phiếu đã bị hủy xác nhận do đổi đề; không bao giờ được tự duyệt lại — chỉ giáo viên bấm xác nhận. */
  needsManualReconfirm?: boolean;
  errorCode: ReadErrorCode | null;
  errorMessage: string | null;
}

export interface ScanViewProps {
  bankId: string;
  questions: Question[];
  exams: StoredExam[];
  items: ScannedItem[];
  onItemsChange: (
    bankId: string,
    updater: ScannedItem[] | ((prev: ScannedItem[]) => ScannedItem[]),
    expectedEpoch?: number,
  ) => boolean;
  getOmrEpoch?: () => number;
  onSavePhoneItem?: SavePhoneItemFn;
  phoneScan?: PhoneScanController;
  phoneScanReceiveRef?: {
    current:
      | ((
          targetBankId: string,
          fileName: string,
          image: ImageLike,
          thumbnailUrl: string,
          expectedEpoch: number,
          phoneKey: string,
        ) => Promise<SavePhoneItemResult>)
      | null;
  };
  isBankDeleted?: (bankId: string) => boolean;
  rosterText: string;
  onRosterTextChange: (text: string) => void;
  selectedExamId: string;
  onSelectedExamIdChange: (examId: string) => void;
  existingPaperImport: PaperImport | null;
  onApplyPaperImport: (paperImport: PaperImport) => void;
  onGoToImport: () => void;
  paperExamRefreshKey?: number;
  paperExamClearKey?: number;
  onPaperDataChanged?: () => void;
}

interface SavedVariantEntry {
  examId: string;
  variant: ExamVariant;
  answerKey: AnswerKey;
  examTitle: string;
}

interface DuplicateOption {
  optionId: string;
  sourceLabel: string;
  variantCode: string;
  scannedAt?: string;
  thumbnailUrl: string;
  score: number | null;
  maxScore: number;
  summary: string;
  events: AttemptEvent[];
  scanItemId?: string;
}

interface DuplicateGroupEntry {
  key: string;
  studentCode: string;
  options: DuplicateOption[];
}

interface PendingReportMerge {
  baseEvents: AttemptEvent[];
  baseScanIds: Record<string, string>;
  baseWarnings: ParseWarning[];
  incomingWarnings: ParseWarning[];
  duplicateGroups: DuplicateGroupEntry[];
  snapshot: PaperAnswerSnapshot;
}

interface PendingExamReplace {
  existingTitle: string;
  nextSnapshot: PaperAnswerSnapshot;
  incomingSheets: Array<{ item: ScannedItem & { confirmed: ConfirmedSheet }; events: AttemptEvent[] }>;
  incomingWarnings: ParseWarning[];
}

const LEGACY_CURRENT_EXAM_ID = "__current__";

function normalizeStoredExamId(examId: string | undefined): string | undefined {
  if (!examId || examId === LEGACY_CURRENT_EXAM_ID) return undefined;
  return examId;
}

/**
 * Điều kiện duy nhất cho phép tự xác nhận lại một phiếu khi chọn/xác nhận đề.
 * - Phiếu lỗi, thiếu dữ liệu ảnh, phiếu cũ "__current__", hoặc phiếu đã bị hủy xác nhận do đổi đề
 *   (needsManualReconfirm) KHÔNG BAO GIỜ được tự duyệt.
 * - Chỉ tự duyệt phiếu đang chờ xác nhận đề cả đợt (awaitingExamConfirm) hoặc phiếu quét khi chưa
 *   gắn đề và chưa từng được xác nhận.
 */
function canAutoSettleForExam(item: ScannedItem): boolean {
  if (item.source === "phone") return false;
  if (item.errorCode || item.sheet === null) return false;
  if (item.examId === LEGACY_CURRENT_EXAM_ID) return false;
  if (item.needsManualReconfirm) return false;
  if (item.awaitingExamConfirm) return true;
  return item.confirmed === null && !item.manualConfirmed && !item.examId;
}

function formatExamTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function summarizeEventsForKey(events: AttemptEvent[]): string {
  if (events.length === 0) return "Không có đáp án";
  const filled = events.filter((e) => e.selected !== null).length;
  return `${filled}/${events.length} câu đã tô`;
}

function buildFullSnapshotFromExam(exam: StoredExam, bankQuestions: Question[]): PaperAnswerSnapshot {
  const key = exam.answer_key!;
  const variants = exam.variants.filter((v) => Boolean(key.variants[v.variant_code]));
  const fullKeyVariants: AnswerKey["variants"] = {};
  for (const v of variants) {
    fullKeyVariants[v.variant_code] = key.variants[v.variant_code]!;
  }
  const byId = new Map(bankQuestions.map((q) => [q.id, q]));
  const ids = new Set<string>();
  for (const v of variants) {
    for (const item of v.items) ids.add(item.question_id);
  }
  const questions = Array.from(ids)
    .map((id) => byId.get(id))
    .filter((q): q is Question => q !== undefined);
  return {
    examId: exam.id,
    examTitle: exam.title,
    variants,
    answerKey: { exam_id: exam.id, variants: fullKeyVariants },
    questions: questions.length > 0 ? questions : bankQuestions,
  };
}

function computeSingleScore(events: AttemptEvent[], snapshot: PaperAnswerSnapshot): number | null {
  try {
    const rep = analyze(events, snapshot.answerKey, snapshot.questions, { variants: snapshot.variants });
    return rep.attempts[0]?.score ?? null;
  } catch {
    return null;
  }
}

function buildSavedVariantMap(
  effectiveExamId: string,
  exams: StoredExam[],
): { map: Map<string, SavedVariantEntry>; ambiguousCodes: Set<string> } {
  const map = new Map<string, SavedVariantEntry>();
  const ambiguousCodes = new Set<string>();

  if (effectiveExamId) {
    const chosen = exams.find((e) => e.id === effectiveExamId);
    if (chosen && chosen.answer_key && chosen.variants.length > 0) {
      for (const v of chosen.variants) {
        if (chosen.answer_key.variants[v.variant_code]) {
          map.set(v.variant_code, {
            examId: chosen.id,
            variant: v,
            answerKey: chosen.answer_key,
            examTitle: chosen.title,
          });
        }
      }
    }
    return { map, ambiguousCodes };
  }

  // Chưa chọn đề cụ thể: chỉ nhận mã đề duy nhất xuất hiện ở 1 đề đã lưu.
  // Nếu mã đề trùng ở >= 2 đề đã lưu thì đánh dấu mơ hồ và CHẶN (không bao giờ tự đoán).
  const countByCode = new Map<string, SavedVariantEntry[]>();
  for (const exam of exams) {
    if (!exam.answer_key || exam.variants.length === 0) continue;
    for (const v of exam.variants) {
      if (!exam.answer_key.variants[v.variant_code]) continue;
      const list = countByCode.get(v.variant_code) ?? [];
      list.push({
        examId: exam.id,
        variant: v,
        answerKey: exam.answer_key,
        examTitle: exam.title,
      });
      countByCode.set(v.variant_code, list);
    }
  }
  for (const [code, entries] of countByCode.entries()) {
    if (entries.length > 1) {
      ambiguousCodes.add(code);
    } else if (entries.length === 1) {
      map.set(code, entries[0]!);
    }
  }
  return { map, ambiguousCodes };
}

function parseExpectedSbds(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function countUncertainAnswers(sheet: ScannedSheet): number {
  return sheet.answers.filter(answerNeedsReview).length;
}

function sbdKey(studentCode: string): string {
  return normalizeStudentCode(studentCode);
}

let nextItemId = 1;

function nextScanId(): string {
  return `scan-${Date.now()}-${nextItemId++}`;
}

export function ScanView(props: ScanViewProps) {
  const { items, onItemsChange, rosterText, onRosterTextChange, selectedExamId, onSelectedExamIdChange } = props;
  const [scanning, setScanning] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "warning" | "error" | "info"; text: string } | null>(null);
  const [pendingMerge, setPendingMerge] = useState<PendingReportMerge | null>(null);
  const [dupChoices, setDupChoices] = useState<Record<string, string>>({});
  const [pendingExamReplace, setPendingExamReplace] = useState<PendingExamReplace | null>(null);
  const [pendingExamSwitch, setPendingExamSwitch] = useState<string | null>(null);

  // Camera state
  const [cameraActive, setCameraActive] = useState(false);
  const [printTemplateId, setPrintTemplateId] = useState<number | undefined>(undefined);
  const [scanMode, setScanMode] = useState<"classic" | "paper">("classic");
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraBlankWarning, setCameraBlankWarning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
    setCameraBlankWarning(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const examsWithKey = useMemo(
    () => props.exams.filter((e) => e.answer_key && e.variants.length > 0),
    [props.exams],
  );

  const examsById = useMemo(
    () => new Map(examsWithKey.map((e) => [e.id, e])),
    [examsWithKey],
  );

  // ADR 0008: Chỉ dùng đề đã lưu (StoredExam.id), bỏ "__current__".
  const cleanSelectedExamId = normalizeStoredExamId(selectedExamId) ?? "";

  const effectiveExamId = useMemo(() => {
    if (cleanSelectedExamId) {
      return examsById.has(cleanSelectedExamId) ? cleanSelectedExamId : "";
    }
    if (examsWithKey.length === 1) return examsWithKey[0]!.id;
    return "";
  }, [cleanSelectedExamId, examsById, examsWithKey]);

  const selectedExamDeleted = Boolean(cleanSelectedExamId && !examsById.has(cleanSelectedExamId));

  // Nếu kho chỉ có đúng 1 đề khi mở tab Chấm phiếu, lưu lại id đề đó để khi trộn thêm đề mới
  // không tự rơi về "Chưa chọn đề" và vẫn hiện cảnh báo trùng mã.
  useEffect(() => {
    if (!cleanSelectedExamId && examsWithKey.length === 1) {
      onSelectedExamIdChange(examsWithKey[0]!.id);
    }
  }, [cleanSelectedExamId, examsWithKey, onSelectedExamIdChange]);

  const examOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [];
    if (examsWithKey.length > 1 || selectedExamDeleted) {
      opts.push({ value: "", label: "— Chưa chọn đề —" });
    }
    for (const exam of examsWithKey) {
      opts.push({ value: exam.id, label: `${exam.title} · ${formatExamTime(exam.created_at)}` });
    }
    return opts;
  }, [examsWithKey, selectedExamDeleted]);

  const { map: savedVariantMap, ambiguousCodes: ambiguousVariantSet } = useMemo(
    () => buildSavedVariantMap(effectiveExamId, examsWithKey),
    [effectiveExamId, examsWithKey],
  );

  // Phát hiện có đề mới hơn đề đang chọn và trùng ít nhất 1 mã đề.
  const newerOverlappingExam = useMemo(() => {
    if (!effectiveExamId) return null;
    const selected = examsById.get(effectiveExamId);
    if (!selected || !selected.answer_key) return null;
    const selectedCodes = new Set(
      selected.variants
        .map((v) => v.variant_code)
        .filter((code) => Boolean(selected.answer_key!.variants[code])),
    );
    if (selectedCodes.size === 0) return null;
    const candidates = examsWithKey
      .filter((e) => e.id !== selected.id && e.created_at > selected.created_at)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    for (const cand of candidates) {
      if (!cand.answer_key) continue;
      const overlap = cand.variants
        .map((v) => v.variant_code)
        .filter((code) => selectedCodes.has(code) && Boolean(cand.answer_key!.variants[code]));
      if (overlap.length > 0) {
        return {
          selected,
          newer: cand,
          overlapCodes: Array.from(new Set(overlap)).sort(),
        };
      }
    }
    return null;
  }, [effectiveExamId, examsById, examsWithKey]);

  const validVariantCodes = useMemo(
    () => Array.from(savedVariantMap.keys()).sort(),
    [savedVariantMap],
  );

  const ambiguousVariantCodes = useMemo(
    () => Array.from(ambiguousVariantSet).sort(),
    [ambiguousVariantSet],
  );

  const expectedStudentCodes = useMemo(() => {
    const list = parseExpectedSbds(rosterText);
    return list.length > 0 ? list : null;
  }, [rosterText]);

  const normalizedRosterSet = useMemo(() => {
    if (!expectedStudentCodes) return null;
    return new Set(expectedStudentCodes.map(normalizeStudentCode));
  }, [expectedStudentCodes]);

  const defaultQuestionCount = useMemo(() => {
    const count =
      props.exams[0]?.variants[0]?.items.length ??
      props.questions.length;
    return count > 0 ? Math.min(50, count) : 40;
  }, [props.exams, props.questions.length]);

  const getItemMeta = useCallback(
    (item: ScannedItem) => {
      if (item.errorCode || !item.sheet) {
        return {
          status: "error" as ScanItemStatus,
          sbdRaw: "",
          sbdNorm: "",
          variant: "",
          variantKnown: false,
          variantAmbiguous: false,
          examMismatch: false,
          legacyExam: false,
          boundExamDeleted: false,
          rosterMismatch: false,
          resolvedExamId: undefined as string | undefined,
        };
      }
      const sbdRaw = item.confirmed?.studentCode ?? item.sheet.studentCode.value ?? "";
      const sbdNorm = sbdRaw ? normalizeStudentCode(sbdRaw) : "";
      const variant = (item.confirmed?.variantCode ?? item.sheet.variantCode.value ?? "").trim();
      const legacyExam = item.examId === LEGACY_CURRENT_EXAM_ID;
      const itemExamId = normalizeStoredExamId(item.examId);
      const boundExamDeleted = Boolean(itemExamId && !examsById.has(itemExamId));
      const itemExam = itemExamId ? examsById.get(itemExamId) : undefined;

      // Nếu phiếu đã gắn examId cụ thể còn tồn tại trong kho thì kiểm tra mã đề theo chính đề đó
      // (không bị đánh dấu mơ hồ khi giáo viên trộn thêm đề mới).
      const hasBoundExam = Boolean(itemExam?.answer_key?.variants[variant]);
      const variantAmbiguous = !boundExamDeleted && !hasBoundExam && variant.length > 0 && ambiguousVariantSet.has(variant);
      const variantKnown = !boundExamDeleted && (hasBoundExam || (!variantAmbiguous && variant.length > 0 && savedVariantMap.has(variant)));
      const examMismatch = Boolean(
        !boundExamDeleted && itemExamId && cleanSelectedExamId && itemExamId !== cleanSelectedExamId,
      );
      const rosterMismatch =
        normalizedRosterSet !== null &&
        (sbdNorm.length === 0 || !normalizedRosterSet.has(sbdNorm));

      let status: ScanItemStatus;
      if (
        item.needsManualReconfirm ||
        item.awaitingExamConfirm ||
        legacyExam ||
        boundExamDeleted ||
        variantAmbiguous ||
        !variantKnown ||
        examMismatch
      ) {
        status = "needs_review";
      } else if (item.manualConfirmed && item.confirmed) {
        status = "confirmed";
      } else if (rosterMismatch) {
        status = "needs_review";
      } else if (item.confirmed) {
        status = "confirmed";
      } else {
        status = "needs_review";
      }
      const resolvedExamId = boundExamDeleted ? undefined : (itemExamId ?? savedVariantMap.get(variant)?.examId);
      return {
        status,
        sbdRaw,
        sbdNorm,
        variant,
        variantKnown,
        variantAmbiguous,
        examMismatch,
        legacyExam,
        boundExamDeleted,
        rosterMismatch,
        resolvedExamId,
      };
    },
    [examsById, savedVariantMap, ambiguousVariantSet, cleanSelectedExamId, normalizedRosterSet],
  );

  const appendReadResult = useCallback(
    async (
      targetBankId: string,
      fileName: string,
      source: "file" | "camera" | "phone",
      image: { width: number; height: number; data: Uint8ClampedArray | Uint8Array },
      thumbnailUrl: string,
      jobEpoch?: number,
      phoneKey?: string,
    ): Promise<SavePhoneItemResult> => {
      const output = await readSheetInWorker(image);
      if (props.isBankDeleted?.(targetBankId)) return "stale";
      if (jobEpoch !== undefined && props.getOmrEpoch && props.getOmrEpoch() !== jobEpoch) return "stale";
      const id = nextScanId();
      const scannedAt = new Date().toISOString();
      if (!output.result.ok) {
        const entry: ScannedItem = {
          id,
          ...(phoneKey ? { phoneKey } : {}),
          fileName,
          source,
          scannedAt,
          status: "error",
          elapsedMs: output.elapsedMs,
          thumbnailUrl,
          sheet: null,
          confirmed: null,
          errorCode: output.result.error.code,
          errorMessage: output.result.error.message,
        };
        if (phoneKey && props.onSavePhoneItem && jobEpoch !== undefined) {
          return props.onSavePhoneItem(targetBankId, entry, jobEpoch);
        }
        return onItemsChange(targetBankId, (prev) => [entry, ...prev], jobEpoch) ? "saved" : "stale";
      }
      const sheet = output.result.sheet;
      const hasReviewAnswers = sheet.answers.some(answerNeedsReview);
      const rawSettled = hasReviewAnswers ? null : (confirmedFromScan(sheet) ?? null);
      const code = rawSettled?.variantCode.trim() ?? "";
      const variantEntry = code && !ambiguousVariantSet.has(code) ? savedVariantMap.get(code) : undefined;
      const variantKnown = Boolean(variantEntry);
      const sbdNorm = rawSettled ? normalizeStudentCode(rawSettled.studentCode) : "";
      const rosterMismatch =
        rawSettled && normalizedRosterSet !== null
          ? sbdNorm.length === 0 || !normalizedRosterSet.has(sbdNorm)
          : false;
      const needsBatchExamAck = Boolean(newerOverlappingExam);
      const requiresPhoneReview = source === "phone";
      const settled =
        !requiresPhoneReview && rawSettled && variantKnown && !rosterMismatch && !needsBatchExamAck
          ? rawSettled
          : null;
      const entry: ScannedItem = {
        id,
        ...(phoneKey ? { phoneKey } : {}),
        fileName,
        source,
        scannedAt,
        status: settled ? "confirmed" : "needs_review",
        elapsedMs: output.elapsedMs,
        thumbnailUrl,
        sheet,
        confirmed: settled,
        examId: settled && variantEntry ? variantEntry.examId : undefined,
        ...(needsBatchExamAck ? { awaitingExamConfirm: true } : {}),
        errorCode: null,
        errorMessage: null,
      };
      if (phoneKey && props.onSavePhoneItem && jobEpoch !== undefined) {
        return props.onSavePhoneItem(targetBankId, entry, jobEpoch);
      }
      return onItemsChange(targetBankId, (prev) => [entry, ...prev], jobEpoch) ? "saved" : "stale";
    },
    [onItemsChange, props, savedVariantMap, ambiguousVariantSet, normalizedRosterSet, newerOverlappingExam],
  );

  useEffect(() => {
    const ref = props.phoneScanReceiveRef;
    if (!ref) return;
    ref.current = async (targetBankId, fileName, image, thumbnailUrl, expectedEpoch, phoneKey) =>
      appendReadResult(targetBankId, fileName, "phone", image, thumbnailUrl, expectedEpoch, phoneKey);
    return () => {
      ref.current = null;
    };
  }, [props.phoneScanReceiveRef, appendReadResult]);

  const handleFilesSelected = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const jobBankId = props.bankId;
      const jobEpoch = props.getOmrEpoch?.();
      const isStale = () =>
        Boolean(props.isBankDeleted?.(jobBankId)) ||
        (jobEpoch !== undefined && props.getOmrEpoch !== undefined && props.getOmrEpoch() !== jobEpoch);
      setNotice(null);
      setScanning(true);
      try {
        for (const file of Array.from(fileList)) {
          if (isStale()) break;
          try {
            const decoded = await decodeFileToSheetImage(file);
            if (isStale()) break;
            await appendReadResult(jobBankId, file.name, "file", decoded.image, decoded.thumbnailUrl, jobEpoch);
          } catch (err) {
            if (isStale()) break;
            const id = nextScanId();
            const ok = onItemsChange(
              jobBankId,
              (prev) => [
                {
                  id,
                  fileName: file.name,
                  source: "file",
                  scannedAt: new Date().toISOString(),
                  status: "error",
                  elapsedMs: 0,
                  thumbnailUrl: "",
                  sheet: null,
                  confirmed: null,
                  errorCode: "BAD_IMAGE",
                  errorMessage: err instanceof Error ? err.message : "Không đọc được tệp ảnh này.",
                },
                ...prev,
              ],
              jobEpoch,
            );
            if (!ok) break;
          }
        }
      } finally {
        setScanning(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (captureInputRef.current) captureInputRef.current.value = "";
      }
    },
    [appendReadResult, onItemsChange, props],
  );

  const handleStartCamera = useCallback(async () => {
    setCameraError(null);
    setCameraBlankWarning(false);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Trình duyệt không hỗ trợ bật camera trực tiếp (thường gặp khi mở bằng địa chỉ HTTP). Bạn vẫn có thể chọn ảnh hoặc chụp bằng nút 'Chụp ảnh bằng máy'.",
      );
      return;
    }
    setCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          void video.play().catch(() => {
            // Một số trình duyệt tự phát khi có user gesture.
          });
        }
      });
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Bạn chưa cấp quyền camera. Hãy cho phép camera trong cài đặt trình duyệt hoặc dùng nút tải ảnh."
          : "Không mở được camera. Hãy kiểm tra thiết bị hoặc dùng nút tải ảnh.";
      setCameraError(msg);
    } finally {
      setCameraStarting(false);
    }
  }, []);

  const handleCaptureCamera = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    setNotice(null);
    const frame = captureVideoFrame(video);
    if (!frame) {
      setCameraBlankWarning(true);
      setNotice({ type: "info", text: "Camera chưa gửi hình ảnh. Hãy đợi thêm một chút rồi bấm chụp lại." });
      return;
    }
    if (frame.isBlank) {
      // Electron desktop có thể trả khung đen trước khi người dùng bấm Cho phép quyền camera.
      setCameraBlankWarning(true);
      setNotice({
        type: "info",
        text: "Đang nhận khung đen từ camera (có thể hệ thống đang chờ cấp quyền). Vui lòng đợi hình ảnh rõ rồi bấm chụp lại.",
      });
      return;
    }
    setCameraBlankWarning(false);
    const jobBankId = props.bankId;
    const jobEpoch = props.getOmrEpoch?.();
    setScanning(true);
    try {
      const label = `Camera ${new Date().toLocaleTimeString("vi-VN")}`;
      await appendReadResult(jobBankId, label, "camera", frame.image, frame.thumbnailUrl, jobEpoch);
    } finally {
      setScanning(false);
    }
  }, [appendReadResult, props]);

  const handleRemoveItem = useCallback(
    (id: string) => {
      onItemsChange(props.bankId, (prev) => prev.filter((item) => item.id !== id));
      setReviewId((prev) => (prev === id ? null : prev));
    },
    [onItemsChange, props.bankId],
  );

  const handleConfirmReview = useCallback(
    (id: string, confirmed: ConfirmedSheet) => {
      const entry = savedVariantMap.get(confirmed.variantCode.trim());
      onItemsChange(props.bankId, (prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                status: "confirmed",
                confirmed,
                examId: entry?.examId ?? (effectiveExamId || undefined),
                manualConfirmed: true,
                awaitingExamConfirm: false,
                needsManualReconfirm: false,
              }
            : item,
        ),
      );
      setReviewId(null);
    },
    [onItemsChange, props.bankId, savedVariantMap, effectiveExamId],
  );

  const derived = useMemo(
    () => items.map((item) => ({ item, meta: getItemMeta(item) })),
    [items, getItemMeta],
  );

  const duplicateBatchKeys = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of derived) {
      if (d.meta.status === "error" || !d.meta.sbdNorm) continue;
      const key = sbdKey(d.meta.sbdNorm);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [key, count] of counts.entries()) {
      if (count > 1) dups.add(key);
    }
    return dups;
  }, [derived]);

  const stats = useMemo(() => {
    const confirmed = derived.filter((d) => d.meta.status === "confirmed" && d.item.confirmed !== null).length;
    const needsReview = derived.filter((d) => d.meta.status === "needs_review").length;
    const errors = derived.filter((d) => d.meta.status === "error").length;
    return { total: items.length, confirmed, needsReview, errors };
  }, [derived, items.length]);

  const phoneBatchApprovable = useMemo(() => {
    if (newerOverlappingExam) return new Map<string, { confirmed: ConfirmedSheet; examId: string }>();
    const out = new Map<string, { confirmed: ConfirmedSheet; examId: string }>();
    for (const { item, meta } of derived) {
      if (item.source !== "phone" || meta.status !== "needs_review") continue;
      if (item.errorCode || !item.sheet || item.sheet.blocked) continue;
      if (item.awaitingExamConfirm || item.needsManualReconfirm) continue;
      if (meta.legacyExam || meta.boundExamDeleted || meta.variantAmbiguous || !meta.variantKnown) continue;
      if (meta.rosterMismatch) continue;
      if (item.sheet.answers.some(answerNeedsReview)) continue;
      const rawSettled = confirmedFromScan(item.sheet);
      if (!rawSettled) continue;
      const variantEntry = savedVariantMap.get(rawSettled.variantCode.trim());
      if (!variantEntry) continue;
      out.set(item.id, { confirmed: rawSettled, examId: variantEntry.examId });
    }
    return out;
  }, [derived, newerOverlappingExam, savedVariantMap]);

  const approvePhoneBatch = useCallback(() => {
    if (phoneBatchApprovable.size === 0) return;
    onItemsChange(props.bankId, (prev) =>
      prev.map((item) => {
        const hit = phoneBatchApprovable.get(item.id);
        if (!hit) return item;
        return {
          ...item,
          status: "confirmed",
          confirmed: hit.confirmed,
          examId: hit.examId,
          manualConfirmed: true,
          awaitingExamConfirm: false,
          needsManualReconfirm: false,
        };
      }),
    );
  }, [phoneBatchApprovable, onItemsChange, props.bankId]);

  const settleWaitingItemsForExam = useCallback(
    (list: ScannedItem[], targetExamId: string): ScannedItem[] => {
      if (!targetExamId) {
        return list.map((item) =>
          item.awaitingExamConfirm ? { ...item, awaitingExamConfirm: false } : item,
        );
      }
      const { map: targetVariantMap, ambiguousCodes: targetAmbiguous } = buildSavedVariantMap(
        targetExamId,
        examsWithKey,
      );
      return list.map((item) => {
        if (!canAutoSettleForExam(item)) {
          return item.awaitingExamConfirm ? { ...item, awaitingExamConfirm: false } : item;
        }
        const hasReviewAnswers = item.sheet!.answers.some(answerNeedsReview);
        const rawSettled = hasReviewAnswers ? null : (confirmedFromScan(item.sheet!) ?? null);
        const code = rawSettled?.variantCode.trim() ?? "";
        const variantEntry = code && !targetAmbiguous.has(code) ? targetVariantMap.get(code) : undefined;
        const variantKnown = Boolean(variantEntry);
        const sbdNorm = rawSettled ? normalizeStudentCode(rawSettled.studentCode) : "";
        const rosterMismatch =
          rawSettled && normalizedRosterSet !== null
            ? sbdNorm.length === 0 || !normalizedRosterSet.has(sbdNorm)
            : false;
        const settled = rawSettled && variantKnown && !rosterMismatch ? rawSettled : null;
        return {
          ...item,
          awaitingExamConfirm: false,
          status: settled ? "confirmed" : "needs_review",
          confirmed: settled,
          examId: settled && variantEntry ? variantEntry.examId : undefined,
        };
      });
    },
    [examsWithKey, normalizedRosterSet],
  );

  const handleExamSelectChange = useCallback(
    (nextExamId: string) => {
      if (nextExamId === effectiveExamId) return;
      const hasConfirmedFromOtherExam = items.some(
        (item) =>
          item.confirmed !== null &&
          !item.needsManualReconfirm &&
          item.examId !== LEGACY_CURRENT_EXAM_ID &&
          item.examId !== nextExamId,
      );
      if (hasConfirmedFromOtherExam) {
        setPendingExamSwitch(nextExamId);
        return;
      }
      onSelectedExamIdChange(nextExamId);
      if (nextExamId && items.some(canAutoSettleForExam)) {
        onItemsChange(props.bankId, (prev) => settleWaitingItemsForExam(prev, nextExamId));
      }
    },
    [effectiveExamId, items, onSelectedExamIdChange, onItemsChange, props.bankId, settleWaitingItemsForExam],
  );

  const confirmExamBatch = useCallback(() => {
    if (!effectiveExamId) return;
    onItemsChange(props.bankId, (prev) => settleWaitingItemsForExam(prev, effectiveExamId));
  }, [effectiveExamId, onItemsChange, props.bankId, settleWaitingItemsForExam]);

  const confirmExamSwitch = useCallback(() => {
    if (pendingExamSwitch === null) return;
    const nextExamId = pendingExamSwitch;
    setPendingExamSwitch(null);
    onSelectedExamIdChange(nextExamId);
    onItemsChange(props.bankId, (prev) => {
      const cleared = prev.map((item) => {
        if (
          !item.confirmed ||
          item.needsManualReconfirm ||
          item.examId === LEGACY_CURRENT_EXAM_ID ||
          item.examId === nextExamId
        ) {
          return item;
        }
        return {
          ...item,
          status: "needs_review" as ScanItemStatus,
          // Giữ item.confirmed để không mất phần sửa tay (SBD, câu trả lời) khi đổi đề;
          // đánh dấu needsManualReconfirm để không bao giờ tự duyệt lại.
          examId: undefined,
          manualConfirmed: false,
          awaitingExamConfirm: false,
          needsManualReconfirm: true,
        };
      });
      return settleWaitingItemsForExam(cleared, nextExamId);
    });
  }, [pendingExamSwitch, onSelectedExamIdChange, onItemsChange, props.bankId, settleWaitingItemsForExam]);

  const finalizeReportMerge = useCallback(
    (merge: PendingReportMerge, choices: Record<string, string>) => {
      const resolvedEvents: AttemptEvent[] = [...merge.baseEvents];
      const nextScanIds: Record<string, string> = { ...merge.baseScanIds };

      for (const group of merge.duplicateGroups) {
        const pickedId = choices[group.key] ?? group.options[0]?.optionId;
        const chosen = group.options.find((opt) => opt.optionId === pickedId) ?? group.options[0];
        if (!chosen) continue;
        resolvedEvents.push(...chosen.events);
        if (chosen.scanItemId) {
          for (const ev of chosen.events) {
            nextScanIds[ev.attempt_id] = chosen.scanItemId;
          }
        }
      }

      const uniqueStudents = new Set(
        resolvedEvents.map((e) => sbdKey(e.student_code)),
      ).size;
      props.onApplyPaperImport({
        fileName: `Chấm phiếu (${uniqueStudents} phiếu)`,
        events: resolvedEvents,
        warnings: [...merge.baseWarnings, ...merge.incomingWarnings],
        snapshot: merge.snapshot,
        attemptScanIds: nextScanIds,
      });
      setPendingMerge(null);
      setDupChoices({});
    },
    [props],
  );

  const buildMergeAndApply = useCallback(
    (
      snapshot: PaperAnswerSnapshot,
      incomingSheets: Array<{ item: ScannedItem & { confirmed: ConfirmedSheet }; events: AttemptEvent[] }>,
      incomingWarnings: ParseWarning[],
      existingSameExam: PaperImport | null,
    ) => {
      // ADR 0008 (Sửa đổi 24/12): khóa trùng là SBD (bất kể mã đề); gửi lại cùng ScannedItem.id
      // thì bỏ bản cũ của phiếu đó ở mọi SBD (kể cả khi SBD đã sửa).
      const allIncomingScanIds = new Set(incomingSheets.map((s) => s.item.id));
      const groupedIncoming = new Map<
        string,
        Array<{ item: ScannedItem & { confirmed: ConfirmedSheet }; events: AttemptEvent[] }>
      >();
      for (const r of incomingSheets) {
        const first = r.events[0]!;
        const key = sbdKey(first.student_code);
        const list = groupedIncoming.get(key) ?? [];
        list.push(r);
        groupedIncoming.set(key, list);
      }

      const existingScanIds = existingSameExam?.attemptScanIds ?? {};
      const groupedExisting = new Map<string, AttemptEvent[][]>();
      if (existingSameExam) {
        const byAttempt = new Map<string, AttemptEvent[]>();
        for (const ev of existingSameExam.events) {
          const list = byAttempt.get(ev.attempt_id) ?? [];
          list.push(ev);
          byAttempt.set(ev.attempt_id, list);
        }
        for (const list of byAttempt.values()) {
          const first = list[0]!;
          const prevScanId = existingScanIds[first.attempt_id];
          if (prevScanId && allIncomingScanIds.has(prevScanId)) {
            continue;
          }
          const key = sbdKey(first.student_code);
          const sheetsForKey = groupedExisting.get(key) ?? [];
          sheetsForKey.push(list);
          groupedExisting.set(key, sheetsForKey);
        }
      }

      const baseEvents: AttemptEvent[] = [];
      const baseScanIds: Record<string, string> = {};
      const duplicateGroups: DuplicateGroupEntry[] = [];

      for (const [key, exSheets] of groupedExisting.entries()) {
        if (!groupedIncoming.has(key)) {
          for (const list of exSheets) {
            baseEvents.push(...list);
            const attemptId = list[0]?.attempt_id;
            if (attemptId && existingScanIds[attemptId]) {
              baseScanIds[attemptId] = existingScanIds[attemptId]!;
            }
          }
        }
      }

      for (const [key, inSheets] of groupedIncoming.entries()) {
        const exSheets = groupedExisting.get(key) ?? [];
        const options: DuplicateOption[] = [];
        for (let i = 0; i < exSheets.length; i++) {
          const events = exSheets[i]!;
          const first = events[0]!;
          const prevScanId = existingScanIds[first.attempt_id];
          options.push({
            optionId: `existing-${i}`,
            sourceLabel: "Trong Báo cáo",
            variantCode: first.variant_code,
            thumbnailUrl: "",
            score: computeSingleScore(events, existingSameExam!.snapshot),
            maxScore: events.length,
            summary: summarizeEventsForKey(events),
            events,
            ...(prevScanId ? { scanItemId: prevScanId } : {}),
          });
        }
        for (let i = 0; i < inSheets.length; i++) {
          const entry = inSheets[i]!;
          const first = entry.events[0]!;
          options.push({
            optionId: `incoming-${entry.item.id}-${i}`,
            sourceLabel: entry.item.fileName,
            variantCode: first.variant_code,
            scannedAt: entry.item.scannedAt,
            thumbnailUrl: entry.item.thumbnailUrl,
            score: computeSingleScore(entry.events, snapshot),
            maxScore: entry.events.length,
            summary: summarizeEventsForKey(entry.events),
            events: entry.events,
            scanItemId: entry.item.id,
          });
        }

        if (options.length === 1) {
          const only = options[0]!;
          baseEvents.push(...only.events);
          if (only.scanItemId) {
            for (const ev of only.events) {
              baseScanIds[ev.attempt_id] = only.scanItemId;
            }
          }
        } else if (options.length >= 2) {
          const first = options[0]!.events[0]!;
          duplicateGroups.push({
            key,
            studentCode: first.student_code,
            options,
          });
        }
      }

      const merge: PendingReportMerge = {
        baseEvents,
        baseScanIds,
        baseWarnings: existingSameExam?.warnings ?? [],
        incomingWarnings,
        duplicateGroups,
        snapshot,
      };

      if (duplicateGroups.length > 0) {
        const initialChoices: Record<string, string> = {};
        for (const group of duplicateGroups) {
          initialChoices[group.key] = group.options[0]!.optionId;
        }
        setDupChoices(initialChoices);
        setPendingMerge(merge);
        return;
      }
      finalizeReportMerge(merge, {});
    },
    [finalizeReportMerge],
  );

  const handleSendToReport = useCallback(() => {
    if (props.questions.length === 0) {
      setNotice({
        type: "warning",
        text: "Chưa có đề thi trong kho câu hỏi. Hãy tải đề lên trước khi chuyển sang Báo cáo.",
      });
      return;
    }
    const confirmedEntries = derived
      .filter((d): d is { item: ScannedItem & { confirmed: ConfirmedSheet }; meta: ReturnType<typeof getItemMeta> } =>
        d.meta.status === "confirmed" && d.item.confirmed !== null,
      )
      .slice()
      .reverse();

    if (confirmedEntries.length === 0) {
      setNotice({
        type: "warning",
        text: "Chưa có phiếu nào đã xác nhận để chấm.",
      });
      return;
    }

    // ADR 0008: Mỗi phiếu gắn examId cụ thể của đề đã lưu; một bảng chỉ thuộc 1 đề.
    let batchExamId = "";
    let batchExam: StoredExam | undefined;

    for (const { item, meta } of confirmedEntries) {
      const code = item.confirmed.variantCode.trim();
      const targetExamId = meta.resolvedExamId;
      if (!targetExamId) {
        if (ambiguousVariantSet.has(code)) {
          setNotice({
            type: "error",
            text: `Mã đề ${code} có ở nhiều đề đã lưu — hãy chọn đúng đề ở mục "Chấm theo đề" trước khi chuyển sang Báo cáo.`,
          });
        } else {
          setNotice({
            type: "error",
            text: `Không tìm thấy đáp án cho mã đề ${code} — hãy mở đúng đề đã trộn.`,
          });
        }
        return;
      }
      const exam = examsById.get(targetExamId);
      const variant = exam?.variants.find((v) => v.variant_code === code);
      const key = exam?.answer_key?.variants[code];
      if (!exam || !variant || !key) {
        setNotice({
          type: "error",
          text: `Không tìm thấy đáp án cho mã đề ${code} — hãy mở đúng đề đã trộn.`,
        });
        return;
      }
      if (batchExamId && batchExamId !== exam.id) {
        setNotice({
          type: "error",
          text: "Các phiếu đã xác nhận đang thuộc nhiều đề khác nhau. Một bảng báo cáo chỉ thuộc một đề — hãy chọn cùng một đề ở mục \"Chấm theo đề\".",
        });
        return;
      }
      batchExamId = exam.id;
      batchExam = exam;
    }

    if (!batchExam) {
      setNotice({ type: "error", text: "Chưa xác định được đề đã lưu để chấm." });
      return;
    }

    // Luôn chụp đáp án của MỌI mã đề trong StoredExam để đợt sau gửi mã khác không làm mất bài cũ.
    const snapshot = buildFullSnapshotFromExam(batchExam, props.questions);

    // Gọi toAttemptEvents TỪNG PHIẾU một: tránh hành vi ghi đè im lặng các phiếu trùng SBD trong packages/core.
    const perSheetResults = confirmedEntries.map(({ item }) => {
      const parsed = toAttemptEvents([item.confirmed], snapshot.answerKey, snapshot.variants);
      return {
        item,
        events: parsed.events,
        warnings: parsed.warnings,
      };
    });
    const allWarnings = perSheetResults.flatMap((r) => r.warnings);
    const nonEmptySheets = perSheetResults
      .filter((r) => r.events.length > 0)
      .map(({ item, events }) => ({ item, events }));
    if (nonEmptySheets.length === 0) {
      setNotice({
        type: "error",
        text: allWarnings[0]?.message || "Không tạo được bài làm hợp lệ từ các phiếu đã xác nhận.",
      });
      return;
    }

    // ADR 0008 (4): Bảng bài giấy hiện có thuộc đề khác → hỏi "Thay cả bảng?" / Hủy.
    const existing = props.existingPaperImport;
    if (existing && existing.events.length > 0 && existing.snapshot.examId !== snapshot.examId) {
      setPendingExamReplace({
        existingTitle: existing.snapshot.examTitle,
        nextSnapshot: snapshot,
        incomingSheets: nonEmptySheets,
        incomingWarnings: allWarnings,
      });
      return;
    }

    buildMergeAndApply(snapshot, nonEmptySheets, allWarnings, existing);
  }, [derived, props, ambiguousVariantSet, examsById, buildMergeAndApply]);

  const activeReview = useMemo(
    () => items.find((item) => item.id === reviewId) ?? null,
    [items, reviewId],
  );

  return h(
    "div",
    { className: "ve-omr-root", "data-testid": "scan-view" },
    h(
      "div",
      { className: "ve-omr-header" },
      h(
        "div",
        { className: "ve-omr-header-text" },
        h("h1", { className: "ve-page-title" }, "Chấm phiếu trắc nghiệm"),
        h(
          "p",
          { className: "ve-page-subtitle" },
          "In phiếu A4 của VietExam, chụp hoặc tải ảnh phiếu đã tô. Mọi câu không chắc, SBD hoặc mã đề mờ đều chờ bạn xác nhận trước khi chấm.",
        ),
      ),
      h(
        Space,
        { wrap: true },
        h(
          Button,
          {
            onClick: () => {
              setPrintTemplateId(undefined);
              setPrintOpen(true);
            },
            style: { minHeight: 44 },
            "data-testid": "omr-open-print-btn",
          },
          "In phiếu A4",
        ),
        props.questions.length === 0
          ? h(
              Button,
              { type: "link", onClick: props.onGoToImport, style: { minHeight: 44 } },
              "Tải đề lên trước",
            )
          : null,
      ),
    ),

    h(
      "div",
      { style: { marginBottom: 16 } },
      h(
        Radio.Group,
        {
          value: scanMode,
          onChange: (e) => setScanMode(e.target.value as "classic" | "paper"),
          optionType: "button",
          buttonStyle: "solid",
          "aria-label": "Loại phiếu trả lời",
        },
        h(Radio.Button, { value: "classic" }, "Phiếu 1–50 câu (ABCD)"),
        h(Radio.Button, { value: "paper" }, "Phiếu THPT & định kỳ (thử nghiệm)"),
      ),
    ),

    scanMode === "paper"
      ? h(PaperExamSection, {
          bankId: props.bankId,
          refreshKey: props.paperExamRefreshKey,
          clearKey: props.paperExamClearKey,
          onOpenPrintTemplate: (templateId: number) => {
            setPrintTemplateId(templateId);
            setPrintOpen(true);
          },
          onDataChanged: props.onPaperDataChanged,
        })
      : h(
          "div",
          null,

    props.questions.length === 0
      ? h(Alert, {
          type: "info",
          showIcon: true,
          style: { marginBottom: 16 },
          title: "Bạn vẫn có thể in phiếu A4 và quét thử ảnh ngay bây giờ. Để chuyển kết quả sang Báo cáo, hãy tải đề thi lên ở bước 1.",
        })
      : validVariantCodes.length === 0
        ? h(Alert, {
            type: "warning",
            showIcon: true,
            style: { marginBottom: 16 },
            title: "Chưa có đề đã trộn nào được lưu trong kho này. Hãy trộn và lưu đề ở bước 2 trước khi chấm phiếu để tránh chấm sai đáp án.",
          })
        : null,

    notice
      ? h(Alert, {
          type: notice.type,
          showIcon: true,
          closable: true,
          onClose: () => setNotice(null),
          style: { marginBottom: 16 },
          title: notice.text,
        })
      : null,

    h(
      "div",
      { className: "ve-omr-inputs" },
      h(
        Card,
        { title: "Tải ảnh phiếu có sẵn", size: "small" },
        h(
          Space,
          { direction: "vertical", size: 10, style: { width: "100%" } },
          h(
            "p",
            { className: "ve-omr-hint" },
            "Chọn một hoặc nhiều ảnh phiếu đã chụp (PNG, JPG). Hệ thống đọc trên máy bạn, không tải ảnh lên mạng.",
          ),
          h("input", {
            ref: fileInputRef,
            type: "file",
            accept: "image/*",
            multiple: true,
            className: "sr-only",
            "data-testid": "omr-file-input",
            onChange: (e) => void handleFilesSelected(e.target.files),
          }),
          h("input", {
            ref: captureInputRef,
            type: "file",
            accept: "image/*",
            capture: "environment",
            className: "sr-only",
            "data-testid": "omr-capture-input",
            onChange: (e) => void handleFilesSelected(e.target.files),
          }),
          h(
            Space,
            { wrap: true },
            h(
              Button,
              {
                type: "primary",
                loading: scanning,
                onClick: () => fileInputRef.current?.click(),
                style: { minHeight: 44 },
              },
              "Chọn ảnh phiếu",
            ),
            h(
              Button,
              {
                disabled: scanning,
                onClick: () => captureInputRef.current?.click(),
                style: { minHeight: 44 },
              },
              "Chụp bằng camera máy",
            ),
          ),
        ),
      ),

      h(
        Card,
        { title: "Dùng camera / webcam trực tiếp", size: "small" },
        h(
          Space,
          { direction: "vertical", size: 10, style: { width: "100%" } },
          cameraError ? h(Alert, { type: "warning", showIcon: true, title: cameraError }) : null,
          cameraActive
            ? h(
                "div",
                { className: "ve-omr-camera-box" },
                h("video", {
                  ref: videoRef,
                  playsInline: true,
                  muted: true,
                  className: "ve-omr-video",
                }),
                cameraBlankWarning
                  ? h(
                      "div",
                      { className: "ve-omr-camera-status" },
                      "Đang chờ camera sẵn sàng (hệ thống có thể đang hỏi quyền)...",
                    )
                  : null,
              )
            : h(
                "p",
                { className: "ve-omr-hint" },
                "Đặt phiếu phẳng dưới ánh sáng đều, thấy đủ 4 ô vuông đen ở 4 góc.",
              ),
          h(
            Space,
            { wrap: true },
            !cameraActive
              ? h(
                  Button,
                  {
                    loading: cameraStarting,
                    onClick: () => void handleStartCamera(),
                    style: { minHeight: 44 },
                  },
                  "Bật camera",
                )
              : h(
                  Space,
                  { wrap: true },
                  h(
                    Button,
                    {
                      type: "primary",
                      loading: scanning,
                      onClick: () => void handleCaptureCamera(),
                      style: { minHeight: 44 },
                    },
                    "Chụp & đọc phiếu",
                  ),
                  h(
                    Button,
                    { onClick: stopCamera, style: { minHeight: 44 } },
                    "Tắt camera",
                  ),
                ),
          ),
        ),
      ),

      h(PhoneScanPanel, {
        bankId: props.bankId,
        examTitle: effectiveExamId ? examsById.get(effectiveExamId)?.title : undefined,
        controller: props.phoneScan!,
      }),
    ),

    h(
      Card,
      { size: "small", style: { marginTop: 16 }, title: "Chấm theo đề" },
      h(
        Space,
        { direction: "vertical", size: 8, style: { width: "100%" } },
        h(
          "div",
          { "data-testid": "omr-exam-select" },
          h(Select, {
            value: effectiveExamId,
            "aria-label": "Chấm theo đề",
            style: { width: "100%", maxWidth: 480, minHeight: 44 },
            options: examOptions,
            placeholder: "Chọn đề đã trộn để chấm",
            disabled: examOptions.length === 0,
            onChange: (val: unknown) => handleExamSelectChange(String(val ?? "")),
          }),
        ),
        ambiguousVariantCodes.length > 0
          ? h(Alert, {
              type: "warning",
              showIcon: true,
              title: `Mã đề ${ambiguousVariantCodes.join(", ")} có ở nhiều đề đã lưu. Hãy chọn đúng đề ở trên trước khi chấm.`,
            })
          : null,
        newerOverlappingExam
          ? h(
              "div",
              { "data-testid": "omr-newer-exam-warning" },
              h(Alert, {
                type: "warning",
                showIcon: true,
                title: `Có đề mới cùng mã ${newerOverlappingExam.overlapCodes.join(", ")}: ${newerOverlappingExam.newer.title} — đang chấm theo ${newerOverlappingExam.selected.title}.`,
                action: items.some((i) => i.awaitingExamConfirm && canAutoSettleForExam(i))
                  ? h(
                      Button,
                      {
                        size: "small",
                        type: "primary",
                        "data-testid": "omr-confirm-exam-batch-btn",
                        onClick: confirmExamBatch,
                        style: { minHeight: 36 },
                      },
                      `Xác nhận chấm theo "${newerOverlappingExam.selected.title}"`,
                    )
                  : null,
              }),
            )
          : null,
      ),
    ),

    h(
      Card,
      { size: "small", style: { marginTop: 16 }, title: "Đối chiếu SBD (tùy chọn)" },
      h(
        "div",
        { className: "ve-omr-roster-row" },
        h(Input.TextArea, {
          value: rosterText,
          onChange: (e) => onRosterTextChange(e.target.value),
          rows: 2,
          placeholder: "Dán danh sách SBD để đối chiếu (cách nhau bởi dấu phẩy hoặc xuống dòng). Ví dụ: 123, 124 — sẽ tự khớp với 000123, 000124.",
          "aria-label": "Danh sách SBD để đối chiếu",
        }),
      ),
    ),

    h(
      Card,
      {
        style: { marginTop: 16 },
        title: `Danh sách phiếu đã quét (${stats.total})`,
      },
      h(
        Space,
        { wrap: true, style: { marginBottom: 12 } },
        h(Tag, { color: "success" }, `Sẵn sàng: ${stats.confirmed}`),
        stats.needsReview > 0
          ? h(Tag, { color: "warning" }, `Cần xác nhận: ${stats.needsReview}`)
          : null,
        stats.errors > 0
          ? h(Tag, { color: "error" }, `Lỗi đọc: ${stats.errors}`)
          : null,
        phoneBatchApprovable.size > 0
          ? h(
              Button,
              {
                size: "small",
                type: "primary",
                "data-testid": "phone-scan-approve-batch-btn",
                onClick: approvePhoneBatch,
                style: { minHeight: 36 },
              },
              `Duyệt cả lô phiếu điện thoại (${phoneBatchApprovable.size})`,
            )
          : null,
      ),
      items.length === 0
        ? h(
            "div",
            { className: "ve-omr-empty" },
            "Chưa có phiếu nào được quét. Hãy tải ảnh phiếu hoặc bật camera để bắt đầu.",
          )
        : h(
            "ul",
            { className: "ve-omr-list", "data-testid": "omr-sheet-list" },
            derived.map(({ item, meta }) => {
              const uncertainCount = item.sheet ? countUncertainAnswers(item.sheet) : 0;
              const isDupInBatch =
                meta.status !== "error" &&
                meta.sbdNorm.length > 0 &&
                duplicateBatchKeys.has(sbdKey(meta.sbdNorm));

              return h(
                "li",
                {
                  key: item.id,
                  className: `ve-omr-item is-${meta.status}`,
                  "data-testid": `omr-item-${meta.status}`,
                },
                h(
                  "div",
                  { className: "ve-omr-item-main" },
                  h(
                    "div",
                    { className: "ve-omr-item-head" },
                    h("strong", null, item.fileName),
                    meta.status === "confirmed"
                      ? h(Tag, { color: "success" }, "Đã xác nhận")
                      : meta.status === "needs_review"
                        ? h(
                            Tag,
                            { color: "warning" },
                            item.sheet?.blocked
                              ? "Chặn chấm — cần xác nhận SBD/mã đề"
                              : item.awaitingExamConfirm
                                ? "Chờ xác nhận đề đang chấm"
                                : item.needsManualReconfirm
                                  ? "Đề đã đổi — cần xác nhận lại"
                                  : meta.legacyExam
                                  ? "Phiếu cũ chưa gắn đề — cần chọn đề & xác nhận lại"
                                  : meta.boundExamDeleted
                                    ? "Đề đã bị xóa — cần chọn đề khác & xác nhận lại"
                                    : meta.variantAmbiguous
                                    ? `Mã đề ${meta.variant} có ở nhiều đề đã lưu`
                                    : meta.examMismatch
                                      ? "Đề đã đổi — cần xác nhận lại"
                                      : !meta.variantKnown
                                        ? `Không tìm thấy đáp án cho mã đề ${meta.variant || "?"}`
                                        : uncertainCount > 0
                                          ? `Cần xác nhận ${uncertainCount} câu`
                                          : meta.rosterMismatch
                                            ? "SBD ngoài danh sách — cần xác nhận"
                                            : item.source === "phone"
                                              ? "Từ điện thoại — chờ duyệt"
                                              : "Chờ xác nhận phiếu",
                          )
                        : h(Tag, { color: "error" }, "Không đọc được"),
                    isDupInBatch
                      ? h(Tag, { color: "orange" }, "Trùng SBD")
                      : null,
                    meta.status !== "error" && meta.rosterMismatch && meta.sbdRaw
                      ? h(Tag, { color: "volcano" }, `SBD ${meta.sbdRaw} không khớp danh sách`)
                      : null,
                    item.elapsedMs > 0
                      ? h("span", { className: "ve-omr-elapsed" }, `${item.elapsedMs} ms`)
                      : null,
                  ),
                  meta.status === "error"
                    ? h("p", { className: "ve-omr-error-msg" }, item.errorMessage)
                    : meta.boundExamDeleted
                      ? h(
                          "p",
                          { className: "ve-omr-error-msg" },
                          "Đề gắn với phiếu này đã bị xóa — hãy chọn đề khác ở mục \"Chấm theo đề\" và xác nhận lại.",
                        )
                      : meta.variantAmbiguous
                      ? h(
                          "p",
                          { className: "ve-omr-error-msg" },
                          `Mã đề ${meta.variant} có ở nhiều đề đã lưu — hãy chọn đúng đề ở mục "Chấm theo đề".`,
                        )
                      : !meta.variantKnown
                        ? h(
                            "p",
                            { className: "ve-omr-error-msg" },
                            `Không tìm thấy đáp án cho mã đề ${meta.variant || "?"} — hãy mở đúng đề đã trộn.`,
                          )
                        : h(
                          "p",
                          { className: "ve-omr-meta" },
                          `SBD: ${meta.sbdRaw || "—"}`,
                          meta.sbdRaw && meta.sbdNorm !== meta.sbdRaw ? ` (chuẩn hóa: ${meta.sbdNorm})` : "",
                          ` · Mã đề: ${meta.variant || "—"}`,
                          item.confirmed
                            ? ` · Đã tô ${item.confirmed.answers.filter((a) => a !== null).length}/${item.confirmed.answers.length} câu`
                            : item.sheet
                              ? ` · ${item.sheet.questionCount} câu`
                              : "",
                        ),
                ),
                h(
                  Space,
                  { wrap: true },
                  item.sheet
                    ? h(
                        Button,
                        {
                          type: meta.status === "needs_review" ? "primary" : "default",
                          onClick: () => setReviewId(item.id),
                          style: { minHeight: 44 },
                        },
                        meta.status === "needs_review" ? "Xác nhận" : "Xem lại",
                      )
                    : null,
                  h(
                    Button,
                    {
                      danger: true,
                      onClick: () => handleRemoveItem(item.id),
                      style: { minHeight: 44 },
                    },
                    "Xóa",
                  ),
                ),
              );
            }),
          ),
      h(
        "div",
        { className: "ve-omr-footer-bar" },
        h(
          "span",
          { className: "ve-omr-hint" },
          stats.needsReview > 0
            ? `${stats.needsReview} phiếu chưa xác nhận sẽ chưa được đưa vào báo cáo.`
            : "Chỉ các phiếu đã xác nhận mới được chuyển sang báo cáo.",
        ),
        h(
          Button,
          {
            type: "primary",
            disabled: stats.confirmed === 0 || props.questions.length === 0,
            onClick: handleSendToReport,
            style: { minHeight: 44 },
            "data-testid": "omr-send-to-report-btn",
          },
          `Chuyển ${stats.confirmed} phiếu sang Báo cáo`,
        ),
      ),
    ),
    ),

    printOpen
      ? h(SheetPrintModal, {
          open: printOpen,
          defaultQuestionCount: defaultQuestionCount,
          initialTemplateId: printTemplateId,
          onClose: () => setPrintOpen(false),
        })
      : null,

    h(ScanReviewModal, {
      open: activeReview !== null,
      fileName: activeReview?.fileName ?? "",
      sheet: activeReview?.sheet ?? null,
      initialConfirmed: activeReview?.confirmed ?? null,
      thumbnailUrl: activeReview?.thumbnailUrl ?? "",
      validVariantCodes,
      ambiguousVariantCodes,
      expectedStudentCodes,
      gradingExamTitle: effectiveExamId ? examsById.get(effectiveExamId)?.title : undefined,
      examSwitched: Boolean(activeReview?.needsManualReconfirm),
      onCancel: () => setReviewId(null),
      onConfirm: (confirmed) => {
        if (activeReview) handleConfirmReview(activeReview.id, confirmed);
      },
    }),

    h(
      Modal,
      {
        open: pendingExamSwitch !== null,
        title: "Đổi đề chấm phiếu",
        onCancel: () => setPendingExamSwitch(null),
        footer: [
          h(Button, { key: "cancel", onClick: () => setPendingExamSwitch(null), style: { minHeight: 44 } }, "Hủy"),
          h(
            Button,
            { key: "confirm", type: "primary", onClick: confirmExamSwitch, style: { minHeight: 44 } },
            "Đổi đề & xác nhận lại",
          ),
        ],
      },
      h("p", null, "Có phiếu đã xác nhận theo đề khác. Đổi đề sẽ chuyển các phiếu đó về trạng thái cần xác nhận lại."),
    ),

    h(
      Modal,
      {
        open: pendingExamReplace !== null,
        title: "Thay bảng báo cáo bằng đề khác?",
        onCancel: () => setPendingExamReplace(null),
        footer: [
          h(Button, { key: "cancel", onClick: () => setPendingExamReplace(null), style: { minHeight: 44 } }, "Hủy"),
          h(
            Button,
            {
              key: "replace",
              type: "primary",
              danger: true,
              onClick: () => {
                if (!pendingExamReplace) return;
                const { nextSnapshot, incomingSheets, incomingWarnings } = pendingExamReplace;
                setPendingExamReplace(null);
                buildMergeAndApply(nextSnapshot, incomingSheets, incomingWarnings, null);
              },
              style: { minHeight: 44 },
            },
            "Thay cả bảng",
          ),
        ],
      },
      pendingExamReplace
        ? h(
            "p",
            null,
            `Báo cáo đang chứa bài của "${pendingExamReplace.existingTitle}". Một bảng bài giấy chỉ thuộc một đề — bạn có muốn thay cả bảng bằng đề "${pendingExamReplace.nextSnapshot.examTitle}" không?`,
          )
        : null,
    ),

    h(
      Modal,
      {
        open: pendingMerge !== null,
        title: "Phát hiện phiếu trùng SBD",
        width: 680,
        onCancel: () => {
          setPendingMerge(null);
          setDupChoices({});
        },
        footer: [
          h(
            Button,
            {
              key: "cancel",
              onClick: () => {
                setPendingMerge(null);
                setDupChoices({});
              },
              style: { minHeight: 44 },
            },
            "Hủy",
          ),
          h(
            Button,
            {
              key: "apply",
              type: "primary",
              onClick: () => pendingMerge && finalizeReportMerge(pendingMerge, dupChoices),
              style: { minHeight: 44 },
            },
            "Áp dụng & chuyển sang Báo cáo",
          ),
        ],
      },
      pendingMerge
        ? h(
            Space,
            { direction: "vertical", size: 12, style: { width: "100%" } },
            h(
              "p",
              { style: { margin: 0 } },
              `Có ${pendingMerge.duplicateGroups.length} nhóm phiếu trùng SBD. Chọn đúng 1 phiếu cho mỗi nhóm:`,
            ),
            pendingMerge.duplicateGroups.map((group) =>
              h(
                "div",
                {
                  key: group.key,
                  style: {
                    padding: "10px 12px",
                    border: "1px solid var(--border, #dfdcd3)",
                    borderRadius: 6,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  },
                },
                h(
                  "div",
                  { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
                  h("strong", null, `SBD ${group.studentCode}`),
                  h(Tag, { color: "orange" }, `${group.options.length} phiếu trùng`),
                ),
                h(
                  Radio.Group,
                  {
                    value: dupChoices[group.key] ?? group.options[0]?.optionId,
                    style: { display: "flex", flexDirection: "column", gap: 6 },
                    onChange: (e) =>
                      setDupChoices((prev) => ({
                        ...prev,
                        [group.key]: String(e.target.value),
                      })),
                  },
                  group.options.map((opt) =>
                    h(
                      Radio,
                      { key: opt.optionId, value: opt.optionId, style: { alignItems: "center" } },
                      h(
                        "div",
                        { className: "ve-omr-dup-option" },
                        opt.thumbnailUrl
                          ? h("img", {
                              src: opt.thumbnailUrl,
                              alt: `Ảnh ${opt.sourceLabel}`,
                              className: "ve-omr-dup-thumb",
                            })
                          : null,
                        h(
                          "div",
                          { className: "ve-omr-dup-meta" },
                          h("strong", null, opt.sourceLabel),
                          h(
                            "span",
                            { className: "ve-omr-hint" },
                            `Mã đề ${opt.variantCode} · `,
                            opt.score !== null ? `Điểm: ${opt.score}/${opt.maxScore} · ` : "",
                            opt.summary,
                            opt.scannedAt ? ` · ${formatExamTime(opt.scannedAt)}` : "",
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : null,
    ),
  );
}
