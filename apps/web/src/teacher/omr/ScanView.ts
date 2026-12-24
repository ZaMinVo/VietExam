import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Input, Modal, Radio, Select, Space, Tag } from "antd";
import { confirmedFromScan, toAttemptEvents } from "@vietexam/core/omr/events";
import type { AnswerKey, AttemptEvent, ExamVariant, ParseWarning, Question } from "@vietexam/core/schema";
import type { ConfirmedSheet, ReadErrorCode, ScannedSheet } from "@vietexam/core/omr/types";
import type { MixResult } from "../coreAdapter";
import type { PaperImport } from "../report/ReportView";
import type { StoredExam } from "../storage";
import {
  captureVideoFrame,
  decodeFileToSheetImage,
  normalizeStudentCode,
  readSheetInWorker,
} from "./omrClient";
import { answerNeedsReview, ScanReviewModal } from "./ScanReviewModal";
import { SheetPrintModal } from "./SheetPrintModal";

export type ScanItemStatus = "confirmed" | "needs_review" | "error";

export interface ScannedItem {
  id: string;
  fileName: string;
  source: "file" | "camera";
  status: ScanItemStatus;
  elapsedMs: number;
  thumbnailUrl: string;
  sheet: ScannedSheet | null;
  confirmed: ConfirmedSheet | null;
  examId?: string;
  manualConfirmed?: boolean;
  errorCode: ReadErrorCode | null;
  errorMessage: string | null;
}

export interface ScanViewProps {
  bankId: string;
  questions: Question[];
  mixResult: MixResult | null;
  exams: StoredExam[];
  items: ScannedItem[];
  onItemsChange: (bankId: string, updater: ScannedItem[] | ((prev: ScannedItem[]) => ScannedItem[])) => void;
  rosterText: string;
  onRosterTextChange: (text: string) => void;
  selectedExamId: string;
  onSelectedExamIdChange: (examId: string) => void;
  existingPaperImport: PaperImport | null;
  onApplyPaperImport: (paperImport: PaperImport) => void;
  onGoToImport: () => void;
}

interface SavedVariantEntry {
  examId: string;
  variant: ExamVariant;
  answerKey: AnswerKey;
  examTitle: string;
}

interface DuplicatePairEntry {
  key: string;
  studentCode: string;
  variantCode: string;
  source: "batch" | "report";
  oldSummary: string;
  newSummary: string;
}

interface PendingReportMerge {
  baseEvents: AttemptEvent[];
  incomingWarnings: ParseWarning[];
  duplicatePairs: DuplicatePairEntry[];
  candidatesByKey: Record<string, { oldEvents: AttemptEvent[]; newEvents: AttemptEvent[] }>;
  resolvedMixResult: MixResult;
}

const CURRENT_EXAM_OPTION = "__current__";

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

