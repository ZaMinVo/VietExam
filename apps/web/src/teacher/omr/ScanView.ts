import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Input, Modal, Space, Tag } from "antd";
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
  manualConfirmed?: boolean;
  errorCode: ReadErrorCode | null;
  errorMessage: string | null;
}

export interface ScanViewProps {
  questions: Question[];
  mixResult: MixResult | null;
  exams: StoredExam[];
  items: ScannedItem[];
  onItemsChange: (updater: ScannedItem[] | ((prev: ScannedItem[]) => ScannedItem[])) => void;
  existingPaperImport: PaperImport | null;
  onApplyPaperImport: (paperImport: PaperImport) => void;
  onGoToImport: () => void;
}

interface SavedVariantEntry {
  variant: ExamVariant;
  answerKey: AnswerKey;
  examTitle: string;
}

interface PendingReportMerge {
  incomingEvents: AttemptEvent[];
  incomingWarnings: ParseWarning[];
  incomingCount: number;
  duplicateKeys: string[];
  resolvedMixResult: MixResult;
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

function buildSavedVariantMap(
  mixResult: MixResult | null,
  exams: StoredExam[],
): Map<string, SavedVariantEntry> {
  const map = new Map<string, SavedVariantEntry>();
  if (mixResult && mixResult.variants.length > 0) {
    for (const v of mixResult.variants) {
      if (mixResult.answerKey.variants[v.variant_code]) {
        map.set(v.variant_code, {
          variant: v,
          answerKey: mixResult.answerKey,
          examTitle: "Đề đang mở",
        });
      }
    }
  }
  for (const exam of exams) {
    if (!exam.answer_key || exam.variants.length === 0) continue;
    for (const v of exam.variants) {
      if (map.has(v.variant_code)) continue;
      if (exam.answer_key.variants[v.variant_code]) {
        map.set(v.variant_code, {
          variant: v,
          answerKey: exam.answer_key,
          examTitle: exam.title,
        });
      }
    }
  }
  return map;
}

let nextItemId = 1;

function nextScanId(): string {
  return `scan-${Date.now()}-${nextItemId++}`;
}

export function ScanView(props: ScanViewProps) {
  const { items, onItemsChange } = props;
  const [scanning, setScanning] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [rosterText, setRosterText] = useState("");
  const [notice, setNotice] = useState<{ type: "success" | "warning" | "error" | "info"; text: string } | null>(null);
  const [pendingMerge, setPendingMerge] = useState<PendingReportMerge | null>(null);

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

  const savedVariantMap = useMemo(
    () => buildSavedVariantMap(props.mixResult, props.exams),
    [props.mixResult, props.exams],
  );

  const validVariantCodes = useMemo(
    () => Array.from(savedVariantMap.keys()).sort(),
    [savedVariantMap],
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
          rosterMismatch: false,
        };
      }
      const sbdRaw = item.confirmed?.studentCode ?? item.sheet.studentCode.value ?? "";
      const sbdNorm = sbdRaw ? normalizeStudentCode(sbdRaw) : "";
      const variant = (item.confirmed?.variantCode ?? item.sheet.variantCode.value ?? "").trim();
      const variantKnown = variant.length > 0 && savedVariantMap.has(variant);
      const rosterMismatch =
        normalizedRosterSet !== null &&
        (sbdNorm.length === 0 || !normalizedRosterSet.has(sbdNorm));

