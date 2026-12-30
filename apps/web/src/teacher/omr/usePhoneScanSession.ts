import { useCallback, useEffect, useRef, useState } from "react";
import type { ImageLike } from "@vietexam/core/omr/types";
import { base64ToBytes } from "../../scanner/imageCompress";
import type { ScanExamMeta, ScanPhonePayload } from "../../scanner/types";
import {
  attemptContext,
  decryptBody,
  encryptBody,
  examContext,
  generateKey,
  importKey,
  joinUrl,
  shouldAcceptAttemptSeq,
} from "../live/liveCrypto";
import {
  ackAttempts,
  closeScanSessionForLedger,
  createLiveSession,
  defaultRelayUrl,
  deleteLiveSession,
  pullAttempts,
  subscribeLiveCounts,
} from "../live/relayTeacherClient";
import {
  assertSameOriginJoinUrl,
  MAX_SCAN_IMAGE_DIMENSION,
  validateJpegBytesAndDimensions,
} from "./imageValidation";
import type { LiveCounts } from "../live/types";
import {
  isScanSessionCloseRequested,
  loadActivePhoneScanSession,
  loadPendingScanSessionCloses,
  migrateLegacyActiveScanSession,
  readOmrClearEpoch,
  recordCreatedScanSession,
  removeScanSessionFromLedger,
  saveActivePhoneScanSession,
  type ScanSessionLedgerEntry,
  type StoredPhoneScanSession,
} from "../storage";
import type { SavePhoneItemFn, SavePhoneItemResult, ScannedItem } from "./ScanView";
import { RelayNetworkError, toUserMessage } from "../userError";

function isValidPhonePayload(value: unknown): value is ScanPhonePayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.v === 1 &&
    typeof v.fileName === "string" &&
    v.fileName.length > 0 &&
    v.mime === "image/jpeg" &&
    typeof v.imageBase64 === "string" &&
    v.imageBase64.length > 0
  );
}

let bgErrorIdSeq = 1;

export interface PhoneScanItemOutcome {
  rev?: unknown;
  ackable: boolean;
}

/**
 * Tính cursor kế tiếp sau một lượt kéo phiếu.
 * - Mất mạng lúc ack: giữ nguyên cursor.
 * - Cả lô đã xử lý an toàn: tiến tới `responseCursor`.
 * - Có phiếu lỗi nhưng relay trả đủ `rev` cho từng phiếu: chỉ tiến tới `rev` của phiếu cuối
 *   trong đoạn LIÊN TIẾP từ đầu lô đã lưu/ack thành công (không giả định `rev` không cách quãng).
 * - Relay cũ không trả `rev`: giữ nguyên cursor khi có phiếu lỗi.
 */
export function computeNextPhoneScanCursor(opts: {
  currentCursor: string;
  responseCursor: string;
  allItemsHaveRev: boolean;
  outcomes: readonly PhoneScanItemOutcome[];
  hasUnsavedItem: boolean;
  ackFailed: boolean;
}): string {
  if (opts.ackFailed) return opts.currentCursor;
  if (!opts.hasUnsavedItem) return opts.responseCursor;
  if (!opts.allItemsHaveRev) return opts.currentCursor;
  let lastContiguousRev: number | null = null;
  for (const outcome of opts.outcomes) {
    if (!outcome.ackable) break;
    lastContiguousRev = outcome.rev as number;
  }
  return lastContiguousRev !== null ? String(lastContiguousRev) : opts.currentCursor;
}

export interface PhoneScanController {
  relayUrl: string;
  setRelayUrl: (url: string) => void;
  session: StoredPhoneScanSession | null;
  counts: LiveCounts;
  streamStatus: "idle" | "connected" | "reconnecting" | "closed";
  receivedCount: number;
  rejectedCount: number;
  creating: boolean;
  pulling: boolean;
  closing: boolean;
  pendingCloseCount: number;
  closingPending: boolean;
  pendingCloseEndsAt: string | null;
  closeAllDone: boolean;
  notice: string | null;
  error: string | null;
  startSession: (bankId: string, examTitle?: string) => Promise<void>;
  pullNow: () => Promise<void>;
  closeSession: () => Promise<void>;
  deleteSession: () => Promise<void>;
  retryClosePending: () => Promise<number>;
  afterClassDataCleared: (pendingEntries: ScanSessionLedgerEntry[]) => Promise<number>;
}

