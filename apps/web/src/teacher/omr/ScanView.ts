import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Input, Space, Tag } from "antd";
import { confirmedFromScan, toAttemptEvents } from "@vietexam/core/omr/events";
import type { AnswerKey, ExamVariant, OptionId, Question } from "@vietexam/core/schema";
import type { ConfirmedSheet, ReadErrorCode, ScannedSheet } from "@vietexam/core/omr/types";
import type { MixResult } from "../coreAdapter";
import type { PaperImport } from "../report/ReportView";
import {
  captureVideoFrame,
  decodeFileToSheetImage,
  normalizeStudentCode,
  readSheetInWorker,
} from "./omrClient";
import { answerNeedsReview, ScanReviewModal } from "./ScanReviewModal";
import { SheetPrintModal } from "./SheetPrintModal";

export interface ScanViewProps {
  questions: Question[];
  mixResult: MixResult | null;
  onApplyPaperImport: (paperImport: PaperImport) => void;
  onGoToImport: () => void;
}

type ScanItemStatus = "confirmed" | "needs_review" | "error";

interface ScannedItem {
  id: string;
  fileName: string;
  source: "file" | "camera";
  status: ScanItemStatus;
  elapsedMs: number;
  thumbnailUrl: string;
  sheet: ScannedSheet | null;
  confirmed: ConfirmedSheet | null;
  errorCode: ReadErrorCode | null;
  errorMessage: string | null;
}

const LABELS = "ABCDEF";