function buildSavedVariantMap(
  effectiveExamId: string,
  mixResult: MixResult | null,
  exams: StoredExam[],
): { map: Map<string, SavedVariantEntry>; ambiguousCodes: Set<string> } {
  const map = new Map<string, SavedVariantEntry>();
  const ambiguousCodes = new Set<string>();

  if (effectiveExamId === CURRENT_EXAM_OPTION && mixResult && mixResult.variants.length > 0) {
    for (const v of mixResult.variants) {
      if (mixResult.answerKey.variants[v.variant_code]) {
        map.set(v.variant_code, {
          examId: CURRENT_EXAM_OPTION,
          variant: v,
          answerKey: mixResult.answerKey,
          examTitle: "Đề đang mở",
        });
      }
    }
    return { map, ambiguousCodes };
  }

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

function attemptKey(studentCode: string, variantCode: string): string {
  return `${normalizeStudentCode(studentCode)}::${variantCode.trim()}`;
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
  const [dupChoices, setDupChoices] = useState<Record<string, "keep" | "replace">>({});
  const [pendingExamSwitch, setPendingExamSwitch] = useState<string | null>(null);

  // Camera state
  const [cameraActive, setCameraActive] = useState(false);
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

  const hasCurrentMix = Boolean(props.mixResult && props.mixResult.variants.length > 0);

  const effectiveExamId = useMemo(() => {
    if (selectedExamId === CURRENT_EXAM_OPTION && hasCurrentMix) return CURRENT_EXAM_OPTION;
    if (selectedExamId && examsWithKey.some((e) => e.id === selectedExamId)) return selectedExamId;
    if (hasCurrentMix) return CURRENT_EXAM_OPTION;
    if (examsWithKey.length === 1) return examsWithKey[0]!.id;
    return "";
  }, [selectedExamId, hasCurrentMix, examsWithKey]);

  const examOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [];
    if (!hasCurrentMix && examsWithKey.length > 1) {
      opts.push({ value: "", label: "— Chưa chọn đề —" });
    }
    if (hasCurrentMix) {
      opts.push({ value: CURRENT_EXAM_OPTION, label: "Đề đang mở / vừa trộn" });
    }
    for (const exam of examsWithKey) {
      opts.push({ value: exam.id, label: `${exam.title} · ${formatExamTime(exam.created_at)}` });
    }
    return opts;
  }, [hasCurrentMix, examsWithKey]);

  const { map: savedVariantMap, ambiguousCodes: ambiguousVariantSet } = useMemo(
    () => buildSavedVariantMap(effectiveExamId, props.mixResult, examsWithKey),
    [effectiveExamId, props.mixResult, examsWithKey],
  );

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
      props.mixResult?.variants[0]?.items.length ??
      props.exams[0]?.variants[0]?.items.length ??
      props.questions.length;
    return count > 0 ? Math.min(50, count) : 40;
  }, [props.mixResult, props.exams, props.questions.length]);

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
          rosterMismatch: false,
        };
      }
      const sbdRaw = item.confirmed?.studentCode ?? item.sheet.studentCode.value ?? "";
      const sbdNorm = sbdRaw ? normalizeStudentCode(sbdRaw) : "";
      const variant = (item.confirmed?.variantCode ?? item.sheet.variantCode.value ?? "").trim();
      const variantAmbiguous = variant.length > 0 && ambiguousVariantSet.has(variant);
      const variantKnown = !variantAmbiguous && variant.length > 0 && savedVariantMap.has(variant);
      const examMismatch = Boolean(
        item.examId && effectiveExamId && item.examId !== effectiveExamId,
      );
      const rosterMismatch =
        normalizedRosterSet !== null &&
        (sbdNorm.length === 0 || !normalizedRosterSet.has(sbdNorm));

      let status: ScanItemStatus;
      if (variantAmbiguous || !variantKnown || examMismatch) {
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
      return { status, sbdRaw, sbdNorm, variant, variantKnown, variantAmbiguous, examMismatch, rosterMismatch };
    },
    [savedVariantMap, ambiguousVariantSet, effectiveExamId, normalizedRosterSet],
  );

  const appendReadResult = useCallback(
    async (
      targetBankId: string,
      fileName: string,
      source: "file" | "camera",
      image: { width: number; height: number; data: Uint8ClampedArray | Uint8Array },
      thumbnailUrl: string,
    ) => {
      const output = await readSheetInWorker(image);
      const id = nextScanId();
      if (!output.result.ok) {
        const entry: ScannedItem = {
          id,
          fileName,
          source,
          status: "error",
          elapsedMs: output.elapsedMs,
          thumbnailUrl,
          sheet: null,
          confirmed: null,
          errorCode: output.result.error.code,
          errorMessage: output.result.error.message,
        };
        onItemsChange(targetBankId, (prev) => [entry, ...prev]);
        return;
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
      const settled = rawSettled && variantKnown && !rosterMismatch ? rawSettled : null;
      const entry: ScannedItem = {
        id,
        fileName,
        source,
        status: settled ? "confirmed" : "needs_review",
        elapsedMs: output.elapsedMs,
        thumbnailUrl,
        sheet,
        confirmed: settled,
        examId: settled && variantEntry ? variantEntry.examId : undefined,
        errorCode: null,
        errorMessage: null,
      };
      onItemsChange(targetBankId, (prev) => [entry, ...prev]);
    },
    [onItemsChange, savedVariantMap, ambiguousVariantSet, normalizedRosterSet],
  );

  const handleFilesSelected = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const jobBankId = props.bankId;
      setNotice(null);
      setScanning(true);
      try {
        for (const file of Array.from(fileList)) {
          try {
            const decoded = await decodeFileToSheetImage(file);
            await appendReadResult(jobBankId, file.name, "file", decoded.image, decoded.thumbnailUrl);
          } catch (err) {
            const id = nextScanId();
            onItemsChange(jobBankId, (prev) => [
              {
                id,
                fileName: file.name,
                source: "file",
                status: "error",
                elapsedMs: 0,
                thumbnailUrl: "",
                sheet: null,
                confirmed: null,
                errorCode: "BAD_IMAGE",
                errorMessage: err instanceof Error ? err.message : "Không đọc được tệp ảnh này.",
              },
              ...prev,
            ]);
          }
        }
      } finally {
        setScanning(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (captureInputRef.current) captureInputRef.current.value = "";
      }
    },
    [appendReadResult, onItemsChange, props.bankId],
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
    setScanning(true);
    try {
      const label = `Camera ${new Date().toLocaleTimeString("vi-VN")}`;
      await appendReadResult(jobBankId, label, "camera", frame.image, frame.thumbnailUrl);
    } finally {
      setScanning(false);
    }
  }, [appendReadResult, props.bankId]);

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
      if (d.meta.status === "error" || !d.meta.sbdNorm || !d.meta.variant) continue;
      const key = attemptKey(d.meta.sbdNorm, d.meta.variant);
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

  const handleExamSelectChange = useCallback(
    (nextExamId: string) => {
      if (nextExamId === effectiveExamId) return;
      const hasConfirmedFromOtherExam = items.some(
        (item) => item.confirmed !== null && item.examId !== nextExamId,
      );
      if (hasConfirmedFromOtherExam) {
        setPendingExamSwitch(nextExamId);
        return;
      }
      onSelectedExamIdChange(nextExamId);
    },
    [effectiveExamId, items, onSelectedExamIdChange],
  );

  const confirmExamSwitch = useCallback(() => {
    if (pendingExamSwitch === null) return;
    const nextExamId = pendingExamSwitch;
    setPendingExamSwitch(null);
    onSelectedExamIdChange(nextExamId);
    onItemsChange(props.bankId, (prev) =>
      prev.map((item) => {
        if (!item.confirmed || item.examId === nextExamId) return item;
        return {
          ...item,
          status: "needs_review",
          confirmed: null,
          examId: undefined,
          manualConfirmed: false,
        };
      }),
    );
  }, [pendingExamSwitch, onSelectedExamIdChange, onItemsChange, props.bankId]);

  const finalizeReportMerge = useCallback(
    (merge: PendingReportMerge, choices: Record<string, "keep" | "replace">) => {
      const resolvedEvents: AttemptEvent[] = [...merge.baseEvents];

      for (const pair of merge.duplicatePairs) {
        const choice = choices[pair.key] ?? "keep";
        const candidate = merge.candidatesByKey[pair.key];
        if (!candidate) continue;
        const chosen = choice === "replace" ? candidate.newEvents : candidate.oldEvents;
        resolvedEvents.push(...chosen);
      }

      const existing =
        props.existingPaperImport && props.existingPaperImport.questions === props.questions
          ? props.existingPaperImport
          : null;
      const uniqueStudents = new Set(
        resolvedEvents.map((e) => attemptKey(e.student_code, e.variant_code)),
      ).size;
      props.onApplyPaperImport({
        fileName: `Chấm phiếu (${uniqueStudents} phiếu)`,
        events: resolvedEvents,
        warnings: [...(existing?.warnings ?? []), ...merge.incomingWarnings],
        questions: props.questions,
        mixResult: merge.resolvedMixResult,
      });
      setPendingMerge(null);
      setDupChoices({});
    },
    [props],
  );

  const handleSendToReport = useCallback(() => {
    if (props.questions.length === 0) {
      setNotice({
        type: "warning",
        text: "Chưa có đề thi trong kho câu hỏi. Hãy tải đề lên trước khi chuyển sang Báo cáo.",
      });
      return;
    }
    const confirmedSheets = derived
      .filter((d): d is { item: ScannedItem & { confirmed: ConfirmedSheet }; meta: ReturnType<typeof getItemMeta> } =>
        d.meta.status === "confirmed" && d.item.confirmed !== null,
      )
      .slice()
      .reverse()
      .map((d) => d.item.confirmed);

    if (confirmedSheets.length === 0) {
      setNotice({
        type: "warning",
        text: "Chưa có phiếu nào đã xác nhận để chấm.",
      });
      return;
    }

    // Chỉ dùng đề và mã đề đã lưu thật — tuyệt đối không dùng fallback đáp án mặc định hoặc tự đoán khi trùng mã.
    const usedVariants = new Map<string, ExamVariant>();
    const usedKeyMap: AnswerKey["variants"] = {};
    let examId = props.mixResult?.answerKey.exam_id ?? "";
    for (const sheet of confirmedSheets) {
      const code = sheet.variantCode.trim();
      if (ambiguousVariantSet.has(code)) {
        setNotice({
          type: "error",
          text: `Mã đề ${code} có ở nhiều đề đã lưu — hãy chọn đúng đề ở mục "Chấm theo đề" trước khi chuyển sang Báo cáo.`,
        });
        return;
      }
      const entry = savedVariantMap.get(code);
      if (!entry) {
        setNotice({
          type: "error",
          text: `Không tìm thấy đáp án cho mã đề ${code} — hãy mở đúng đề đã trộn.`,
        });
        return;
      }
      usedVariants.set(code, entry.variant);
      usedKeyMap[code] = entry.answerKey.variants[code]!;
      if (!examId) examId = entry.answerKey.exam_id;
    }

    const variants = Array.from(usedVariants.values());
    const answerKey: AnswerKey = { exam_id: examId || "saved-exam", variants: usedKeyMap };
    // Gọi toAttemptEvents TỪNG PHIẾU một: tránh hành vi ghi đè im lặng các phiếu trùng SBD trong packages/core.
    const perSheetResults = confirmedSheets.map((sheet, idx) => {
      const parsed = toAttemptEvents([sheet], answerKey, variants);
      return {
        sheetKey: `sheet-${idx}`,
        events: parsed.events,
        warnings: parsed.warnings,
      };
    });
    const allWarnings = perSheetResults.flatMap((r) => r.warnings);
    const nonEmptySheets = perSheetResults.filter((r) => r.events.length > 0);
    if (nonEmptySheets.length === 0) {
      setNotice({
        type: "error",
        text: allWarnings[0]?.message || "Không tạo được bài làm hợp lệ từ các phiếu đã xác nhận.",
      });
      return;
    }

    const resolvedMixResult: MixResult =
      effectiveExamId === CURRENT_EXAM_OPTION && props.mixResult
        ? props.mixResult
        : {
            variants,
            answerKey,
          };

    const existing =
      props.existingPaperImport && props.existingPaperImport.questions === props.questions
        ? props.existingPaperImport
        : null;

    // Nhóm phiếu theo key (SBD + mã đề), giữ thứ tự cũ → mới.
    const groupedIncoming = new Map<string, AttemptEvent[][]>();
    for (const r of nonEmptySheets) {
      const first = r.events[0]!;
      const key = attemptKey(first.student_code, first.variant_code);
      const sheetsForKey = groupedIncoming.get(key) ?? [];
      sheetsForKey.push(r.events);
      groupedIncoming.set(key, sheetsForKey);
    }

    const groupedExisting = new Map<string, AttemptEvent[][]>();
    if (existing) {
      const byAttempt = new Map<string, AttemptEvent[]>();
      for (const ev of existing.events) {
        const list = byAttempt.get(ev.attempt_id) ?? [];
        list.push(ev);
        byAttempt.set(ev.attempt_id, list);
      }
      for (const list of byAttempt.values()) {
        const first = list[0]!;
        const key = attemptKey(first.student_code, first.variant_code);
        const sheetsForKey = groupedExisting.get(key) ?? [];
        sheetsForKey.push(list);
        groupedExisting.set(key, sheetsForKey);
      }
    }

    const baseEvents: AttemptEvent[] = [];
    const duplicatePairs: DuplicatePairEntry[] = [];
    const candidatesByKey: Record<string, { oldEvents: AttemptEvent[]; newEvents: AttemptEvent[] }> = {};

    for (const [key, exSheets] of groupedExisting.entries()) {
      if (!groupedIncoming.has(key)) {
        for (const list of exSheets) baseEvents.push(...list);
      }
    }

    for (const [key, inSheets] of groupedIncoming.entries()) {
      const exSheets = groupedExisting.get(key);
      if (exSheets && exSheets.length > 0) {
        const oldEvents = exSheets[exSheets.length - 1]!;
        const newEvents = inSheets[inSheets.length - 1]!;
        const first = newEvents[0] ?? oldEvents[0]!;
        duplicatePairs.push({
          key,
          studentCode: first.student_code,
          variantCode: first.variant_code,
          source: "report",
          oldSummary: summarizeEventsForKey(oldEvents),
          newSummary: summarizeEventsForKey(newEvents),
        });
        candidatesByKey[key] = { oldEvents, newEvents };
      } else if (inSheets.length > 1) {
        const oldEvents = inSheets[0]!;
        const newEvents = inSheets[inSheets.length - 1]!;
        const first = newEvents[0] ?? oldEvents[0]!;
        duplicatePairs.push({
          key,
          studentCode: first.student_code,
          variantCode: first.variant_code,
          source: "batch",
          oldSummary: summarizeEventsForKey(oldEvents),
          newSummary: summarizeEventsForKey(newEvents),
        });
        candidatesByKey[key] = { oldEvents, newEvents };
      } else if (inSheets.length === 1) {
        baseEvents.push(...inSheets[0]!);
      }
    }

    const merge: PendingReportMerge = {
      baseEvents,
      incomingWarnings: allWarnings,
      duplicatePairs,
      candidatesByKey,
      resolvedMixResult,
    };

    if (duplicatePairs.length > 0) {
      const initialChoices: Record<string, "keep" | "replace"> = {};
      for (const pair of duplicatePairs) initialChoices[pair.key] = "keep";
      setDupChoices(initialChoices);
      setPendingMerge(merge);
      return;
    }
    finalizeReportMerge(merge, {});
  }, [derived, props, ambiguousVariantSet, savedVariantMap, effectiveExamId, finalizeReportMerge]);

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
          { onClick: () => setPrintOpen(true), style: { minHeight: 44 }, "data-testid": "omr-open-print-btn" },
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
                meta.variant.length > 0 &&
                duplicateBatchKeys.has(attemptKey(meta.sbdNorm, meta.variant));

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
                              : meta.variantAmbiguous
                                ? `Mã đề ${meta.variant} có ở nhiều đề đã lưu`
                                : meta.examMismatch
                                  ? "Đề đã đổi — cần xác nhận lại"
                                  : !meta.variantKnown
                                    ? `Không tìm thấy đáp án cho mã đề ${meta.variant || "?"}`
                                    : uncertainCount > 0
                                      ? `Cần xác nhận ${uncertainCount} câu`
                                      : "SBD ngoài danh sách — cần xác nhận",
                          )
                        : h(Tag, { color: "error" }, "Không đọc được"),
                    isDupInBatch
                      ? h(Tag, { color: "orange" }, "Trùng SBD + mã đề")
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

    printOpen
      ? h(SheetPrintModal, {
          open: printOpen,
          defaultQuestionCount: defaultQuestionCount,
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
        open: pendingMerge !== null,
        title: "Phát hiện phiếu trùng SBD và mã đề",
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
              `Có ${pendingMerge.duplicatePairs.length} cặp phiếu trùng SBD + mã đề. Chọn giữ phiếu cũ hay thay bằng phiếu mới cho từng cặp:`,
            ),
            pendingMerge.duplicatePairs.map((pair) =>
              h(
                "div",
                {
                  key: pair.key,
                  style: {
                    padding: "10px 12px",
                    border: "1px solid var(--border, #dfdcd3)",
                    borderRadius: 6,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  },
                },
                h(
                  "div",
                  { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
                  h("strong", null, `SBD ${pair.studentCode} · Mã đề ${pair.variantCode}`),
                  h(
                    Tag,
                    { color: pair.source === "batch" ? "orange" : "blue" },
                    pair.source === "batch" ? "Trùng trong đợt" : "Trùng với Báo cáo",
                  ),
                ),
                h(
                  Radio.Group,
                  {
                    value: dupChoices[pair.key] ?? "keep",
                    onChange: (e) =>
                      setDupChoices((prev) => ({
                        ...prev,
                        [pair.key]: e.target.value as "keep" | "replace",
                      })),
                  },
                  h(Radio, { value: "keep" }, `Giữ phiếu cũ (${pair.oldSummary})`),
                  h(Radio, { value: "replace" }, `Thay bằng phiếu mới (${pair.newSummary})`),
                ),
              ),
            ),
          )
        : null,
    ),
  );
}