export interface UsePhoneScanSessionOptions {
  isBankDeleted: (bankId: string) => boolean;
  getOmrEpoch: () => number;
  onSavePhoneItem: SavePhoneItemFn;
  receiveHandlerRef: {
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
}

export function usePhoneScanSession(opts: UsePhoneScanSessionOptions): PhoneScanController {
  const { isBankDeleted, getOmrEpoch, onSavePhoneItem, receiveHandlerRef } = opts;

  const [relayUrl, setRelayUrl] = useState(() =>
    typeof window === "undefined" ? "" : defaultRelayUrl(window.location.origin),
  );
  const [session, setSession] = useState<StoredPhoneScanSession | null>(null);
  const [counts, setCounts] = useState<LiveCounts>({ joined: 0, submitted: 0 });
  const [streamStatus, setStreamStatus] = useState<"idle" | "connected" | "reconnecting" | "closed">("idle");
  const [receivedCount, setReceivedCount] = useState(0);
  const [rejectedCount, setRejectedCount] = useState(0);
  const [creating, setCreating] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [closing, setClosing] = useState(false);
  const [pendingCloseEntries, setPendingCloseEntries] = useState<ScanSessionLedgerEntry[]>([]);
  const [closingPending, setClosingPending] = useState(false);
  const [closeAllDone, setCloseAllDone] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cursorRef = useRef("");
  const seenSeqRef = useRef<Map<string, number>>(new Map());
  const pullingRef = useRef(false);
  const pullAgainRef = useRef(false);
  const sessionRef = useRef<StoredPhoneScanSession | null>(null);
  const stopStreamRef = useRef<(() => void) | null>(null);
  const closingPendingRef = useRef(false);
  sessionRef.current = session;

  const persistSession = useCallback(async (next: StoredPhoneScanSession | null): Promise<boolean> => {
    if (!next) {
      return false;
    }
    return saveActivePhoneScanSession(next).catch(() => true);
  }, []);

  const stopLocalSessionState = useCallback(() => {
    stopStreamRef.current?.();
    stopStreamRef.current = null;
    cursorRef.current = "";
    seenSeqRef.current = new Map();
    pullAgainRef.current = false;
    sessionRef.current = null;
    setSession(null);
    setCounts({ joined: 0, submitted: 0 });
    setReceivedCount(0);
    setRejectedCount(0);
    setStreamStatus("idle");
    setNotice(null);
    setError(null);
  }, []);

  const closeLedgerEntries = useCallback(async (initialEntries?: ScanSessionLedgerEntry[]): Promise<number> => {
    if (closingPendingRef.current) {
      return (await loadPendingScanSessionCloses().catch(() => [])).length;
    }
    closingPendingRef.current = true;
    setClosingPending(true);
    try {
      const targets = initialEntries ?? (await loadPendingScanSessionCloses().catch(() => []));
      if (targets.length === 0) {
        setPendingCloseEntries([]);
        return 0;
      }
      setPendingCloseEntries(targets);
      setCloseAllDone(false);
      await Promise.allSettled(
        targets.map(async (entry) => {
          await closeScanSessionForLedger(entry.relayBase, entry.sessionId, entry.teacherToken, {
            timeoutMs: 4_000,
          });
          await removeScanSessionFromLedger(entry.sessionId, false);
        }),
      );
      const remaining = await loadPendingScanSessionCloses().catch(() => targets);
      setPendingCloseEntries(remaining);
      if (remaining.length === 0) {
        setCloseAllDone(true);
      }
      return remaining.length;
    } finally {
      closingPendingRef.current = false;
      setClosingPending(false);
    }
  }, []);

  const retryClosePending = useCallback(async (): Promise<number> => {
    return closeLedgerEntries();
  }, [closeLedgerEntries]);

  const recordErrorItem = useCallback(
    async (
      targetBankId: string,
      fileName: string,
      thumbnailUrl: string,
      message: string,
      expectedEpoch: number,
      phoneKey: string,
    ): Promise<SavePhoneItemResult> => {
      if (isBankDeleted(targetBankId) || getOmrEpoch() !== expectedEpoch) return "stale";
      const entry: ScannedItem = {
        id: `scan-phone-err-${Date.now()}-${bgErrorIdSeq++}`,
        phoneKey,
        fileName,
        source: "phone",
        scannedAt: new Date().toISOString(),
        status: "error",
        elapsedMs: 0,
        thumbnailUrl,
        sheet: null,
        confirmed: null,
        errorCode: "BAD_IMAGE",
        errorMessage: message,
      };
      return onSavePhoneItem(targetBankId, entry, expectedEpoch);
    },
    [isBankDeleted, getOmrEpoch, onSavePhoneItem],
  );

  const processDecryptedInBackground = useCallback(
    async (
      targetBankId: string,
      fileName: string,
      image: ImageLike,
      thumbnailUrl: string,
      expectedEpoch: number,
      phoneKey: string,
    ): Promise<SavePhoneItemResult> => {
      const { readSheetInWorker } = await import("./omrClient");
      const output = await readSheetInWorker(image);
      if (isBankDeleted(targetBankId) || getOmrEpoch() !== expectedEpoch) return "stale";
      const id = `scan-phone-${Date.now()}-${bgErrorIdSeq++}`;
      const scannedAt = new Date().toISOString();
      if (!output.result.ok) {
        const entry: ScannedItem = {
          id,
          phoneKey,
          fileName,
          source: "phone",
          scannedAt,
          status: "error",
          elapsedMs: output.elapsedMs,
          thumbnailUrl,
          sheet: null,
          confirmed: null,
          errorCode: output.result.error.code,
          errorMessage: output.result.error.message,
        };
        return onSavePhoneItem(targetBankId, entry, expectedEpoch);
      }
      // Khi nhận ảnh ngoài tab Chấm phiếu: lưu dạng needs_review để giáo viên đối chiếu đề khi mở lại tab.
      const entry: ScannedItem = {
        id,
        phoneKey,
        fileName,
        source: "phone",
        scannedAt,
        status: "needs_review",
        elapsedMs: output.elapsedMs,
        thumbnailUrl,
        sheet: output.result.sheet,
        confirmed: null,
        errorCode: null,
        errorMessage: null,
      };
      return onSavePhoneItem(targetBankId, entry, expectedEpoch);
    },
    [isBankDeleted, getOmrEpoch, onSavePhoneItem],
  );

  const pullAndProcess = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    if (await isScanSessionCloseRequested(active.sessionId).catch(() => false)) {
      if (sessionRef.current?.sessionId === active.sessionId) {
        stopLocalSessionState();
      }
      return;
    }
    if (pullingRef.current) {
      pullAgainRef.current = true;
      return;
    }
    pullingRef.current = true;
    setPulling(true);
    const startEpoch = getOmrEpoch();
    try {
      const key = await importKey(active.keyString);
      const res = await pullAttempts(
        active.relayBase,
        active.sessionId,
        active.teacherToken,
        cursorRef.current,
      );
      if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
        return;
      }
      if (res.items.length === 0) {
        if (await isScanSessionCloseRequested(active.sessionId).catch(() => false)) {
          if (sessionRef.current?.sessionId === active.sessionId) {
            stopLocalSessionState();
          }
          return;
        }
        cursorRef.current = res.cursor;
        return;
      }

      const toAckValid: Array<{ attempt_id: string; seq: number }> = [];
      const toAckRejected: Array<{ attempt_id: string; seq: number }> = [];
      const itemOutcomes: PhoneScanItemOutcome[] = [];
      const allItemsHaveRev =
        res.items.length > 0 &&
        res.items.every(
          (entry) => typeof entry.rev === "number" && Number.isSafeInteger(entry.rev) && entry.rev >= 0,
        );
      let addedNow = 0;
      let rejectedNow = 0;
      let readFailedNow = 0;
      let saveFailedNow = 0;
      let hasUnsavedItem = false;

      for (const item of res.items) {
        if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
          return;
        }
        const prevSeq = seenSeqRef.current.get(item.attempt_id);
        if (!shouldAcceptAttemptSeq(prevSeq, item.seq)) {
          toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
          itemOutcomes.push({ rev: item.rev, ackable: true });
          continue;
        }
        if (isBankDeleted(active.bankId)) {
          hasUnsavedItem = true;
          itemOutcomes.push({ rev: item.rev, ackable: false });
          break;
        }

        const phoneKey = `phone:${active.sessionId}:${item.attempt_id}:${item.seq}`;

        // 1. Giải mã & kiểm tra định dạng — CHỈ lỗi bước này mới tính "không giải mã được".
        let decodedPayload: unknown;
        try {
          decodedPayload = await decryptBody(
            key,
            item.ciphertext,
            attemptContext(active.sessionId, item.attempt_id, item.seq),
          );
        } catch {
          rejectedNow += 1;
          toAckRejected.push({ attempt_id: item.attempt_id, seq: item.seq });
          itemOutcomes.push({ rev: item.rev, ackable: true });
          continue;
        }

        if (!isValidPhonePayload(decodedPayload)) {
          rejectedNow += 1;
          toAckRejected.push({ attempt_id: item.attempt_id, seq: item.seq });
          itemOutcomes.push({ rev: item.rev, ackable: true });
          continue;
        }

        // 2. Giải mã thành công → giải nén ảnh & đọc phiếu.
        // Xác nhận lưu theo TỪNG phiếu bằng Promise riêng của phiếu đó (chống trùng theo phoneKey).
        // Chỉ ack & đánh dấu seenSeq khi IndexedDB xác nhận đã ghi thành công phiếu đó.
        let thumbnailUrl = "";
        let decodedImage: ImageLike | null = null;
        let readThrew = false;
        let readErrMessage = "";
        try {
          const bytes = base64ToBytes(decodedPayload.imageBase64);
          // Điểm 5: kiểm magic bytes JPEG + kích thước header TRƯỚC khi giải nén.
          validateJpegBytesAndDimensions(bytes);
          const { decodeFileToSheetImage } = await import("./omrClient");
          const safeBytes = new Uint8Array(bytes.byteLength);
          safeBytes.set(bytes);
          const file = new File([safeBytes], decodedPayload.fileName, { type: "image/jpeg" });
          const decoded = await decodeFileToSheetImage(file, {
            maxNaturalDimension: MAX_SCAN_IMAGE_DIMENSION,
          });
          thumbnailUrl = decoded.thumbnailUrl;
          decodedImage = decoded.image;
        } catch (decodeErr) {
          readThrew = true;
          readErrMessage = toUserMessage(decodeErr, "xu-ly-anh");
        }
        if (isBankDeleted(active.bankId) || getOmrEpoch() !== startEpoch) return;

        if (!readThrew && decodedImage) {
          let saveStatus: SavePhoneItemResult;
          try {
            const handler = receiveHandlerRef.current;
            saveStatus = handler
              ? await handler(
                  active.bankId,
                  decodedPayload.fileName,
                  decodedImage,
                  thumbnailUrl,
                  startEpoch,
                  phoneKey,
                )
              : await processDecryptedInBackground(
                  active.bankId,
                  decodedPayload.fileName,
                  decodedImage,
                  thumbnailUrl,
                  startEpoch,
                  phoneKey,
                );
          } catch (err) {
            // Phân biệt lỗi ghi IndexedDB với lỗi đọc phiếu:
            // Nếu recordErrorItem cũng bị lỗi ghi → không ack để lần kéo sau lấy lại.
            if (getOmrEpoch() !== startEpoch) return;
            if (err instanceof Error && err.name === "QuotaExceededError") {
              saveFailedNow += 1;
              hasUnsavedItem = true;
              itemOutcomes.push({ rev: item.rev, ackable: false });
              continue;
            }
            if (err && typeof err === "object" && "name" in err && String((err as { name: unknown }).name) === "QuotaExceededError") {
              saveFailedNow += 1;
              hasUnsavedItem = true;
              itemOutcomes.push({ rev: item.rev, ackable: false });
              continue;
            }
            // Nếu chính việc ghi IndexedDB ném lỗi không phải worker, đánh dấu chưa lưu được.
            if (err && typeof err === "object" && "name" in err && /IDB|IndexedDB|Abort|Quota|Constraint|Transaction|Data|UnknownError/i.test(String((err as { name: unknown }).name))) {
              saveFailedNow += 1;
              hasUnsavedItem = true;
              itemOutcomes.push({ rev: item.rev, ackable: false });
              continue;
            }
            readThrew = true;
            readErrMessage = toUserMessage(err, "xu-ly-anh");
            saveStatus = "stale";
          }
          if (getOmrEpoch() !== startEpoch) return;
          if (!readThrew) {
            if (saveStatus === "saved") {
              addedNow += 1;
              toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
              seenSeqRef.current.set(item.attempt_id, item.seq);
              itemOutcomes.push({ rev: item.rev, ackable: true });
            } else if (saveStatus === "duplicate") {
              toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
              seenSeqRef.current.set(item.attempt_id, item.seq);
              itemOutcomes.push({ rev: item.rev, ackable: true });
            } else {
              hasUnsavedItem = true;
              itemOutcomes.push({ rev: item.rev, ackable: false });
            }
            continue;
          }
        }

        // Lỗi giải nén/đọc phiếu → lưu phiếu lỗi vào IndexedDB để giáo viên thấy, chỉ ack nếu lưu thành công.
        try {
          const errSaveStatus = await recordErrorItem(
            active.bankId,
            decodedPayload.fileName,
            thumbnailUrl,
            readErrMessage,
            startEpoch,
            phoneKey,
          );
          if (getOmrEpoch() !== startEpoch) return;
          if (errSaveStatus === "saved") {
            readFailedNow += 1;
            toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
            seenSeqRef.current.set(item.attempt_id, item.seq);
            itemOutcomes.push({ rev: item.rev, ackable: true });
          } else if (errSaveStatus === "duplicate") {
            toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
            seenSeqRef.current.set(item.attempt_id, item.seq);
            itemOutcomes.push({ rev: item.rev, ackable: true });
          } else {
            hasUnsavedItem = true;
            itemOutcomes.push({ rev: item.rev, ackable: false });
          }
        } catch {
          if (getOmrEpoch() !== startEpoch) return;
          saveFailedNow += 1;
          hasUnsavedItem = true;
          itemOutcomes.push({ rev: item.rev, ackable: false });
        }
      }