function buildDefaultVariantAndKey(questions: Question[], variantCode = "101"): {
  variant: ExamVariant;
  answerKey: AnswerKey;
} {
  const items = questions.map((q, index) => ({
    position: index + 1,
    question_id: q.id,
    option_order: q.options.map((o) => o.id),
  }));
  const labels = items.map((item, idx) => {
    const q = questions[idx]!;
    const correctId = q.correct[0];
    const optIndex = correctId ? item.option_order.indexOf(correctId) : -1;
    return (optIndex >= 0 ? LABELS[optIndex] : q.options[0]?.id ?? "A") as OptionId;
  });
  return {
    variant: { variant_code: variantCode, seed: "default", items },
    answerKey: { exam_id: `bank-${variantCode}`, variants: { [variantCode]: labels } },
  };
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

let nextItemId = 1;

export function ScanView(props: ScanViewProps) {
  const [items, setItems] = useState<ScannedItem[]>([]);
  const [scanning, setScanning] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [rosterText, setRosterText] = useState("");
  const [notice, setNotice] = useState<{ type: "success" | "warning" | "error" | "info"; text: string } | null>(null);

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

  const validVariantCodes = useMemo(() => {
    if (props.mixResult && props.mixResult.variants.length > 0) {
      return props.mixResult.variants.map((v) => v.variant_code);
    }
    return props.questions.length > 0 ? ["101"] : [];
  }, [props.mixResult, props.questions.length]);

  const expectedStudentCodes = useMemo(() => {
    const list = parseExpectedSbds(rosterText);
    return list.length > 0 ? list : null;
  }, [rosterText]);

  const normalizedRosterSet = useMemo(() => {
    if (!expectedStudentCodes) return null;
    return new Set(expectedStudentCodes.map(normalizeStudentCode));
  }, [expectedStudentCodes]);

  const defaultQuestionCount = useMemo(() => {
    const count = props.mixResult?.variants[0]?.items.length ?? props.questions.length;
    return count > 0 ? Math.min(50, count) : 40;
  }, [props.mixResult, props.questions.length]);

  const appendReadResult = useCallback(
    async (
      fileName: string,
      source: "file" | "camera",
      image: { width: number; height: number; data: Uint8ClampedArray | Uint8Array },
      thumbnailUrl: string,
    ) => {
      const output = await readSheetInWorker(image);
      const id = `scan-${nextItemId++}`;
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
        setItems((prev) => [entry, ...prev]);
        return;
      }
      const sheet = output.result.sheet;
      const hasReviewAnswers = sheet.answers.some(answerNeedsReview);
      const settled = hasReviewAnswers ? null : (confirmedFromScan(sheet) ?? null);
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
      setItems((prev) => [entry, ...prev]);
    },
    [],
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
            const id = `scan-${nextItemId++}`;
            setItems((prev) => [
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
    [appendReadResult],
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

  const handleRemoveItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setReviewId((prev) => (prev === id ? null : prev));
  }, []);

  const handleConfirmReview = useCallback((id: string, confirmed: ConfirmedSheet) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: "confirmed", confirmed } : item)),
    );
    setReviewId(null);
  }, []);

  const stats = useMemo(() => {
    const confirmed = items.filter((i) => i.status === "confirmed" && i.confirmed !== null).length;
    const needsReview = items.filter((i) => i.status === "needs_review").length;
    const errors = items.filter((i) => i.status === "error").length;
    return { total: items.length, confirmed, needsReview, errors };
  }, [items]);

  const handleSendToReport = useCallback(() => {
    if (props.questions.length === 0) {
      setNotice({
        type: "warning",
        text: "Chưa có đề thi trong kho câu hỏi. Hãy tải đề lên trước khi chuyển sang Báo cáo.",
      });
      return;
    }
    const confirmedSheets = items
      .filter((item): item is ScannedItem & { confirmed: ConfirmedSheet } => item.status === "confirmed" && item.confirmed !== null)
      .slice()
      .reverse() // thứ tự quét cũ -> mới để phiếu quét sau ghi đè phiếu trước
      .map((item) => item.confirmed);

    if (confirmedSheets.length === 0) {
      setNotice({
        type: "warning",
        text: "Chưa có phiếu nào đã xác nhận để chấm.",
      });
      return;
    }

    const mixed = props.mixResult && props.mixResult.variants.length > 0 ? props.mixResult : null;
    const fallback = mixed ? null : buildDefaultVariantAndKey(props.questions);
    const variants = mixed ? mixed.variants : [fallback!.variant];
    const answerKey = mixed ? mixed.answerKey : fallback!.answerKey;

    const result = toAttemptEvents(confirmedSheets, answerKey, variants);
    if (result.events.length === 0) {
      setNotice({
        type: "error",
        text: result.warnings[0]?.message || "Không tạo được bài làm hợp lệ từ các phiếu đã xác nhận.",
      });
      return;
    }

    props.onApplyPaperImport({
      fileName: `Chấm phiếu (${confirmedSheets.length} phiếu)`,
      events: result.events,
      warnings: result.warnings,
      questions: props.questions,
      mixResult: props.mixResult,
    });
  }, [items, props]);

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
            items.map((item) => {
              const sbdRaw = item.confirmed?.studentCode ?? item.sheet?.studentCode.value ?? "";
              const sbdNorm = sbdRaw ? normalizeStudentCode(sbdRaw) : "";
              const variant = item.confirmed?.variantCode ?? item.sheet?.variantCode.value ?? "";
              const rosterMismatch =
                normalizedRosterSet !== null &&
                sbdNorm.length > 0 &&
                !normalizedRosterSet.has(sbdNorm);
              const uncertainCount = item.sheet ? countUncertainAnswers(item.sheet) : 0;

              return h(
                "li",
                {
                  key: item.id,
                  className: `ve-omr-item is-${item.status}`,
                  "data-testid": `omr-item-${item.status}`,
                },
                h(
                  "div",
                  { className: "ve-omr-item-main" },
                  h(
                    "div",
                    { className: "ve-omr-item-head" },
                    h("strong", null, item.fileName),
                    item.status === "confirmed"
                      ? h(Tag, { color: "success" }, "Đã xác nhận")
                      : item.status === "needs_review"
                        ? h(
                            Tag,
                            { color: "warning" },
                            item.sheet?.blocked
                              ? "Chặn chấm — cần xác nhận SBD/mã đề"
                              : `Cần xác nhận ${uncertainCount} câu`,
                          )
                        : h(Tag, { color: "error" }, "Không đọc được"),
                    rosterMismatch
                      ? h(Tag, { color: "volcano" }, `SBD ${sbdRaw} không khớp danh sách`)
                      : null,
                    item.elapsedMs > 0
                      ? h("span", { className: "ve-omr-elapsed" }, `${item.elapsedMs} ms`)
                      : null,
                  ),
                  item.status === "error"
                    ? h("p", { className: "ve-omr-error-msg" }, item.errorMessage)
                    : h(
                        "p",
                        { className: "ve-omr-meta" },
                        `SBD: ${sbdRaw || "—"}`,
                        sbdRaw && sbdNorm !== sbdRaw ? ` (chuẩn hóa: ${sbdNorm})` : "",
                        ` · Mã đề: ${variant || "—"}`,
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
                          type: item.status === "needs_review" ? "primary" : "default",
                          onClick: () => setReviewId(item.id),
                          style: { minHeight: 44 },
                        },
                        item.status === "needs_review" ? "Xác nhận" : "Xem lại",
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
  );
}
