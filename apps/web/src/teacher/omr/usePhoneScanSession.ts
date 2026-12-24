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
  closeLiveSession,
  createLiveSession,
  defaultRelayUrl,
  deleteLiveSession,
  pullAttempts,
  subscribeLiveCounts,
} from "../live/relayTeacherClient";
import type { LiveCounts } from "../live/types";
import {
  clearActivePhoneScanSession,
  loadActivePhoneScanSession,
  saveActivePhoneScanSession,
  type StoredPhoneScanSession,
} from "../storage";
import type { ScannedItem } from "./ScanView";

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
  notice: string | null;
  error: string | null;
  startSession: (bankId: string, examTitle?: string) => Promise<void>;
  pullNow: () => Promise<void>;
  closeSession: () => Promise<void>;
  deleteSession: () => Promise<void>;
  closeLocalOnly: () => Promise<StoredPhoneScanSession | null>;
  closeRemoteInBackground: (target: StoredPhoneScanSession) => void;
  closeAndClearLocal: () => Promise<void>;
}

export interface UsePhoneScanSessionOptions {
  isBankDeleted: (bankId: string) => boolean;
  getOmrEpoch: () => number;
  onItemsChange: (
    bankId: string,
    updater: ScannedItem[] | ((prev: ScannedItem[]) => ScannedItem[]),
    expectedEpoch?: number,
  ) => boolean;
  onWaitForSave: (bankId: string) => Promise<boolean>;
  receiveHandlerRef: {
    current:
      | ((
          targetBankId: string,
          fileName: string,
          image: ImageLike,
          thumbnailUrl: string,
          expectedEpoch: number,
        ) => Promise<void>)
      | null;
  };
}