      if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
        return;
      }

      for (const entry of toAckRejected) {
        seenSeqRef.current.set(entry.attempt_id, entry.seq);
      }

      // Chỉ ack đúng những phiếu đã xác nhận lưu (hoặc đã có trùng phoneKey / không giải mã được).
      const ackList: Array<{ attempt_id: string; seq: number }> = [...toAckRejected, ...toAckValid];
      let ackError: unknown = null;
      if (ackList.length > 0) {
        try {
          await ackAttempts(active.relayBase, active.sessionId, active.teacherToken, ackList);
        } catch (err) {
          ackError = err;
        }
      }

      if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
        return;
      }

      // Khi relay trả rev cho từng phiếu, tiến cursor tới rev của phiếu cuối trong đoạn liên tiếp đã lưu/ack.
      // Khi mất mạng lúc ack hoặc relay cũ không trả rev, giữ nguyên cursor hiện tại.
      const nextCursor = computeNextPhoneScanCursor({
        currentCursor: cursorRef.current,
        responseCursor: res.cursor,
        allItemsHaveRev,
        outcomes: itemOutcomes,
        hasUnsavedItem,
        ackFailed: ackError !== null,
      });
      cursorRef.current = nextCursor;
      const nextReceived = active.receivedCount + addedNow;
      const nextRejected = active.rejectedCount + rejectedNow;
      const updatedSession: StoredPhoneScanSession = {
        ...active,
        cursor: nextCursor,
        receivedCount: nextReceived,
        rejectedCount: nextRejected,
      };
      sessionRef.current = updatedSession;
      setSession(updatedSession);
      const persisted = await persistSession(updatedSession);
      if (!persisted && sessionRef.current?.sessionId === updatedSession.sessionId) {
        stopLocalSessionState();
        return;
      }

      if (addedNow > 0) {
        setReceivedCount(nextReceived);
        setNotice(`Đã nhận và đọc ${addedNow} phiếu từ điện thoại.`);
      }
      if (rejectedNow > 0) {
        setRejectedCount(nextRejected);
      }
      if (ackError) {
        setError(
          ackError instanceof RelayNetworkError
            ? toUserMessage(
                ackError.op === "ack"
                  ? ackError
                  : new RelayNetworkError(ackError.message, { cause: ackError, op: "ack" }),
                "nhan-anh",
              )
            : `Đã lưu phiếu trên máy nhưng chưa xác nhận được với máy chủ. ${toUserMessage(ackError, "nhan-anh")}`,
        );
      } else if (saveFailedNow > 0) {
        setError("Chưa lưu được ảnh phiếu vào máy tính nên chưa xác nhận xóa bản mã trên máy chủ.");
      } else if (readFailedNow > 0) {
        setError(`Có ${readFailedNow} ảnh từ điện thoại bị lỗi khi đọc trên máy — đã lưu vào danh sách phiếu lỗi.`);
      } else {
        setError(null);
      }
    } catch (err) {
      if (getOmrEpoch() === startEpoch) {
        setError(toUserMessage(err, "nhan-anh"));
      }
    } finally {
      pullingRef.current = false;
      setPulling(false);
      if (pullAgainRef.current && sessionRef.current?.status === "open") {
        pullAgainRef.current = false;
        void pullAndProcess();
      }
    }
  }, [
    getOmrEpoch,
    isBankDeleted,
    persistSession,
    processDecryptedInBackground,
    receiveHandlerRef,
    recordErrorItem,
    stopLocalSessionState,
  ]);

  // Khôi phục phiên scan từ IndexedDB khi mở lại tab giáo viên, đồng thời chuyển đổi khóa cũ và thử đóng các phiên chờ.
  useEffect(() => {
    let cancelled = false;
    void migrateLegacyActiveScanSession()
      .catch(() => {})
      .then(async () => {
        const [saved, pending] = await Promise.all([
          loadActivePhoneScanSession().catch(() => null),
          loadPendingScanSessionCloses().catch(() => []),
        ]);
        if (cancelled) return;
        if (saved) {
          cursorRef.current = saved.cursor;
          sessionRef.current = saved;
          setSession(saved);
          setRelayUrl(saved.relayBase);
          setReceivedCount(saved.receivedCount);
          setRejectedCount(saved.rejectedCount);
          if (saved.status === "open") {
            void pullAndProcess();
          }
        }
        if (pending.length > 0) {
          setPendingCloseEntries(pending);
          setCloseAllDone(false);
          void closeLedgerEntries(pending);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [closeLedgerEntries]);

  // Tự thử đóng lại khi có mạng lại và mỗi 30 giây nếu còn phiên chờ.
  const pendingCloseCount = pendingCloseEntries.length;
  useEffect(() => {
    if (pendingCloseCount === 0) return;
    const onOnline = () => {
      void retryClosePending();
    };
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => {
      void retryClosePending();
    }, 30_000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [pendingCloseCount, retryClosePending]);

  // Giữ SSE mở xuyên suốt các tab khi phiên còn mở.
  useEffect(() => {
    stopStreamRef.current?.();
    stopStreamRef.current = null;
    if (!session || session.status !== "open") {
      setStreamStatus("idle");
      return;
    }
    const stop = subscribeLiveCounts(
      session.relayBase,
      session.sessionId,
      session.teacherToken,
      (nextCounts) => {
        setCounts(nextCounts);
        if (nextCounts.submitted > 0) {
          void pullAndProcess();
        }
      },
      (status) => {
        setStreamStatus(status);
      },
    );
    stopStreamRef.current = stop;
    return () => {
      stop();
      if (stopStreamRef.current === stop) stopStreamRef.current = null;
    };
  }, [session?.sessionId, session?.status, session?.relayBase, session?.teacherToken, pullAndProcess]);

  const startSession = useCallback(
    async (bankId: string, examTitle?: string) => {
      const trimmedRelay = relayUrl.trim().replace(/\/+$/, "");
      if (!trimmedRelay) {
        setError("Nhập địa chỉ máy chủ relay (ví dụ https://exam.example.com) trước khi tạo mã QR.");
        return;
      }
      setError(null);
      setNotice(null);
      setCreating(true);
      try {
        const expectedClearEpoch = await readOmrClearEpoch();
        const keyString = generateKey();
        const key = await importKey(keyString);
        const meta: ScanExamMeta = {
          v: 1,
          kind: "scan",
          title: examTitle?.trim() || "Phiên chụp phiếu",
          createdAt: new Date().toISOString(),
        };
        const examCiphertext = await encryptBody(key, meta, examContext());
        const endsAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
        const created = await createLiveSession(trimmedRelay, {
          kind: "scan",
          exam_ciphertext: examCiphertext,
          ends_at: endsAt,
        });
        // Điểm 4: từ chối join_url_base khác origin với relayBase người dùng nhập,
        // nhưng vẫn ghi sổ với closeRequested=true để đóng phiên vừa tạo thay vì mất token.
        let verifiedJoinBase = "";
        let joinUrlError: unknown = null;
        try {
          verifiedJoinBase = assertSameOriginJoinUrl(created.join_url_base, trimmedRelay);
        } catch (err) {
          joinUrlError = err;
        }
        const next: StoredPhoneScanSession | null = joinUrlError
          ? null
          : {
              sessionId: created.session_id,
              teacherToken: created.teacher_token,
              keyString,
              relayBase: trimmedRelay,
              joinLink: joinUrl(`${verifiedJoinBase}/${created.session_id}`, keyString),
              expiresAt: created.expires_at,
              status: "open",
              bankId,
              cursor: "",
              receivedCount: 0,
              rejectedCount: 0,
            };

        const ledgerEntry: Omit<ScanSessionLedgerEntry, "closeRequested"> = {
          sessionId: created.session_id,
          relayBase: trimmedRelay,
          teacherToken: created.teacher_token,
          endsAt: created.expires_at || endsAt,
          createdAt: new Date().toISOString(),
        };

        let recorded: { closeRequested: boolean; entry: ScanSessionLedgerEntry };
        try {
          recorded = await recordCreatedScanSession({
            ledgerEntry,
            activeSession: next,
            expectedClearEpoch,
            forceCloseRequested: Boolean(joinUrlError),
          });
        } catch (storageErr) {
          // Không ghi sổ được thì không hiện QR và cố gắng đóng ngay.
          void closeScanSessionForLedger(trimmedRelay, created.session_id, created.teacher_token, {
            timeoutMs: 4_000,
          }).catch(() => {});
          setError(toUserMessage(storageErr, "mo-phien"));
          return;
        }

        if (recorded.closeRequested || !next) {
          // Dữ liệu lớp đã bị xóa trong lúc đang tạo phiên hoặc join_url_base sai origin.
          void closeLedgerEntries([recorded.entry]);
          if (joinUrlError) {
            setError(toUserMessage(joinUrlError, "mo-phien"));
          } else {
            setNotice("Dữ liệu lớp vừa được xóa nên phiên nhận ảnh mới đã được yêu cầu đóng.");
          }
          return;
        }

        cursorRef.current = "";
        seenSeqRef.current = new Map();
        setCounts({ joined: 0, submitted: 0 });
        setReceivedCount(0);
        setRejectedCount(0);
        setCloseAllDone(false);
        sessionRef.current = next;
        setSession(next);
        setNotice("Đã tạo phiên nhận ảnh. Mở mã QR bằng điện thoại để chụp phiếu.");
      } catch (err) {
        setError(toUserMessage(err, "mo-phien"));
      } finally {
        setCreating(false);
      }
    },
    [relayUrl, closeLedgerEntries],
  );

  const afterClassDataCleared = useCallback(
    async (pendingEntries: ScanSessionLedgerEntry[]): Promise<number> => {
      stopLocalSessionState();
      if (pendingEntries.length === 0) {
        const currentPending = await loadPendingScanSessionCloses().catch(() => []);
        if (currentPending.length === 0) {
          setPendingCloseEntries([]);
          return 0;
        }
        return closeLedgerEntries(currentPending);
      }
      return closeLedgerEntries(pendingEntries);
    },
    [stopLocalSessionState, closeLedgerEntries],
  );

  const closeSession = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    setClosing(true);
    setError(null);
    let alreadyGone: boolean;
    try {
      const outcome = await closeScanSessionForLedger(active.relayBase, active.sessionId, active.teacherToken, {
        timeoutMs: 4_000,
      });
      alreadyGone = outcome === "not_found";
    } catch (err) {
      setClosing(false);
      setError(
        `${toUserMessage(err, "dong-phien")} Khóa phiên vẫn được giữ trên máy để bạn thử lại.`,
      );
      return;
    }
    await removeScanSessionFromLedger(active.sessionId, true).catch(() => {});
    stopLocalSessionState();
    setClosing(false);
    setNotice(
      alreadyGone
        ? "Phiên không còn trên máy chủ (404); đã xóa khóa khỏi máy tính."
        : "Đã đóng phiên nhận ảnh và xóa khóa khỏi máy tính.",
    );
  }, [stopLocalSessionState]);

  const deleteSession = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    setClosing(true);
    setError(null);
    try {
      await deleteLiveSession(active.relayBase, active.sessionId, active.teacherToken);
    } catch (err) {
      setClosing(false);
      setError(
        `${toUserMessage(err, "xoa-phien")} Khóa phiên vẫn được giữ trên máy để bạn thử lại.`,
      );
      return;
    }
    await removeScanSessionFromLedger(active.sessionId, true).catch(() => {});
    stopLocalSessionState();
    setClosing(false);
    setNotice("Đã xóa phiên nhận ảnh trên máy chủ và máy tính.");
  }, [stopLocalSessionState]);

  const pendingCloseEndsAt = pendingCloseEntries.reduce<string | null>((latest, entry) => {
    if (!entry.endsAt) return latest;
    const ms = Date.parse(entry.endsAt);
    if (!Number.isFinite(ms)) return latest;
    if (!latest) return entry.endsAt;
    return ms > Date.parse(latest) ? entry.endsAt : latest;
  }, null);

  return {
    relayUrl,
    setRelayUrl,
    session,
    counts,
    streamStatus,
    receivedCount,
    rejectedCount,
    creating,
    pulling,
    closing,
    pendingCloseCount,
    closingPending,
    pendingCloseEndsAt,
    closeAllDone,
    notice,
    error,
    startSession,
    pullNow: pullAndProcess,
    closeSession,
    deleteSession,
    retryClosePending,
    afterClassDataCleared,
  };
}
