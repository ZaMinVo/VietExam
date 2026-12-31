import { createElement as h, useCallback, useEffect, useRef, useState } from "react";
import { decryptBody, encryptBody, importKey, type SessionKey } from "@vietexam/core/crypto";
import { toUserMessage } from "../teacher/userError";
import { compressFileToScanPayload, compressVideoToScanPayload } from "./imageCompress";
import {
  fetchScanSession,
  MAX_SCAN_PAYLOAD_BYTES,
  measureScanBodyBytes,
  parseScannerLink,
  putScanSnapshot,
} from "./relayScannerClient";
import { loadQueueForSession, saveQueueItem } from "./storage";
import type { ScanExamMeta, ScanPhonePayload, ScanQueueItem } from "./types";

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function statusLabel(status: ScanQueueItem["status"]): string {
  switch (status) {
    case "sent":
      return "Đã gửi";
    case "pending":
      return "Chờ gửi";
    case "closed":
      return "Phiên đã đóng";
    case "failed":
      return "Lỗi gửi";
  }
}

function stripKeyHashFromUrl(): void {
  try {
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  } catch {
    // Ignore history restrictions in exotic embedded contexts.
  }
}

const SCAN_KEY_PREFIX = "vietexam-scan-key:";

function scanSessionIdFromPath(pathname: string): string | null {
  const match = /^\/c\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

function saveScannerKey(sessionId: string, key: string): void {
  try {
    window.sessionStorage.setItem(`${SCAN_KEY_PREFIX}${sessionId}`, key);
  } catch {
    // Ignore storage restrictions.
  }
}

function loadScannerKey(sessionId: string): string | null {
  try {
    return window.sessionStorage.getItem(`${SCAN_KEY_PREFIX}${sessionId}`);
  } catch {
    return null;
  }
}

function resolveScannerLink(): ReturnType<typeof parseScannerLink> {
  const parsed = parseScannerLink(window.location.href);
  if (parsed) {
    saveScannerKey(parsed.sessionId, parsed.key);
    stripKeyHashFromUrl();
    return parsed;
  }
  const sessionId = scanSessionIdFromPath(window.location.pathname);
  if (!sessionId) return null;
  const savedKey = loadScannerKey(sessionId);
  if (!savedKey) return null;
  const origin = window.location.origin;
  if (!origin.startsWith("http://") && !origin.startsWith("https://")) return null;
  return { sessionId, key: savedKey, relayBase: origin };
}

export function ScannerApp() {
  const linkRef = useRef<ReturnType<typeof parseScannerLink> | undefined>(undefined);
  if (linkRef.current === undefined) {
    linkRef.current = resolveScannerLink();
  }
  const link = linkRef.current;

  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionMeta, setSessionMeta] = useState<ScanExamMeta | null>(null);
  const [sessionClosed, setSessionClosed] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [queue, setQueue] = useState<ScanQueueItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [flushing, setFlushing] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const keyRef = useRef<SessionKey | null>(null);
  const flushingRef = useRef(false);
  const flushAgainRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);
  const sessionClosedRef = useRef(false);
  const unmountedRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureInputRef = useRef<HTMLInputElement | null>(null);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearRetryTimer();
      stopCamera();
    };
  }, [stopCamera, clearRetryTimer]);

  const flushQueue = useCallback(async () => {
    if (!link || sessionClosedRef.current) return;
    if (flushingRef.current) {
      flushAgainRef.current = true;
      return;
    }
    clearRetryTimer();
    flushingRef.current = true;
    setFlushing(true);
    let shouldScheduleRetry = false;
    try {
      do {
        flushAgainRef.current = false;
        shouldScheduleRetry = false;
        const stored = await loadQueueForSession(link.sessionId);
        if (!unmountedRef.current) setQueue(stored);
        const pending = stored
          .filter((item) => item.status === "pending" && item.ciphertext.length > 0)
          .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));

        for (const item of pending) {
          if (sessionClosedRef.current || unmountedRef.current) break;
          const result = await putScanSnapshot(link.relayBase, link.sessionId, item.attempt_id, {
            seq: item.seq,
            submitted: true,
            ciphertext: item.ciphertext,
          });

          if (result.ok) {
            retryAttemptRef.current = 0;
            const updated: ScanQueueItem = {
              ...item,
              status: "sent",
              attempts: item.attempts + 1,
              ciphertext: "",
              lastError: undefined,
            };
            await saveQueueItem(updated);
            if (!unmountedRef.current) {
              setQueue((prev) => prev.map((q) => (q.attempt_id === updated.attempt_id ? updated : q)));
            }
            continue;
          }

          if (result.stopSession === "closed") {
            sessionClosedRef.current = true;
            if (!unmountedRef.current) setSessionClosed(true);
            const updated: ScanQueueItem = {
              ...item,
              status: "closed",
              attempts: item.attempts + 1,
              lastError: result.message,
            };
            await saveQueueItem(updated);
            if (!unmountedRef.current) {
              setQueue((prev) => prev.map((q) => (q.attempt_id === updated.attempt_id ? updated : q)));
              setActionError(result.message);
            }
            break;
          }

          if (result.stopSession === "not_found") {
            sessionClosedRef.current = true;
            if (!unmountedRef.current) setSessionError(result.message);
            const updated: ScanQueueItem = {
              ...item,
              status: "failed",
              attempts: item.attempts + 1,
              lastError: result.message,
            };
            await saveQueueItem(updated);
            if (!unmountedRef.current) {
              setQueue((prev) => prev.map((q) => (q.attempt_id === updated.attempt_id ? updated : q)));
            }
            break;
          }

          const updated: ScanQueueItem = {
            ...item,
            status: result.retryable ? "pending" : "failed",
            attempts: item.attempts + 1,
            lastError: result.message,
          };
          await saveQueueItem(updated);
          if (!unmountedRef.current) {
            setQueue((prev) => prev.map((q) => (q.attempt_id === updated.attempt_id ? updated : q)));
          }
          if (result.retryable) {
            shouldScheduleRetry = true;
            flushAgainRef.current = false;
            if (!unmountedRef.current) setNotice(result.message);
            break;
          }
          if (!unmountedRef.current) setActionError(result.message);
        }
      } while (flushAgainRef.current && !sessionClosedRef.current && !unmountedRef.current);
    } finally {
      flushingRef.current = false;
      if (!unmountedRef.current) setFlushing(false);
      if (shouldScheduleRetry && !sessionClosedRef.current && !unmountedRef.current) {
        const delayMs = Math.min(30_000, 1500 * 2 ** retryAttemptRef.current);
        retryAttemptRef.current = Math.min(retryAttemptRef.current + 1, 5);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          void flushQueue();
        }, delayMs);
      }
    }
  }, [link, clearRetryTimer]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      setNotice("Đã có mạng trở lại. Đang gửi các phiếu chờ…");
      void flushQueue();
    };
    const onOffline = () => {
      setOnline(false);
      setNotice("Đang ngoại tuyến — ảnh chụp vẫn được lưu trên máy và sẽ tự gửi khi có mạng.");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [flushQueue]);

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      if (!link) {
        setSessionError(
          "Đường dẫn chụp phiếu không hợp lệ hoặc thiếu khóa giải mã (#k=). Vui lòng quét lại mã QR trên máy tính giáo viên.",
        );
        setLoading(false);
        return;
      }
      try {
        const key = await importKey(link.key);
        if (cancelled) return;
        keyRef.current = key;

        const existingQueue = await loadQueueForSession(link.sessionId);
        if (!cancelled) setQueue(existingQueue);

        const session = await fetchScanSession(link.relayBase, link.sessionId);
        if (cancelled) return;

        if (session.kind && session.kind !== "scan") {
          setSessionError("Mã QR này không phải phiên chụp phiếu. Vui lòng quét đúng mã QR ở tab Chấm phiếu.");
          setLoading(false);
          return;
        }

        const decrypted = await decryptBody(key, session.exam_ciphertext, { field: "exam" });
        if (cancelled) return;
        const meta = (decrypted && typeof decrypted === "object" ? decrypted : { v: 1, kind: "scan" }) as ScanExamMeta;
        setSessionMeta(meta);

        if (session.status === "closed") {
          sessionClosedRef.current = true;
          setSessionClosed(true);
        }
        setLoading(false);
        if (session.status !== "closed" && existingQueue.some((item) => item.status === "pending")) {
          void flushQueue();
        }
      } catch (err) {
        if (cancelled) return;
        setSessionError(toUserMessage(err, "mo-phien-chup"));
        setLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [link, flushQueue]);

  const enqueuePayload = useCallback(
    async (payload: ScanPhonePayload) => {
      if (!link || !keyRef.current) return;
      const attemptId = crypto.randomUUID();
      const seq = 1;
      const ciphertext = await encryptBody(keyRef.current, payload, {
        field: "attempt",
        sessionId: link.sessionId,
        attemptId,
        seq,
      });
      const byteLength = measureScanBodyBytes({ seq, submitted: true, ciphertext });
      const oversized = byteLength > MAX_SCAN_PAYLOAD_BYTES;

      const item: ScanQueueItem = {
        attempt_id: attemptId,
        session_id: link.sessionId,
        seq,
        ciphertext: oversized ? "" : ciphertext,
        fileName: payload.fileName,
        capturedAt: payload.capturedAt,
        byteLength,
        status: oversized ? "failed" : sessionClosedRef.current ? "closed" : "pending",
        attempts: 0,
        lastError: oversized
          ? `Ảnh sau nén và mã hóa vẫn vượt 128 KB (${Math.ceil(byteLength / 1024)} KB). Hãy chụp gần và rõ hơn.`
          : sessionClosedRef.current
            ? "Phiên nhận ảnh đã đóng."
            : undefined,
      };
      await saveQueueItem(item);
      setQueue((prev) => [item, ...prev]);

      if (oversized) {
        setActionError(item.lastError ?? "Ảnh vượt quá giới hạn 128 KB.");
        return;
      }
      if (sessionClosedRef.current) {
        setActionError("Phiên nhận ảnh đã đóng.");
        return;
      }
      setNotice(`Đã mã hóa và xếp hàng "${payload.fileName}" (${Math.ceil(byteLength / 1024)} KB).`);
      void flushQueue();
    },
    [link, flushQueue],
  );

  const handleFilesSelected = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      setActionError(null);
      setNotice(null);
      setBusy(true);
      try {
        for (const file of Array.from(fileList)) {
          try {
            const payload = await compressFileToScanPayload(file);
            await enqueuePayload(payload);
          } catch (err) {
            setActionError(toUserMessage(err, "xu-ly-anh"));
          }
        }
      } finally {
        setBusy(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (captureInputRef.current) captureInputRef.current.value = "";
      }
    },
    [enqueuePayload],
  );

  const handleStartCamera = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Trình duyệt không hỗ trợ mở camera trực tiếp. Hãy dùng nút \"Chụp bằng camera máy\".");
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setCameraError("Không truy cập được camera. Hãy cấp quyền hoặc dùng nút \"Chụp bằng camera máy\".");
    }
  }, [stopCamera]);

  const handleCaptureFromCamera = useCallback(async () => {
    if (!videoRef.current) return;
    setActionError(null);
    setBusy(true);
    try {
      const payload = await compressVideoToScanPayload(videoRef.current);
      await enqueuePayload(payload);
    } catch (err) {
      setActionError(toUserMessage(err, "xu-ly-anh"));
    } finally {
      setBusy(false);
    }
  }, [enqueuePayload]);

  const pendingCount = queue.filter((q) => q.status === "pending").length;
  const sentCount = queue.filter((q) => q.status === "sent").length;

  return h(
    "main",
    { className: "scanner-shell", "data-testid": "scanner-app" },
    h(
      "header",
      { className: "scanner-header" },
      h("h1", { className: "scanner-title" }, "Chụp phiếu gửi giáo viên"),
      h(
        "p",
        { className: "scanner-subtitle" },
        sessionMeta?.title
          ? `${sessionMeta.title} · Mã hóa đầu cuối trên điện thoại.`
          : "Ảnh được nén và mã hóa trên điện thoại trước khi gửi lên máy tính giáo viên.",
      ),
      h(
        "div",
        { className: "scanner-status-row" },
        h(
          "span",
          { className: `scanner-pill ${online ? "is-ok" : "is-warn"}`, "data-testid": "scanner-network-status" },
          online ? "Trực tuyến" : "Ngoại tuyến",
        ),
        sessionClosed
          ? h("span", { className: "scanner-pill is-error" }, "Phiên đã đóng")
          : null,
        pendingCount > 0
          ? h("span", { className: "scanner-pill is-warn", "data-testid": "scanner-pending-count" }, `${pendingCount} chờ gửi`)
          : null,
        sentCount > 0
          ? h("span", { className: "scanner-pill is-ok", "data-testid": "scanner-sent-count" }, `${sentCount} đã gửi`)
          : null,
      ),
    ),

    loading
      ? h("section", { className: "scanner-card", role: "status" }, "Đang kiểm tra phiên nhận ảnh…")
      : sessionError
        ? h(
            "section",
            { className: "scanner-card scanner-alert-error", role: "alert", "data-testid": "scanner-session-error" },
            sessionError,
          )
        : h(
            "div",
            { className: "scanner-body" },
            actionError
              ? h("div", { className: "scanner-card scanner-alert-error", role: "alert" }, actionError)
              : null,
            notice
              ? h("div", { className: "scanner-card scanner-alert-info", role: "status" }, notice)
              : null,

            h(
              "section",
              { className: "scanner-card" },
              h("h2", { className: "scanner-section-title" }, "Chụp hoặc chọn ảnh phiếu"),
              h("input", {
                ref: captureInputRef,
                type: "file",
                accept: "image/*",
                capture: "environment",
                className: "sr-only",
                "data-testid": "scanner-capture-input",
                disabled: busy || sessionClosed,
                onChange: (e) => void handleFilesSelected(e.target.files),
              }),
              h("input", {
                ref: fileInputRef,
                type: "file",
                accept: "image/*",
                multiple: true,
                className: "sr-only",
                "data-testid": "scanner-file-input",
                disabled: busy || sessionClosed,
                onChange: (e) => void handleFilesSelected(e.target.files),
              }),
              h(
                "div",
                { className: "scanner-actions" },
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary scanner-btn",
                    disabled: busy || sessionClosed,
                    onClick: () => captureInputRef.current?.click(),
                  },
                  busy ? "Đang xử lý ảnh…" : "Chụp bằng camera máy",
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn scanner-btn",
                    disabled: busy || sessionClosed,
                    onClick: () => fileInputRef.current?.click(),
                  },
                  "Chọn ảnh có sẵn",
                ),
                cameraActive
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "btn scanner-btn",
                        onClick: stopCamera,
                      },
                      "Tắt camera trực tiếp",
                    )
                  : h(
                      "button",
                      {
                        type: "button",
                        className: "btn scanner-btn",
                        disabled: busy || sessionClosed,
                        onClick: () => void handleStartCamera(),
                      },
                      "Mở camera trực tiếp",
                    ),
              ),
              cameraError
                ? h("p", { className: "scanner-hint scanner-text-error", role: "alert" }, cameraError)
                : null,
              cameraActive
                ? h(
                    "div",
                    { className: "scanner-camera-box" },
                    h("video", {
                      ref: videoRef,
                      className: "scanner-video",
                      playsInline: true,
                      muted: true,
                      autoPlay: true,
                    }),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-primary scanner-btn",
                        disabled: busy || sessionClosed,
                        onClick: () => void handleCaptureFromCamera(),
                      },
                      "Chụp ảnh ngay",
                    ),
                  )
                : null,
              h(
                "p",
                { className: "scanner-hint" },
                "Đặt phiếu phẳng, đủ sáng và thấy rõ 4 ô vuông đen ở 4 góc.",
              ),
            ),

            h(
              "section",
              { className: "scanner-card" },
              h(
                "div",
                { className: "scanner-queue-head" },
                h("h2", { className: "scanner-section-title" }, `Hàng đợi gửi (${queue.length})`),
                pendingCount > 0 && !sessionClosed
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-sm",
                        disabled: flushing,
                        onClick: () => void flushQueue(),
                      },
                      flushing ? "Đang gửi…" : "Gửi lại",
                    )
                  : null,
              ),
              queue.length === 0
                ? h("p", { className: "scanner-hint" }, "Chưa có phiếu nào được chụp trong phiên này.")
                : h(
                    "ul",
                    { className: "scanner-queue-list", "data-testid": "scanner-queue-list" },
                    queue.map((item) =>
                      h(
                        "li",
                        { key: item.attempt_id, className: "scanner-queue-item", "data-status": item.status },
                        h(
                          "div",
                          { className: "scanner-queue-main" },
                          h("span", { className: "scanner-queue-name" }, item.fileName),
                          h(
                            "span",
                            { className: "scanner-queue-meta" },
                            `${formatTime(item.capturedAt)} · ${Math.ceil(item.byteLength / 1024)} KB`,
                          ),
                          item.lastError
                            ? h("span", { className: "scanner-queue-error" }, item.lastError)
                            : null,
                        ),
                        h(
                          "span",
                          {
                            className: `scanner-pill ${
                              item.status === "sent"
                                ? "is-ok"
                                : item.status === "pending"
                                  ? "is-warn"
                                  : "is-error"
                            }`,
                          },
                          statusLabel(item.status),
                        ),
                      ),
                    ),
                  ),
            ),
          ),
    h(
      "footer",
      { className: "ve-legal-footer", "data-testid": "scanner-legal-footer" },
      h("span", null, "VietExam · Dữ liệu lưu trên máy bạn · "),
      h(
        "a",
        { href: "/privacy.html", target: "_blank", rel: "noopener noreferrer" },
        "Chính sách quyền riêng tư",
        h("span", { className: "sr-only" }, " (mở thẻ mới)"),
      ),
      h("span", null, " · "),
      h(
        "a",
        { href: "/terms.html", target: "_blank", rel: "noopener noreferrer" },
        "Điều khoản sử dụng",
        h("span", { className: "sr-only" }, " (mở thẻ mới)"),
      ),
    ),
  );
}