export function usePhoneScanSession(opts: UsePhoneScanSessionOptions): PhoneScanController {
  const { isBankDeleted, getOmrEpoch, onItemsChange, onWaitForSave, receiveHandlerRef } = opts;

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
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cursorRef = useRef("");
  const seenSeqRef = useRef<Map<string, number>>(new Map());
  const pullingRef = useRef(false);
  const pullAgainRef = useRef(false);
  const sessionRef = useRef<StoredPhoneScanSession | null>(null);
  const stopStreamRef = useRef<(() => void) | null>(null);
  sessionRef.current = session;

  const persistSession = useCallback(async (next: StoredPhoneScanSession | null) => {
    if (!next) {
      await clearActivePhoneScanSession().catch(() => {});
      return;
    }
    await saveActivePhoneScanSession(next).catch(() => {});
  }, []);

  const recordErrorItem = useCallback(
    (targetBankId: string, fileName: string, thumbnailUrl: string, message: string, expectedEpoch: number) => {
      if (isBankDeleted(targetBankId) || getOmrEpoch() !== expectedEpoch) return false;
      const entry: ScannedItem = {
        id: `scan-phone-err-${Date.now()}-${bgErrorIdSeq++}`,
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
      return onItemsChange(targetBankId, (prev) => [entry, ...prev], expectedEpoch);
    },
    [isBankDeleted, getOmrEpoch, onItemsChange],
  );

  const processDecryptedInBackground = useCallback(
    async (
      targetBankId: string,
      fileName: string,
      image: ImageLike,
      thumbnailUrl: string,
      expectedEpoch: number,
    ) => {
      const { readSheetInWorker } = await import("./omrClient");
      const output = await readSheetInWorker(image);
      if (isBankDeleted(targetBankId) || getOmrEpoch() !== expectedEpoch) return;
      const id = `scan-phone-${Date.now()}-${bgErrorIdSeq++}`;
      const scannedAt = new Date().toISOString();
      if (!output.result.ok) {
        const entry: ScannedItem = {
          id,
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
        onItemsChange(targetBankId, (prev) => [entry, ...prev], expectedEpoch);
        return;
      }
      // Khi nhận ảnh ngoài tab Chấm phiếu: lưu dạng needs_review để giáo viên đối chiếu đề khi mở lại tab.
      const entry: ScannedItem = {
        id,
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
      onItemsChange(targetBankId, (prev) => [entry, ...prev], expectedEpoch);
    },
    [isBankDeleted, getOmrEpoch, onItemsChange],
  );

  const pullAndProcess = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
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
        cursorRef.current = res.cursor;
        return;
      }

      const toAckValid: Array<{ attempt_id: string; seq: number }> = [];
      const toAckRejected: Array<{ attempt_id: string; seq: number }> = [];
      let addedNow = 0;
      let rejectedNow = 0;
      let readFailedNow = 0;
      let hasUnsavedItem = false;

      for (const item of res.items) {
        if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
          return;
        }
        const prevSeq = seenSeqRef.current.get(item.attempt_id);
        if (!shouldAcceptAttemptSeq(prevSeq, item.seq)) {
          toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
          continue;
        }
        if (isBankDeleted(active.bankId)) {
          hasUnsavedItem = true;
          break;
        }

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
          continue;
        }

        if (!isValidPhonePayload(decodedPayload)) {
          rejectedNow += 1;
          toAckRejected.push({ attempt_id: item.attempt_id, seq: item.seq });
          continue;
        }

        // 2. Giải mã thành công → giải nén ảnh & đọc phiếu.
        // Nếu bộ đọc lỗi / ném ngoại lệ: lưu phiếu dạng "error" vào omrScans để giáo viên thấy,
        // rồi mới ack sau khi IndexedDB ghi thành công. Không tính nhầm vào "không giải mã được".
        let thumbnailUrl = "";
        try {
          const { decodeFileToSheetImage } = await import("./omrClient");
          const bytes = base64ToBytes(decodedPayload.imageBase64);
          const safeBytes = new Uint8Array(bytes.byteLength);
          safeBytes.set(bytes);
          const file = new File([safeBytes], decodedPayload.fileName, { type: "image/jpeg" });
          const decoded = await decodeFileToSheetImage(file);
          thumbnailUrl = decoded.thumbnailUrl;
          if (isBankDeleted(active.bankId) || getOmrEpoch() !== startEpoch) return;

          const handler = receiveHandlerRef.current;
          if (handler) {
            await handler(active.bankId, decodedPayload.fileName, decoded.image, decoded.thumbnailUrl, startEpoch);
          } else {
            await processDecryptedInBackground(
              active.bankId,
              decodedPayload.fileName,
              decoded.image,
              decoded.thumbnailUrl,
              startEpoch,
            );
          }
          if (getOmrEpoch() !== startEpoch) return;
          addedNow += 1;
          toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
        } catch (readErr) {
          if (getOmrEpoch() !== startEpoch) return;
          const msg =
            readErr instanceof Error
              ? `Không đọc được ảnh phiếu từ điện thoại: ${readErr.message}`
              : "Không đọc được ảnh phiếu từ điện thoại (lỗi bộ đọc).";
          const savedQueued = recordErrorItem(
            active.bankId,
            decodedPayload.fileName,
            thumbnailUrl,
            msg,
            startEpoch,
          );
          if (savedQueued) {
            readFailedNow += 1;
            toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
          } else {
            hasUnsavedItem = true;
          }
        }
      }

      if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
        return;
      }

      // Chỉ ack & tiến cursor cho các phiếu (cả đọc được và phiếu lưu dạng lỗi)
      // SAU KHI IndexedDB đã lưu xong.
      const ackList: Array<{ attempt_id: string; seq: number }> = [...toAckRejected];
      let savedValidOk = true;
      if (toAckValid.length > 0) {
        savedValidOk = await onWaitForSave(active.bankId);
        if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
          return;
        }
        if (savedValidOk) {
          ackList.push(...toAckValid);
          for (const entry of toAckValid) {
            seenSeqRef.current.set(entry.attempt_id, entry.seq);
          }
        } else {
          hasUnsavedItem = true;
          setError("Chưa lưu được ảnh phiếu vào máy tính nên chưa xác nhận xóa bản mã trên máy chủ.");
        }
      }

      for (const entry of toAckRejected) {
        seenSeqRef.current.set(entry.attempt_id, entry.seq);
      }

      if (ackList.length > 0) {
        await ackAttempts(active.relayBase, active.sessionId, active.teacherToken, ackList);
      }

      if (getOmrEpoch() !== startEpoch || sessionRef.current?.sessionId !== active.sessionId) {
        return;
      }

      const nextCursor = hasUnsavedItem ? cursorRef.current : res.cursor;
      cursorRef.current = nextCursor;
      const committedAdded = savedValidOk ? addedNow : 0;
      const committedReadFailed = savedValidOk ? readFailedNow : 0;
      const nextReceived = active.receivedCount + committedAdded;
      const nextRejected = active.rejectedCount + rejectedNow;
      const updatedSession: StoredPhoneScanSession = {
        ...active,
        cursor: nextCursor,
        receivedCount: nextReceived,
        rejectedCount: nextRejected,
      };
      sessionRef.current = updatedSession;
      setSession(updatedSession);
      void persistSession(updatedSession);

      if (committedAdded > 0) {
        setReceivedCount(nextReceived);
        setNotice(`Đã nhận và đọc ${committedAdded} phiếu từ điện thoại.`);
      }
      if (committedReadFailed > 0) {
        setError(`Có ${committedReadFailed} ảnh từ điện thoại bị lỗi khi đọc trên máy — đã lưu vào danh sách phiếu lỗi.`);
      }
      if (rejectedNow > 0) {
        setRejectedCount(nextRejected);
      }
    } catch (err) {
      if (getOmrEpoch() === startEpoch) {
        setError(err instanceof Error ? err.message : "Không kéo được ảnh từ máy chủ relay.");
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
    onWaitForSave,
    persistSession,
    processDecryptedInBackground,
    receiveHandlerRef,
    recordErrorItem,
  ]);

  // Khôi phục phiên scan từ IndexedDB khi mở lại tab giáo viên.
  useEffect(() => {
    let cancelled = false;
    void loadActivePhoneScanSession().then((saved) => {
      if (cancelled || !saved) return;
      cursorRef.current = saved.cursor;
      sessionRef.current = saved;
      setSession(saved);
      setRelayUrl(saved.relayBase);
      setReceivedCount(saved.receivedCount);
      setRejectedCount(saved.rejectedCount);
      if (saved.status === "open") {
        void pullAndProcess();
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
        const link = joinUrl(`${created.join_url_base.replace(/\/+$/, "")}/${created.session_id}`, keyString);
        const next: StoredPhoneScanSession = {
          sessionId: created.session_id,
          teacherToken: created.teacher_token,
          keyString,
          relayBase: trimmedRelay,
          joinLink: link,
          expiresAt: created.expires_at,
          status: "open",
          bankId,
          cursor: "",
          receivedCount: 0,
          rejectedCount: 0,
        };
        cursorRef.current = "";
        seenSeqRef.current = new Map();
        setCounts({ joined: 0, submitted: 0 });
        setReceivedCount(0);
        setRejectedCount(0);
        sessionRef.current = next;
        setSession(next);
        await persistSession(next);
        setNotice("Đã tạo phiên nhận ảnh. Mở mã QR bằng điện thoại để chụp phiếu.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Không tạo được phiên nhận ảnh từ điện thoại.");
      } finally {
        setCreating(false);
      }
    },
    [relayUrl, persistSession],
  );

  const closeLocalOnly = useCallback(async (): Promise<StoredPhoneScanSession | null> => {
    const active = sessionRef.current;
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
    await persistSession(null);
    return active && active.status === "open" ? active : null;
  }, [persistSession]);

  const closeRemoteInBackground = useCallback((target: StoredPhoneScanSession) => {
    void closeLiveSession(target.relayBase, target.sessionId, target.teacherToken, {
      timeoutMs: 4_000,
    }).catch(() => {
      // Lỗi mạng/quá giờ không chặn xóa dữ liệu trên máy; phiên trên máy chủ sẽ tự hết hạn.
    });
  }, []);

  const closeAndClearLocal = useCallback(async () => {
    const active = await closeLocalOnly();
    if (active) {
      closeRemoteInBackground(active);
    }
  }, [closeLocalOnly, closeRemoteInBackground]);

  const closeSession = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    setClosing(true);
    setError(null);
    try {
      await closeLiveSession(active.relayBase, active.sessionId, active.teacherToken);
    } catch {
      // Vẫn xóa khóa+token khỏi máy nếu phiên đã hết hạn trên relay.
    } finally {
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      cursorRef.current = "";
      seenSeqRef.current = new Map();
      pullAgainRef.current = false;
      sessionRef.current = null;
      setSession(null);
      setCounts({ joined: 0, submitted: 0 });
      setStreamStatus("idle");
      await persistSession(null);
      setClosing(false);
      setNotice("Đã đóng phiên nhận ảnh và xóa khóa khỏi máy tính.");
    }
  }, [persistSession]);

  const deleteSession = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    setClosing(true);
    setError(null);
    try {
      await deleteLiveSession(active.relayBase, active.sessionId, active.teacherToken);
    } catch {
      // Vẫn xóa khóa+token trên máy nếu phiên đã hết hạn.
    } finally {
      stopStreamRef.current?.();
      stopStreamRef.current = null;
      cursorRef.current = "";
      seenSeqRef.current = new Map();
      pullAgainRef.current = false;
      sessionRef.current = null;
      setSession(null);
      setCounts({ joined: 0, submitted: 0 });
      setStreamStatus("idle");
      await persistSession(null);
      setClosing(false);
      setNotice("Đã xóa phiên nhận ảnh trên máy chủ và máy tính.");
    }
  }, [persistSession]);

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
    notice,
    error,
    startSession,
    pullNow: pullAndProcess,
    closeSession,
    deleteSession,
    closeLocalOnly,
    closeRemoteInBackground,
    closeAndClearLocal,
  };
}
