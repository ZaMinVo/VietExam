import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttemptEvent, AttemptSnapshot, OptionId, QuestionId, RichBlock } from "@vietexam/core/schema";
import { toUserMessage } from "../teacher/userError";
import { createExamCrypto, type ExamCrypto } from "./crypto";
import { fetchSession, parseStudentLink, putAttemptSnapshot, type ParsedStudentLink } from "./relayClient";
import {
  clearAllStudentData,
  clearExpiredStudentSessions,
  clearOtherSessions,
  clearSessionData,
  loadAttempt,
  loadCachedExam,
  loadCachedReveal,
  saveAttempt,
  saveCachedExam,
  saveCachedReveal,
} from "./storage";
import type { StudentAttemptRecord, StudentExamPayload, StudentRevealPayload } from "./types";

const OPTION_LABELS = "ABCDEF";

function optionPositionLabel(options: readonly { id: OptionId }[], optionId: OptionId): string {
  const index = options.findIndex((o) => o.id === optionId);
  if (index >= 0 && index < OPTION_LABELS.length) {
    return OPTION_LABELS[index]!;
  }
  return optionId;
}

function renderBlocks(blocks: RichBlock[]): string {
  return blocks.map((b) => b.text).join(" ");
}

function generateAttemptId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "0 giây";
  const secs = Math.max(0, Math.round(ms / 1000));
  if (secs < 60) return `${secs} giây`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}p ${rem}g`;
}

function createInitialEvents(
  exam: StudentExamPayload,
  sessionId: string,
  attemptId: string,
  studentCode: string,
): AttemptEvent[] {
  const now = new Date().toISOString();
  return exam.questions.map((q) => ({
    attempt_id: attemptId,
    session_id: sessionId,
    student_code: studentCode,
    variant_code: exam.variant_code,
    question_id: q.id,
    position: q.position,
    selected: null,
    time_spent_ms: 0,
    answered_at: now,
  }));
}

const SESSION_KEY_PREFIX = "vietexam-key:";

function readInitialLink(): ParsedStudentLink | null {
  const parsed = parseStudentLink(window.location.href);
  if (parsed) {
    // Lưu khóa theo tab để reload offline vẫn giải mã được, rồi xóa ngay #k= khỏi thanh địa chỉ.
    try {
      window.sessionStorage.setItem(`${SESSION_KEY_PREFIX}${parsed.sessionId}`, parsed.key);
    } catch {
      // Bỏ qua nếu trình duyệt chặn sessionStorage.
    }
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    return parsed;
  }

  // Fallback khi reload sau khi #k= đã bị xóa khỏi thanh địa chỉ.
  const url = new URL(window.location.href);
  const pathMatch = url.pathname.match(/^\/s\/([^/]+)\/?$/);
  const sessionId = pathMatch?.[1]
    ? decodeURIComponent(pathMatch[1])
    : url.searchParams.get("session")?.trim() ?? "";
  if (!sessionId) return null;
  try {
    const savedKey = window.sessionStorage.getItem(`${SESSION_KEY_PREFIX}${sessionId}`) ?? "";
    if (!savedKey) return null;
    return { sessionId, key: savedKey, relayBase: url.origin };
  } catch {
    return null;
  }
}

function removeSavedSessionKey(sessionId: string): void {
  try {
    window.sessionStorage.removeItem(`${SESSION_KEY_PREFIX}${sessionId}`);
  } catch {
    // Bỏ qua nếu sessionStorage không khả dụng.
  }
}

export function StudentApp() {
  const link = useMemo(() => readInitialLink(), []);
  const cryptoRef = useRef<ExamCrypto | null>(null);
  const attemptRef = useRef<StudentAttemptRecord | null>(null);
  const flushInFlightRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const retryDelayRef = useRef(1000);
  const questionStartRef = useRef<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadRetryTick, setLoadRetryTick] = useState(0);
  const [exam, setExam] = useState<StudentExamPayload | null>(null);
  const [reveal, setReveal] = useState<StudentRevealPayload | null>(null);
  const [attempt, setAttempt] = useState<StudentAttemptRecord | null>(null);
  const [studentCodeInput, setStudentCodeInput] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [checkingReveal, setCheckingReveal] = useState(false);
  const [revealNotice, setRevealNotice] = useState<string | null>(null);
  const [confirmClearPending, setConfirmClearPending] = useState(false);
  const [sessionStatus, setSessionStatus] = useState<"open" | "closed">("open");
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  attemptRef.current = attempt;

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const flushQueue = useCallback(async () => {
    if (!link) return;
    if (flushInFlightRef.current) return;
    const current = attemptRef.current;
    if (!current || current.pending_seq === null || current.pending_ciphertext === null || current.session_closed) {
      return;
    }

    const seqToSend = current.pending_seq;
    const ciphertextToSend = current.pending_ciphertext;
    const submittedToSend = current.submitted;

    flushInFlightRef.current = true;
    setSyncing(true);
    try {
      const result = await putAttemptSnapshot(link.relayBase, link.sessionId, current.attempt_id, {
        seq: seqToSend,
        submitted: submittedToSend,
        ciphertext: ciphertextToSend,
      });

      const latest = attemptRef.current;
      if (!latest) return;

      if (result.ok) {
        retryDelayRef.current = 1000;
        clearRetryTimer();
        const acked = Math.max(latest.last_acked_seq, result.stored_seq);
        const stillPending = latest.pending_seq !== null && latest.pending_seq > acked;
        const updated: StudentAttemptRecord = {
          ...latest,
          last_acked_seq: acked,
          pending_seq: stillPending ? latest.pending_seq : null,
          pending_ciphertext: stillPending ? latest.pending_ciphertext : null,
          last_error: null,
          updated_at: new Date().toISOString(),
        };
        attemptRef.current = updated;
        await saveAttempt(updated);
        setAttempt(updated);

        // Nếu học sinh trả lời thêm trong lúc đang gửi bản cũ, gửi tiếp bản mới nhất.
        if (stillPending) {
          flushInFlightRef.current = false;
          setSyncing(false);
          void flushQueue();
          return;
        }

        // Bài đã nộp và relay đã xác nhận bản mới nhất → xóa dữ liệu trên máy dùng chung.
        if (updated.submitted) {
          await clearSessionData(link.sessionId);
          removeSavedSessionKey(link.sessionId);
        }
      } else if (result.closed) {
        clearRetryTimer();
        setSessionStatus("closed");
        const updated: StudentAttemptRecord = {
          ...latest,
          session_closed: true,
          last_error: result.message,
          updated_at: new Date().toISOString(),
        };
        attemptRef.current = updated;
        await saveAttempt(updated);
        setAttempt(updated);
      } else {
        const updated: StudentAttemptRecord = {
          ...latest,
          last_error: result.message,
          updated_at: new Date().toISOString(),
        };
        attemptRef.current = updated;
        await saveAttempt(updated);
        setAttempt(updated);

        // Lên lịch tự gửi lại khi lỗi mạng/server.
        clearRetryTimer();
        const delay = retryDelayRef.current;
        retryDelayRef.current = Math.min(10_000, delay * 2);
        retryTimerRef.current = window.setTimeout(() => {
          void flushQueue();
        }, delay);
      }
    } finally {
      flushInFlightRef.current = false;
      setSyncing(false);
    }
  }, [clearRetryTimer, link]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      retryDelayRef.current = 1000;
      void flushQueue();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      clearRetryTimer();
    };
  }, [clearRetryTimer, flushQueue]);

  // Nạp khóa, đọc cache IndexedDB, sau đó làm mới từ relay nếu có mạng.
  useEffect(() => {
    let cancelled = false;
    let loadRetryTimer: number | null = null;

    async function hydrate() {
      // Tự xóa dữ liệu các phiên quá 7 ngày (trừ bài còn chờ gửi < 24 giờ) và bản ghi mồ côi ngay khi mở trang.
      try {
        await clearExpiredStudentSessions(Date.now(), link?.sessionId);
      } catch {
        // Không chặn mở trang nếu IndexedDB không khả dụng.
      }

      if (!link) {
        setLoadError("Đường dẫn bài làm không hợp lệ hoặc thiếu khóa giải mã (#k=). Vui lòng quét lại mã QR từ giáo viên.");
        setLoading(false);
        return;
      }

      try {
        const cryptoImpl = await createExamCrypto(link.key);
        if (cancelled) return;
        cryptoRef.current = cryptoImpl;

        // Mở link phiên khác → xóa sạch dữ liệu phiên cũ còn sót trên máy dùng chung.
        await clearOtherSessions(link.sessionId);

        const [savedAttempt, cachedExam, cachedReveal] = await Promise.all([
          loadAttempt(link.sessionId),
          loadCachedExam(link.sessionId),
          loadCachedReveal(link.sessionId),
        ]);
        if (cancelled) return;

        if (cachedExam) setExam(cachedExam);
        if (cachedReveal) setReveal(cachedReveal);
        if (savedAttempt) {
          attemptRef.current = savedAttempt;
          setAttempt(savedAttempt);
          setStudentCodeInput(savedAttempt.student_code);
        }

        try {
          const remote = await fetchSession(link.relayBase, link.sessionId);
          if (cancelled) return;
          setSessionStatus(remote.status);
          setLoadError(null);

          const parsedExam = (await cryptoImpl.decrypt(remote.exam_ciphertext, { field: "exam" })) as StudentExamPayload;
          if (cancelled) return;
          setExam(parsedExam);
          await saveCachedExam(link.sessionId, parsedExam);

          if (remote.reveal_ciphertext) {
            const parsedReveal = (await cryptoImpl.decrypt(remote.reveal_ciphertext, {
              field: "reveal",
              sessionId: link.sessionId,
            })) as StudentRevealPayload;
            if (!cancelled) {
              setReveal(parsedReveal);
              await saveCachedReveal(link.sessionId, parsedReveal);
            }
          }
        } catch (err) {
          // Khi mất mạng hoặc relay tạm lỗi, vẫn giữ được bài nếu đã cache trong IndexedDB;
          // nếu chưa có đề thì tự động thử tải lại sau ít giây.
          if (!cachedExam && !cancelled) {
            setLoadError(toUserMessage(err, "tai-de"));
            const delay = Math.min(10_000, 1500 * Math.pow(2, Math.min(loadRetryTick, 3)));
            loadRetryTimer = window.setTimeout(() => {
              if (!cancelled) setLoadRetryTick((tick) => tick + 1);
            }, delay);
          }
        }

        if (!cancelled && savedAttempt && savedAttempt.pending_seq !== null && !savedAttempt.session_closed) {
          void flushQueue();
        }
      } catch {
        if (!cancelled) {
          setLoadError("Khóa giải mã trong mã QR không hợp lệ. Hãy xin giáo viên mã QR mới.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void hydrate();
    return () => {
      cancelled = true;
      if (loadRetryTimer !== null) window.clearTimeout(loadRetryTimer);
    };
  }, [flushQueue, link, loadRetryTick]);

  // Ghi nhận thời gian bắt đầu xem câu hiện tại.
  useEffect(() => {
    if (attempt && !attempt.submitted && exam) {
      questionStartRef.current = Date.now();
    } else {
      questionStartRef.current = null;
    }
  }, [attempt?.attempt_id, attempt?.submitted, currentIndex, exam]);

  const flushElapsedTimeIntoEvents = useCallback(
    (events: AttemptEvent[], targetIndex: number): AttemptEvent[] => {
      const start = questionStartRef.current;
      const targetQuestion = exam?.questions[targetIndex];
      if (!start || !targetQuestion) return events;
      const delta = Math.max(0, Date.now() - start);
      questionStartRef.current = Date.now();
      return events.map((ev) =>
        ev.question_id === targetQuestion.id
          ? { ...ev, time_spent_ms: (ev.time_spent_ms ?? 0) + delta }
          : ev,
      );
    },
    [exam],
  );

  const enqueueSnapshot = useCallback(
    async (nextEvents: AttemptEvent[], submitted: boolean) => {
      const current = attemptRef.current;
      const cryptoImpl = cryptoRef.current;
      if (!current || !cryptoImpl) return;

      const nextSeq = current.current_seq + 1;
      const snapshot: AttemptSnapshot = {
        attempt_id: current.attempt_id,
        seq: nextSeq,
        submitted,
        events: nextEvents,
      };
      const ciphertext = await cryptoImpl.encrypt(snapshot, {
        field: "attempt",
        sessionId: current.session_id,
        attemptId: current.attempt_id,
        seq: nextSeq,
      });

      const updated: StudentAttemptRecord = {
        ...current,
        current_seq: nextSeq,
        submitted,
        events: nextEvents,
        pending_seq: nextSeq,
        pending_ciphertext: ciphertext,
        updated_at: new Date().toISOString(),
      };
      attemptRef.current = updated;
      await saveAttempt(updated);
      setAttempt(updated);
      void flushQueue();
    },
    [flushQueue],
  );

  // Khi chuyển tab / đóng trang, lưu thời gian đã xem câu hiện tại vào IndexedDB.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      const current = attemptRef.current;
      if (!current || current.submitted) return;
      const nextEvents = flushElapsedTimeIntoEvents(current.events, currentIndex);
      const updated: StudentAttemptRecord = {
        ...current,
        events: nextEvents,
        updated_at: new Date().toISOString(),
      };
      attemptRef.current = updated;
      void saveAttempt(updated);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [currentIndex, flushElapsedTimeIntoEvents]);

  const handleJoin = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setJoinError(null);
    const trimmed = studentCodeInput.trim();
    if (!trimmed) {
      setJoinError("Vui lòng nhập mã học sinh trước khi bắt đầu.");
      return;
    }
    if (!exam || !link) return;

    const attemptId = generateAttemptId();
    const initialEvents = createInitialEvents(exam, link.sessionId, attemptId, trimmed);
    const record: StudentAttemptRecord = {
      session_id: link.sessionId,
      attempt_id: attemptId,
      student_code: trimmed,
      variant_code: exam.variant_code,
      current_seq: 0,
      last_acked_seq: 0,
      submitted: false,
      events: initialEvents,
      pending_seq: null,
      pending_ciphertext: null,
      session_closed: sessionStatus === "closed",
      last_error: null,
      updated_at: new Date().toISOString(),
    };
    attemptRef.current = record;
    await saveAttempt(record);
    setAttempt(record);
    setCurrentIndex(0);
  };

  const handleSelectOption = async (questionId: QuestionId, optionId: OptionId) => {
    const current = attemptRef.current;
    if (!current || current.submitted) return;
    const withTime = flushElapsedTimeIntoEvents(current.events, currentIndex);
    const now = new Date().toISOString();
    const nextEvents = withTime.map((ev) =>
      ev.question_id === questionId ? { ...ev, selected: optionId, answered_at: now } : ev,
    );
    await enqueueSnapshot(nextEvents, false);
  };

  const handleNavigateQuestion = async (nextIndex: number) => {
    if (!exam || nextIndex < 0 || nextIndex >= exam.questions.length || nextIndex === currentIndex) return;
    const current = attemptRef.current;
    if (current && !current.submitted) {
      const withTime = flushElapsedTimeIntoEvents(current.events, currentIndex);
      const updated: StudentAttemptRecord = {
        ...current,
        events: withTime,
        updated_at: new Date().toISOString(),
      };
      attemptRef.current = updated;
      setAttempt(updated);
      await saveAttempt(updated);
    }
    setCurrentIndex(nextIndex);
  };

  const handleSubmit = async () => {
    const current = attemptRef.current;
    if (!current || current.submitted) return;
    const withTime = flushElapsedTimeIntoEvents(current.events, currentIndex);
    await enqueueSnapshot(withTime, true);
  };

  const handleCheckReveal = async () => {
    if (!link || !cryptoRef.current) return;
    setCheckingReveal(true);
    setRevealNotice(null);
    try {
      const remote = await fetchSession(link.relayBase, link.sessionId);
      setSessionStatus(remote.status);
      if (!remote.reveal_ciphertext) {
        setRevealNotice("Giáo viên chưa công bố đáp án. Hãy thử kiểm tra lại sau.");
        return;
      }
      const parsed = (await cryptoRef.current.decrypt(remote.reveal_ciphertext, {
        field: "reveal",
        sessionId: link.sessionId,
      })) as StudentRevealPayload;
      setReveal(parsed);
      setRevealNotice("Đã cập nhật đáp án từ giáo viên.");
    } catch {
      setRevealNotice("Chưa kiểm tra được đáp án (đang ngoại tuyến hoặc lỗi kết nối).");
    } finally {
      setCheckingReveal(false);
    }
  };

  const performClearDeviceData = async () => {
    clearRetryTimer();
    await clearAllStudentData();
    if (link) removeSavedSessionKey(link.sessionId);
    attemptRef.current = null;
    setAttempt(null);
    setReveal(null);
    setStudentCodeInput("");
    setCurrentIndex(0);
    setConfirmClearPending(false);
    setRevealNotice("Đã xóa toàn bộ dữ liệu bài làm trên máy này.");
  };

  const handleClearDeviceData = async () => {
    const current = attemptRef.current;
    if (current && current.pending_seq !== null && !current.session_closed) {
      setConfirmClearPending(true);
      return;
    }
    await performClearDeviceData();
  };

  const answeredCount = useMemo(
    () => (attempt ? attempt.events.filter((ev) => ev.selected !== null).length : 0),
    [attempt],
  );

  const syncBadge = useMemo(() => {
    if (!attempt) return null;
    if (attempt.session_closed) {
      return { cls: "ve-status-inline is-danger", text: "Bài thi đã kết thúc" };
    }
    if (syncing) {
      return { cls: "ve-status-inline is-online", text: "Đang gửi bài…" };
    }
    if (attempt.pending_seq !== null) {
      return { cls: "ve-status-inline is-warning", text: "Bài chưa gửi, sẽ tự gửi khi có mạng" };
    }
    if (attempt.last_acked_seq > 0) {
      return { cls: "ve-status-inline is-online", text: "Đã gửi cho thầy cô" };
    }
    return { cls: "ve-status-inline is-muted", text: "Chưa gửi bài" };
  }, [attempt, syncing]);

  if (loading) {
    return h(
      "div",
      { className: "app-shell" },
      h(
        "main",
        { className: "main-content student-container" },
        h("div", { className: "card", role: "status" }, "Đang tải bài thi và giải mã trên máy…"),
      ),
    );
  }

  const renderLegalFooter = () =>
    h(
      "footer",
      { className: "ve-legal-footer", "data-testid": "student-legal-footer" },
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
    );

  if (loadError && !exam) {
    return h(
      "div",
      { className: "app-shell" },
      h(
        "main",
        { className: "main-content student-container" },
        h(
          "div",
          { className: "card" },
          h("h1", { className: "page-title" }, "Không mở được bài thi"),
          h("div", { className: "banner banner-error", role: "alert", style: { marginTop: "12px" } }, loadError),
          link
            ? h(
                "button",
                {
                  type: "button",
                  className: "btn btn-primary",
                  onClick: () => {
                    setLoading(true);
                    setLoadRetryTick((tick) => tick + 1);
                  },
                },
                "Thử tải lại ngay",
              )
            : null,
        ),
      ),
      renderLegalFooter(),
    );
  }

  if (!exam) return null;

  return h(
    "div",
    { className: "app-shell" },
    h(
      "header",
      { className: "topbar" },
      h(
        "div",
        { className: "topbar-inner", style: { paddingBottom: "12px" } },
        h(
          "div",
          { className: "brand-row" },
          h(
            "div",
            { className: "brand" },
            h("img", {
              src: "/icons/icon.svg",
              alt: "",
              width: 34,
              height: 34,
              className: "brand-mark",
              "aria-hidden": "true",
            }),
            h(
              "div",
              null,
              h("p", { className: "brand-title" }, exam.title),
              h("p", { className: "brand-subtitle" }, `Mã đề ${exam.variant_code}, bài làm được bảo vệ`),
            ),
          ),
          h(
            "div",
            { className: "status-pills" },
            h(
              "span",
              {
                className: `ve-status-inline${isOnline ? " is-online" : " is-offline"}`,
                role: "status",
              },
              h("span", { className: "ve-status-dot", "aria-hidden": "true" }),
              isOnline ? "Có mạng" : "Đang mất mạng",
            ),
            syncBadge
              ? h(
                  "span",
                  { className: syncBadge.cls, "data-testid": "sync-status" },
                  h("span", { className: "ve-status-dot", "aria-hidden": "true" }),
                  syncBadge.text,
                )
              : null,
          ),
        ),
      ),
    ),

    h(
      "main",
      { className: "main-content student-container" },
      !attempt
        ? h(
            "form",
            { className: "card", onSubmit: (e) => void handleJoin(e) },
            h("h1", { className: "page-title" }, "Vào làm bài"),
            h(
              "p",
              { className: "page-desc" },
              `Bài gồm ${exam.questions.length} câu trắc nghiệm. Khóa giải mã nằm trong liên kết QR (#k=) và không bao giờ gửi lên máy chủ.`,
            ),
            joinError ? h("div", { className: "banner banner-error", role: "alert", style: { marginTop: "12px" } }, joinError) : null,
            sessionStatus === "closed"
              ? h("div", { className: "banner banner-warning", role: "status", style: { marginTop: "12px" } }, "Phiên thi hiện đã đóng nhận bài.")
              : null,
            h(
              "div",
              { className: "field", style: { marginTop: "16px", maxWidth: "360px" } },
              h("label", { htmlFor: "student-code" }, "Mã học sinh"),
              h("input", {
                id: "student-code",
                type: "text",
                autoComplete: "off",
                placeholder: "Ví dụ: HS-12A1-05",
                value: studentCodeInput,
                onChange: (e) => setStudentCodeInput(e.target.value),
              }),
            ),
            h(
              "div",
              { className: "btn-row", style: { marginTop: "16px" } },
              h("button", { type: "submit", className: "btn btn-primary" }, "Bắt đầu làm bài"),
            ),
          )
        : attempt.submitted
          ? h(
              "div",
              { className: "ve-student-result", "data-testid": "submitted-view" },
              h(
                "div",
                { className: "ve-student-hero" },
                h("span", { className: "ve-confetti ve-confetti-1", "aria-hidden": "true" }),
                h("span", { className: "ve-confetti ve-confetti-2", "aria-hidden": "true" }),
                h("span", { className: "ve-confetti ve-confetti-3", "aria-hidden": "true" }),
                h("span", { className: "ve-confetti ve-confetti-4", "aria-hidden": "true" }),
                h(
                  "div",
                  { className: "ve-student-medal", "aria-hidden": "true" },
                  h(
                    "svg",
                    {
                      width: 34,
                      height: 34,
                      viewBox: "0 0 24 24",
                      fill: "none",
                      stroke: "currentColor",
                      strokeWidth: 2,
                      strokeLinecap: "round",
                      strokeLinejoin: "round",
                      "aria-hidden": true,
                    },
                    h("circle", { cx: "12", cy: "9", r: "6" }),
                    h("path", { d: "M9 14.5 7.5 22l4.5-2.5L16.5 22 15 14.5" }),
                    h("polyline", { points: "9.5 9 11.2 10.7 14.5 7.5" }),
                  ),
                ),
                h("p", { className: "ve-student-kicker" }, "Em đã nộp bài xong"),
                h("h1", { className: "ve-student-title" }, "Làm bài tốt lắm!"),
                h(
                  "p",
                  { className: "ve-student-subtitle" },
                  `Mã học sinh ${attempt.student_code}. Em đã trả lời ${answeredCount}/${exam.questions.length} câu.`,
                ),
                h("p", { className: "ve-student-privacy" }, "Chỉ em và thầy cô thấy"),
              ),
              attempt.pending_seq !== null && !attempt.session_closed
                ? h(
                    "div",
                    { className: "ve-student-pending", role: "status" },
                    h("span", null, "Bài đã lưu trên máy. Bấm nếu em muốn gửi thử ngay."),
                    h(
                      "button",
                      { type: "button", className: "ve-link-btn", onClick: () => void flushQueue() },
                      "Gửi lại ngay",
                    ),
                  )
                : attempt.last_acked_seq > 0
                  ? h(
                      "div",
                      { className: "ve-student-saved", role: "status" },
                      "Thầy cô đã nhận bài của em.",
                    )
                  : null,
              attempt.last_error && !attempt.pending_seq
                ? h("div", { className: "banner banner-error", role: "alert", style: { marginTop: "14px" } }, attempt.last_error)
                : null,

              h(
                "div",
                { className: "ve-student-actions" },
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary ve-student-primary-btn",
                    disabled: checkingReveal,
                    onClick: () => void handleCheckReveal(),
                  },
                  checkingReveal ? "Đang kiểm tra…" : "Kiểm tra đáp án",
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "ve-link-btn is-danger",
                    onClick: () => void handleClearDeviceData(),
                  },
                  "Xóa dữ liệu trên máy này",
                ),
              ),

              confirmClearPending
                ? h(
                    "div",
                    {
                      className: "banner banner-error",
                      role: "alertdialog",
                      "data-testid": "clear-pending-warning",
                      style: { marginTop: "12px", flexDirection: "column", alignItems: "flex-start" },
                    },
                    h("span", null, "Cảnh báo: còn bản chờ gửi chưa lên máy chủ relay. Xóa ngay có thể làm mất câu trả lời chưa đồng bộ."),
                    h(
                      "div",
                      { className: "btn-row", style: { marginTop: "8px" } },
                      h(
                        "button",
                        { type: "button", className: "btn btn-danger btn-sm", onClick: () => void performClearDeviceData() },
                        "Vẫn xóa",
                      ),
                      h(
                        "button",
                        { type: "button", className: "btn btn-sm", onClick: () => setConfirmClearPending(false) },
                        "Hủy",
                      ),
                    ),
                  )
                : null,

              revealNotice
                ? h("p", { className: "page-desc", role: "status", style: { marginTop: "10px" } }, revealNotice)
                : null,

              reveal
                ? h(
                    "div",
                    { style: { marginTop: "20px" }, "data-testid": "reveal-section" },
                    h("h2", { className: "card-title" }, "Đáp án công bố"),
                    h(
                      "div",
                      { className: "question-list" },
                      exam.questions.map((q) => {
                        const ev = attempt.events.find((item) => item.question_id === q.id);
                        const ans = reveal.answers[q.id];
                        const isRight = Boolean(ev?.selected && ans?.correct.includes(ev.selected));
                        return h(
                          "article",
                          { key: q.id, className: "question-card" },
                          h(
                            "div",
                            { className: "question-meta" },
                            h("strong", null, `Câu ${q.position}`),
                            h(
                              "span",
                              { className: isRight ? "badge badge-success" : "badge badge-warning" },
                              isRight ? "Đúng" : ev?.selected ? "Chưa đúng" : "Chưa chọn",
                            ),
                          ),
                          h("p", { className: "question-stem" }, renderBlocks(q.stem)),
                          h(
                            "p",
                            { className: "page-desc" },
                            `Bạn chọn: ${ev?.selected ? optionPositionLabel(q.options, ev.selected) : "—"} · Đáp án đúng: ${ans?.correct.map((id) => optionPositionLabel(q.options, id)).join(", ") ?? "—"} · Thời gian: ${formatDuration(ev?.time_spent_ms ?? 0)}`,
                          ),
                          ans?.explanation
                            ? h(
                                "p",
                                { className: "page-desc", style: { marginTop: "6px" } },
                                `Giải thích: ${renderBlocks(ans.explanation)}`,
                              )
                            : null,
                        );
                      }),
                    ),
                  )
                : null,
            )
          : (() => {
              const activeQuestion = exam.questions[currentIndex];
              if (!activeQuestion) return null;
              const activeEvent = attempt.events.find((ev) => ev.question_id === activeQuestion.id);

              return h(
                "div",
                { className: "student-layout" },
                attempt.last_error
                  ? h(
                      "div",
                      {
                        className: attempt.session_closed ? "banner banner-error" : "banner banner-warning",
                        role: "status",
                      },
                      h("span", null, attempt.last_error),
                      !attempt.session_closed && attempt.pending_seq !== null
                        ? h(
                            "button",
                            { type: "button", className: "btn btn-sm", onClick: () => void flushQueue() },
                            "Gửi lại ngay",
                          )
                        : null,
                    )
                  : null,

                h(
                  "div",
                  { className: "card" },
                  h(
                    "div",
                    { className: "filter-bar", style: { marginBottom: "10px" } },
                    h(
                      "span",
                      { style: { fontSize: "13.5px", fontWeight: 600 } },
                      `Học sinh: ${attempt.student_code} · Đã chọn ${answeredCount}/${exam.questions.length} câu`,
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-primary btn-sm",
                        disabled: attempt.session_closed,
                        onClick: () => void handleSubmit(),
                      },
                      "Nộp bài",
                    ),
                  ),
                  h(
                    "div",
                    { className: "student-q-nav", role: "navigation", "aria-label": "Danh sách câu hỏi" },
                    exam.questions.map((q, idx) => {
                      const ev = attempt.events.find((item) => item.question_id === q.id);
                      const isCurrent = idx === currentIndex;
                      const isAnswered = Boolean(ev?.selected);
                      return h(
                        "button",
                        {
                          key: q.id,
                          type: "button",
                          className: `student-q-pill${isCurrent ? " is-current" : ""}${isAnswered ? " is-answered" : ""}`,
                          "aria-current": isCurrent ? "true" : undefined,
                          onClick: () => void handleNavigateQuestion(idx),
                        },
                        String(q.position),
                      );
                    }),
                  ),
                ),

                h(
                  "article",
                  { className: "card", "data-testid": "active-question" },
                  h(
                    "div",
                    { className: "question-meta" },
                    h("h1", { className: "card-title", style: { margin: 0 } }, `Câu ${activeQuestion.position}`),
                    h(
                      "span",
                      { className: "badge badge-neutral" },
                      `Đã ghi ${formatDuration(activeEvent?.time_spent_ms ?? 0)}`,
                    ),
                  ),
                  h("p", { className: "question-stem", style: { fontSize: "16px", margin: "10px 0 16px" } }, renderBlocks(activeQuestion.stem)),
                  h(
                    "div",
                    { className: "student-options", role: "radiogroup", "aria-label": `Đáp án câu ${activeQuestion.position}` },
                    activeQuestion.options.map((opt, index) => {
                      const selected = activeEvent?.selected === opt.id;
                      const label = OPTION_LABELS[index] ?? opt.id;
                      return h(
                        "button",
                        {
                          key: opt.id,
                          type: "button",
                          role: "radio",
                          "aria-checked": selected,
                          className: `student-option${selected ? " is-selected" : ""}`,
                          onClick: () => void handleSelectOption(activeQuestion.id, opt.id),
                        },
                        h("span", { className: "student-option-key" }, label),
                        h("span", null, renderBlocks(opt.content)),
                      );
                    }),
                  ),
                  h(
                    "div",
                    { className: "btn-row", style: { marginTop: "18px", justifyContent: "space-between" } },
                    h(
                      "button",
                      {
                        type: "button",
                        className: "btn",
                        disabled: currentIndex === 0,
                        onClick: () => void handleNavigateQuestion(currentIndex - 1),
                      },
                      "Câu trước",
                    ),
                    currentIndex < exam.questions.length - 1
                      ? h(
                          "button",
                          {
                            type: "button",
                            className: "btn btn-primary",
                            onClick: () => void handleNavigateQuestion(currentIndex + 1),
                          },
                          "Câu tiếp",
                        )
                        : h(
                            "button",
                            {
                              type: "button",
                              className: "btn btn-primary",
                              disabled: attempt.session_closed,
                              onClick: () => void handleSubmit(),
                            },
                            "Nộp bài",
                          ),
                  ),
                ),
                h(
                  "div",
                  { className: "card" },
                  h(
                    "div",
                    { className: "btn-row" },
                    h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-danger btn-sm",
                        onClick: () => void handleClearDeviceData(),
                      },
                      "Xóa dữ liệu trên máy này",
                    ),
                  ),
                  confirmClearPending
                    ? h(
                        "div",
                        {
                          className: "banner banner-error",
                          role: "alertdialog",
                          "data-testid": "clear-pending-warning",
                          style: { marginTop: "10px", marginBottom: 0, flexDirection: "column", alignItems: "flex-start" },
                        },
                        h("span", null, "Cảnh báo: còn bản chờ gửi chưa lên máy chủ relay. Xóa ngay có thể làm mất câu trả lời chưa đồng bộ."),
                        h(
                          "div",
                          { className: "btn-row", style: { marginTop: "8px" } },
                          h(
                            "button",
                            { type: "button", className: "btn btn-danger btn-sm", onClick: () => void performClearDeviceData() },
                            "Vẫn xóa",
                          ),
                          h(
                            "button",
                            { type: "button", className: "btn btn-sm", onClick: () => setConfirmClearPending(false) },
                            "Hủy",
                          ),
                        ),
                      )
                    : null,
                ),
              );
            })(),
    ),
    renderLegalFooter(),
  );
}