      let status: ScanItemStatus;
      if (!variantKnown) {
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
      return { status, sbdRaw, sbdNorm, variant, variantKnown, rosterMismatch };
    },
    [savedVariantMap, normalizedRosterSet],
  );

  const appendReadResult = useCallback(
    async (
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
        onItemsChange((prev) => [entry, ...prev]);
        return;
      }
      const sheet = output.result.sheet;
      const hasReviewAnswers = sheet.answers.some(answerNeedsReview);
      const rawSettled = hasReviewAnswers ? null : (confirmedFromScan(sheet) ?? null);
      const variantKnown = rawSettled ? savedVariantMap.has(rawSettled.variantCode.trim()) : false;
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
        errorCode: null,
        errorMessage: null,
      };
      onItemsChange((prev) => [entry, ...prev]);
    },
    [onItemsChange, savedVariantMap, normalizedRosterSet],
  );

  const handleFilesSelected = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      setNotice(null);
      setScanning(true);
      try {
        for (const file of Array.from(fileList)) {
          try {
            const decoded = await decodeFileToSheetImage(file);
            await appendReadResult(file.name, "file", decoded.image, decoded.thumbnailUrl);
          } catch (err) {
            const id = nextScanId();
            onItemsChange((prev) => [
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
    [appendReadResult, onItemsChange],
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
    setScanning(true);
    try {
      const label = `Camera ${new Date().toLocaleTimeString("vi-VN")}`;
      await appendReadResult(label, "camera", frame.image, frame.thumbnailUrl);
    } finally {
      setScanning(false);
    }
  }, [appendReadResult]);

  const handleRemoveItem = useCallback(
    (id: string) => {
      onItemsChange((prev) => prev.filter((item) => item.id !== id));
      setReviewId((prev) => (prev === id ? null : prev));
    },
    [onItemsChange],
  );

  const handleConfirmReview = useCallback(
    (id: string, confirmed: ConfirmedSheet) => {
      onItemsChange((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, status: "confirmed", confirmed, manualConfirmed: true }
            : item,
        ),
      );
      setReviewId(null);
    },
    [onItemsChange],
  );

  const derived = useMemo(
    () => items.map((item) => ({ item, meta: getItemMeta(item) })),
    [items, getItemMeta],
  );

  const stats = useMemo(() => {
    const confirmed = derived.filter((d) => d.meta.status === "confirmed" && d.item.confirmed !== null).length;
    const needsReview = derived.filter((d) => d.meta.status === "needs_review").length;
    const errors = derived.filter((d) => d.meta.status === "error").length;
    return { total: items.length, confirmed, needsReview, errors };
  }, [derived, items.length]);

  const finalizeReportMerge = useCallback(
    (merge: PendingReportMerge, strategy: "replace" | "keep") => {
      const existing =
        props.existingPaperImport && props.existingPaperImport.questions === props.questions
          ? props.existingPaperImport
          : null;
      const dupSet = new Set(merge.duplicateKeys);
      let combinedEvents: AttemptEvent[];
      if (!existing) {
        combinedEvents = merge.incomingEvents;
      } else if (strategy === "replace") {
        const keptOld = existing.events.filter((e) => !dupSet.has(attemptKey(e.student_code, e.variant_code)));
        combinedEvents = [...keptOld, ...merge.incomingEvents];
      } else {
        const newOnly = merge.incomingEvents.filter((e) => !dupSet.has(attemptKey(e.student_code, e.variant_code)));
        combinedEvents = [...existing.events, ...newOnly];
      }
      const uniqueStudents = new Set(combinedEvents.map((e) => attemptKey(e.student_code, e.variant_code))).size;
      props.onApplyPaperImport({
        fileName: `Chấm phiếu (${uniqueStudents} phiếu)`,
        events: combinedEvents,
        warnings: [...(existing?.warnings ?? []), ...merge.incomingWarnings],
        questions: props.questions,
        mixResult: merge.resolvedMixResult,
      });
      setPendingMerge(null);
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

    // Chỉ dùng đề và mã đề đã lưu thật — tuyệt đối không dùng fallback đáp án mặc định.
    const usedVariants = new Map<string, ExamVariant>();
    const usedKeyMap: AnswerKey["variants"] = {};
    let examId = props.mixResult?.answerKey.exam_id ?? "";
    for (const sheet of confirmedSheets) {
      const code = sheet.variantCode.trim();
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
    const result = toAttemptEvents(confirmedSheets, answerKey, variants);
    if (result.events.length === 0) {
      setNotice({
        type: "error",
        text: result.warnings[0]?.message || "Không tạo được bài làm hợp lệ từ các phiếu đã xác nhận.",
      });
      return;
    }

    const resolvedMixResult: MixResult =
      props.mixResult && variants.every((v) => props.mixResult!.variants.some((mv) => mv.variant_code === v.variant_code))
        ? props.mixResult
        : {
            variants,
            answerKey,
          };

    const existing =
      props.existingPaperImport && props.existingPaperImport.questions === props.questions
        ? props.existingPaperImport
        : null;
    const existingKeys = new Set(
      (existing?.events ?? []).map((e) => attemptKey(e.student_code, e.variant_code)),
    );
    const duplicateKeys = Array.from(
      new Set(
        result.events
          .map((e) => attemptKey(e.student_code, e.variant_code))
          .filter((k) => existingKeys.has(k)),
      ),
    );

    const merge: PendingReportMerge = {
      incomingEvents: result.events,
      incomingWarnings: result.warnings,
      incomingCount: confirmedSheets.length,
      duplicateKeys,
      resolvedMixResult,
    };

    if (duplicateKeys.length > 0) {
      setPendingMerge(merge);
      return;
    }
    finalizeReportMerge(merge, "replace");
  }, [derived, props, savedVariantMap, finalizeReportMerge]);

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
      { size: "small", style: { marginTop: 16 }, title: "Đối chiếu SBD (tùy chọn)" },
      h(
        "div",
        { className: "ve-omr-roster-row" },
        h(Input.TextArea, {
          value: rosterText,
          onChange: (e) => setRosterText(e.target.value),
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
                              : !meta.variantKnown
                                ? `Không tìm thấy đáp án cho mã đề ${meta.variant || "?"}`
                                : uncertainCount > 0
                                  ? `Cần xác nhận ${uncertainCount} câu`
                                  : "SBD ngoài danh sách — cần xác nhận",
                          )
                        : h(Tag, { color: "error" }, "Không đọc được"),
                    meta.status !== "error" && meta.rosterMismatch && meta.sbdRaw
                      ? h(Tag, { color: "volcano" }, `SBD ${meta.sbdRaw} không khớp danh sách`)
                      : null,
                    item.elapsedMs > 0
                      ? h("span", { className: "ve-omr-elapsed" }, `${item.elapsedMs} ms`)
                      : null,
                  ),
                  meta.status === "error"
                    ? h("p", { className: "ve-omr-error-msg" }, item.errorMessage)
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
      expectedStudentCodes,
      onCancel: () => setReviewId(null),
      onConfirm: (confirmed) => {
        if (activeReview) handleConfirmReview(activeReview.id, confirmed);
      },
    }),

    h(Modal, {
      open: pendingMerge !== null,
      title: "Phát hiện phiếu trùng SBD và mã đề",
      onCancel: () => setPendingMerge(null),
      footer: [
        h(Button, { key: "cancel", onClick: () => setPendingMerge(null), style: { minHeight: 44 } }, "Hủy"),
        h(
          Button,
          {
            key: "keep",
            onClick: () => pendingMerge && finalizeReportMerge(pendingMerge, "keep"),
            style: { minHeight: 44 },
          },
          "Giữ phiếu cũ",
        ),
        h(
          Button,
          {
            key: "replace",
            type: "primary",
            onClick: () => pendingMerge && finalizeReportMerge(pendingMerge, "replace"),
            style: { minHeight: 44 },
          },
          "Thay bằng phiếu mới",
        ),
      ],
    }, pendingMerge ? h("p", null, `Có ${pendingMerge.duplicateKeys.length} phiếu trùng SBD + mã đề với dữ liệu đã có trong Báo cáo. Bạn muốn giữ phiếu cũ hay thay bằng phiếu mới?`) : null),
  );
}
