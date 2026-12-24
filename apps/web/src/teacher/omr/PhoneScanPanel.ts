import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card, Input, Space, Tag } from "antd";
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
import { qrToSvgMarkup } from "../live/qr";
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
import { decodeFileToSheetImage } from "./omrClient";

export interface PhoneScanPanelProps {
  bankId: string;
  examTitle?: string;
  disabled?: boolean;
  isBankDeleted?: (bankId: string) => boolean;
  onReceiveSheet: (
    targetBankId: string,
    fileName: string,
    image: ImageLike,
    thumbnailUrl: string,
  ) => Promise<void>;
  onWaitForSave?: (targetBankId: string) => Promise<boolean>;
}

interface ActivePhoneSession {
  sessionId: string;
  teacherToken: string;
  keyString: string;
  relayBase: string;
  joinLink: string;
  expiresAt: string;
  status: "open" | "closed";
  bankId: string;
}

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

export function PhoneScanPanel(props: PhoneScanPanelProps) {
  const { bankId, examTitle, disabled, isBankDeleted, onReceiveSheet, onWaitForSave } = props;

  const [relayUrl, setRelayUrl] = useState(() =>
    typeof window === "undefined" ? "" : defaultRelayUrl(window.location.origin),
  );
  const [session, setSession] = useState<ActivePhoneSession | null>(null);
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
  const sessionRef = useRef<ActivePhoneSession | null>(null);
  sessionRef.current = session;

  const qrSvgDataUrl = useMemo(() => {
    if (!session) return null;
    try {
      const svg = qrToSvgMarkup(session.joinLink, 4);
      return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    } catch {
      return null;
    }
  }, [session]);

  const pullAndProcess = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    if (pullingRef.current) {
      pullAgainRef.current = true;
      return;
    }
    pullingRef.current = true;
    setPulling(true);
    try {
      const key = await importKey(active.keyString);
      const res = await pullAttempts(
        active.relayBase,
        active.sessionId,
        active.teacherToken,
        cursorRef.current,
      );
      if (res.items.length === 0) {
        cursorRef.current = res.cursor;
        return;
      }

      const toAckValid: Array<{ attempt_id: string; seq: number }> = [];
      const toAckRejected: Array<{ attempt_id: string; seq: number }> = [];
      let addedNow = 0;
      let rejectedNow = 0;

      for (const item of res.items) {
        const prevSeq = seenSeqRef.current.get(item.attempt_id);
        if (!shouldAcceptAttemptSeq(prevSeq, item.seq)) {
          toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
          continue;
        }
        if (isBankDeleted?.(active.bankId)) break;

        let decodedPayload: unknown;
        try {
          decodedPayload = await decryptBody(
            key,
            item.ciphertext,
            attemptContext(active.sessionId, item.attempt_id, item.seq),
          );
        } catch {
          seenSeqRef.current.set(item.attempt_id, item.seq);
          rejectedNow += 1;
          toAckRejected.push({ attempt_id: item.attempt_id, seq: item.seq });
          continue;
        }

        if (!isValidPhonePayload(decodedPayload)) {
          seenSeqRef.current.set(item.attempt_id, item.seq);
          rejectedNow += 1;
          toAckRejected.push({ attempt_id: item.attempt_id, seq: item.seq });
          continue;
        }

        try {
          const bytes = base64ToBytes(decodedPayload.imageBase64);
          const safeBytes = new Uint8Array(bytes.byteLength);
          safeBytes.set(bytes);
          const file = new File([safeBytes], decodedPayload.fileName, { type: "image/jpeg" });
          const decoded = await decodeFileToSheetImage(file);
          if (isBankDeleted?.(active.bankId)) break;
          await onReceiveSheet(active.bankId, decodedPayload.fileName, decoded.image, decoded.thumbnailUrl);
          seenSeqRef.current.set(item.attempt_id, item.seq);
          addedNow += 1;
          toAckValid.push({ attempt_id: item.attempt_id, seq: item.seq });
        } catch {
          seenSeqRef.current.set(item.attempt_id, item.seq);
          rejectedNow += 1;
          toAckRejected.push({ attempt_id: item.attempt_id, seq: item.seq });
        }
      }

      // Chỉ ack các phiếu hợp lệ SAU KHI omrScans đã lưu xong vào IndexedDB.
      const ackList: Array<{ attempt_id: string; seq: number }> = [...toAckRejected];
      if (toAckValid.length > 0) {
        const savedOk = onWaitForSave ? await onWaitForSave(active.bankId) : true;
        if (savedOk) {
          ackList.push(...toAckValid);
        } else {
          setError("Chưa lưu được ảnh phiếu vào máy tính nên chưa xác nhận xóa bản mã trên máy chủ.");
        }
      }

      if (ackList.length > 0) {
        await ackAttempts(active.relayBase, active.sessionId, active.teacherToken, ackList);
      }

      cursorRef.current = res.cursor;
      if (addedNow > 0) {
        setReceivedCount((prev) => prev + addedNow);
        setNotice(`Đã nhận và đọc ${addedNow} phiếu từ điện thoại.`);
      }
      if (rejectedNow > 0) {
        setRejectedCount((prev) => prev + rejectedNow);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không kéo được ảnh từ máy chủ relay.");
    } finally {
      pullingRef.current = false;
      setPulling(false);
      if (pullAgainRef.current) {
        pullAgainRef.current = false;
        void pullAndProcess();
      }
    }
  }, [isBankDeleted, onReceiveSheet, onWaitForSave]);

  useEffect(() => {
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
    return stop;
  }, [session, pullAndProcess]);

  const handleStartSession = async () => {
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
      cursorRef.current = "";
      seenSeqRef.current = new Map();
      setCounts({ joined: 0, submitted: 0 });
      setReceivedCount(0);
      setRejectedCount(0);
      setSession({
        sessionId: created.session_id,
        teacherToken: created.teacher_token,
        keyString,
        relayBase: trimmedRelay,
        joinLink: link,
        expiresAt: created.expires_at,
        status: "open",
        bankId,
      });
      setNotice("Đã tạo phiên nhận ảnh. Mở mã QR bằng điện thoại để chụp phiếu.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tạo được phiên nhận ảnh từ điện thoại.");
    } finally {
      setCreating(false);
    }
  };

  const handleCloseSession = async () => {
    if (!session) return;
    setClosing(true);
    setError(null);
    try {
      await closeLiveSession(session.relayBase, session.sessionId, session.teacherToken);
      setSession((prev) => (prev ? { ...prev, status: "closed" } : null));
      setNotice("Đã đóng phiên nhận ảnh từ điện thoại.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không đóng được phiên nhận ảnh.");
    } finally {
      setClosing(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!session) return;
    setClosing(true);
    setError(null);
    try {
      await deleteLiveSession(session.relayBase, session.sessionId, session.teacherToken);
    } catch {
      // Vẫn xóa trạng thái trên màn hình nếu phiên đã hết hạn.
    } finally {
      cursorRef.current = "";
      seenSeqRef.current = new Map();
      setSession(null);
      setCounts({ joined: 0, submitted: 0 });
      setStreamStatus("idle");
      setClosing(false);
      setNotice("Đã xóa phiên nhận ảnh trên máy chủ.");
    }
  };

  const handleCopyLink = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.joinLink);
      setNotice("Đã sao chép liên kết chụp phiếu.");
    } catch {
      setError("Không sao chép tự động được. Hãy sao chép trực tiếp từ ô liên kết.");
    }
  };

  return h(
    "div",
    { "data-testid": "phone-scan-panel" },
    h(
      Card,
      {
        title: "Nhận ảnh từ điện thoại",
        size: "small",
      },
      h(
        Space,
        { direction: "vertical", size: 10, style: { width: "100%" } },
        error ? h(Alert, { type: "error", message: error, showIcon: true }) : null,
        notice ? h(Alert, { type: "info", message: notice, showIcon: true }) : null,
        rejectedCount > 0
          ? h(
              "div",
              { "data-testid": "phone-scan-rejected-alert" },
              h(Alert, {
                type: "warning",
                showIcon: true,
                message: `Đã loại ${rejectedCount} bản mã không giải mã được.`,
              }),
            )
          : null,

      !session
        ? h(
            Space,
            { direction: "vertical", size: 8, style: { width: "100%" } },
            h(
              "p",
              { className: "ve-omr-hint" },
              "Tạo mã QR tạm thời để điện thoại chụp phiếu và gửi bản mã đầu cuối về máy này. Relay không đọc được ảnh.",
            ),
            h(Input, {
              value: relayUrl,
              onChange: (e) => setRelayUrl(e.target.value),
              placeholder: "Địa chỉ máy chủ relay (vd: https://exam.example.com)",
              "aria-label": "Địa chỉ máy chủ relay cho phiên chụp phiếu",
              "data-testid": "phone-scan-relay-input",
              disabled: creating,
            }),
            h(
              Button,
              {
                type: "primary",
                loading: creating,
                disabled: Boolean(disabled),
                onClick: () => void handleStartSession(),
                "data-testid": "phone-scan-start-btn",
                style: { minHeight: 44 },
              },
              "Tạo mã QR nhận ảnh",
            ),
          )
        : h(
            Space,
            { direction: "vertical", size: 10, style: { width: "100%" } },
            h(
              Space,
              { wrap: true, size: 6 },
              h(
                Tag,
                { color: session.status === "open" ? "green" : "default" },
                session.status === "open" ? "Đang mở" : "Đã đóng",
              ),
              streamStatus === "connected" ? h(Tag, { color: "blue" }, "Đang lắng nghe") : null,
              h(Tag, null, `Đã nhận: ${receivedCount}`),
              h(Tag, null, `Trên relay: ${counts.submitted}`),
            ),
            qrSvgDataUrl
              ? h(
                  "div",
                  { className: "live-qr-card" },
                  h("img", {
                    src: qrSvgDataUrl,
                    alt: "Mã QR chụp phiếu từ điện thoại",
                    className: "live-qr-img",
                    style: { width: 176, height: 176 },
                  }),
                )
              : h("p", { className: "ve-omr-hint" }, "Liên kết quá dài để tạo mã QR."),
            h(Input, {
              value: session.joinLink,
              readOnly: true,
              "aria-label": "Liên kết chụp phiếu trên điện thoại",
              "data-testid": "phone-scan-link-input",
            }),
            h(
              Space,
              { wrap: true },
              h(
                Button,
                {
                  onClick: () => void handleCopyLink(),
                  "data-testid": "phone-scan-copy-btn",
                },
                "Sao chép liên kết",
              ),
              h(
                Button,
                {
                  type: "primary",
                  loading: pulling,
                  onClick: () => void pullAndProcess(),
                  "data-testid": "phone-scan-pull-btn",
                },
                "Kéo ảnh ngay",
              ),
              session.status === "open"
                ? h(
                    Button,
                    {
                      loading: closing,
                      onClick: () => void handleCloseSession(),
                      "data-testid": "phone-scan-close-btn",
                    },
                    "Đóng phiên",
                  )
                : null,
              h(
                Button,
                {
                  danger: true,
                  loading: closing,
                  onClick: () => void handleDeleteSession(),
                  "data-testid": "phone-scan-delete-btn",
                },
                "Xóa phiên",
              ),
            ),
          ),
      ),
    ),
  );
}
