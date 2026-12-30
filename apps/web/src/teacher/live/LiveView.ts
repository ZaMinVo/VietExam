import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttemptSnapshot, OptionId, Question, QuestionId } from "@vietexam/core/schema";
import type { MixResult } from "../coreAdapter";
import {
  clearAllAttempts,
  clearAllOmrClassData,
  countAllOmrClassData,
  deleteAttemptsForSession,
  deleteLiveSessionRecord,
  loadAllAttempts,
  loadAttemptsForSession,
  loadLiveSessions,
  saveLiveSession,
  savePulledAttemptsAndCursor,
  type StoredLiveAttempt,
  type StoredLiveSession,
} from "../storage";
import {
  isSessionUnexpired,
  resolveClearAllClassResult,
} from "../retention";
import { toUserMessage } from "../userError";
import {
  attemptContext,
  decryptBody,
  encryptBody,
  examContext,
  generateKey,
  importKey,
  joinUrl,
  revealContext,
  shouldAcceptAttemptSeq,
} from "./liveCrypto";
import { qrToSvgMarkup } from "./qr";
import {
  ackAttempts,
  closeLiveSession,
  createLiveSession,
  defaultRelayUrl,
  deleteLiveSession,
  publishReveal,
  pullAttempts,
  subscribeLiveCounts,
} from "./relayTeacherClient";
import type { ActiveLiveSession, LiveCounts, LiveExamPayload, LiveRevealPayload, PulledAttemptSummary } from "./types";

export interface LiveViewProps {
  questions: Question[];
  mixResult: MixResult | null;
  onGoToImport: () => void;
  omrScanCount?: number;
  omrRosterBankCount?: number;
  onClassDataCleared?: () => Promise<void | { pendingScanCloseCount?: number }> | void;
  onSessionsChange?: (sessions: StoredLiveSession[]) => void;
}

function buildExamAndReveal(
  questions: Question[],
  mixResult: MixResult | null,
  selectedVariantCode: string,
  title: string,
  endsAt: string,
): { exam: LiveExamPayload; reveal: LiveRevealPayload; variantCode: string } {
  const byId = new Map<QuestionId, Question>();
  for (const q of questions) byId.set(q.id, q);

  const variant =
    mixResult?.variants.find((v) => v.variant_code === selectedVariantCode) ?? mixResult?.variants[0] ?? null;

  if (variant) {
    const examQuestions = variant.items
      .map((item) => {
        const q = byId.get(item.question_id);
        if (!q) return null;
        const optMap = new Map(q.options.map((o) => [o.id, o]));
        const orderedOptions = item.option_order
          .map((optId) => optMap.get(optId))
          .filter((o): o is Question["options"][number] => o !== undefined);
        return {
          id: q.id,
          position: item.position,
          stem: q.stem,
          options: orderedOptions,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    const answers: Record<QuestionId, { correct: OptionId[]; explanation?: Question["explanation"] }> = {};
    for (const eq of examQuestions) {
      const q = byId.get(eq.id);
      if (!q) continue;
      answers[eq.id] = q.explanation ? { correct: q.correct, explanation: q.explanation } : { correct: q.correct };
    }

    return {
      variantCode: variant.variant_code,
      exam: { title, variant_code: variant.variant_code, ends_at: endsAt, questions: examQuestions },
      reveal: { answers },
    };
  }

  const examQuestions = questions.map((q, idx) => ({
    id: q.id,
    position: idx + 1,
    stem: q.stem,
    options: q.options,
  }));
  const answers: Record<QuestionId, { correct: OptionId[]; explanation?: Question["explanation"] }> = {};
  for (const q of questions) {
    answers[q.id] = q.explanation ? { correct: q.correct, explanation: q.explanation } : { correct: q.correct };
  }
  return {
    variantCode: "101",
    exam: { title, variant_code: "101", ends_at: endsAt, questions: examQuestions },
    reveal: { answers },
  };
}

function parseAttemptSnapshot(raw: unknown): AttemptSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<AttemptSnapshot>;
  if (typeof obj.attempt_id !== "string" || typeof obj.seq !== "number" || typeof obj.submitted !== "boolean") {
    return null;
  }
  if (!Array.isArray(obj.events)) return null;
  return obj as AttemptSnapshot;
}

export function LiveView(props: LiveViewProps) {
  const [relayBase, setRelayBase] = useState(() =>
    defaultRelayUrl(typeof window !== "undefined" ? window.location.origin : undefined),
  );
  const [examTitle, setExamTitle] = useState("Quiz trực tiếp VietExam");
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [selectedVariant, setSelectedVariant] = useState(
    () => props.mixResult?.variants[0]?.variant_code ?? "101",
  );
  const [session, setSession] = useState<ActiveLiveSession | null>(null);
  const [counts, setCounts] = useState<LiveCounts>({ joined: 0, submitted: 0 });
  const [sseStatus, setSseStatus] = useState<"idle" | "connected" | "reconnecting" | "closed">("idle");
  const [pulled, setPulled] = useState<PulledAttemptSummary[]>([]);
  const [cursor, setCursor] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [corruptWarning, setCorruptWarning] = useState<string | null>(null);
  const [projectorMode, setProjectorMode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [allSessions, setAllSessions] = useState<StoredLiveSession[]>([]);
  const [totalAttempts, setTotalAttempts] = useState(0);
  const [omrCounts, setOmrCounts] = useState<{ scanCount: number; rosterBankCount: number }>({
    scanCount: 0,
    rosterBankCount: 0,
  });
  const [confirmClearClass, setConfirmClearClass] = useState(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const onSessionsChangeRef = useRef(props.onSessionsChange);
  onSessionsChangeRef.current = props.onSessionsChange;

  const refreshClassCounts = useCallback(async () => {
    const [sessionsList, attemptsList, omr] = await Promise.all([
      loadLiveSessions(),
      loadAllAttempts(),
      countAllOmrClassData(),
    ]);
    setAllSessions(sessionsList);
    setTotalAttempts(attemptsList.length);
    setOmrCounts(omr);
    onSessionsChangeRef.current?.(sessionsList);
  }, []);

  const startLiveStream = useCallback((active: ActiveLiveSession) => {
    unsubscribeRef.current?.();
    setSseStatus("reconnecting");
    unsubscribeRef.current = subscribeLiveCounts(
      active.relayBase,
      active.sessionId,
      active.teacherToken,
      (nextCounts) => setCounts(nextCounts),
      (status) => setSseStatus(status),
    );
  }, []);

  // Khôi phục phiên đang lưu trong IndexedDB khi mở lại tab hoặc tải lại trang.
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        const [sessions, allSavedAttempts, omr] = await Promise.all([
          loadLiveSessions(),
          loadAllAttempts(),
          countAllOmrClassData(),
        ]);
        if (cancelled) return;
        setAllSessions(sessions);
        setTotalAttempts(allSavedAttempts.length);
        setOmrCounts(omr);
        onSessionsChangeRef.current?.(sessions);
        // Restored results have no keys, so there is no session to reopen.
        const latest = sessions.filter((s) => !s.restored).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        if (!latest || cancelled) return;
        const sessionKey = await importKey(latest.key_string);
        const savedAttempts = await loadAttemptsForSession(latest.session_id);
        if (cancelled) return;
        const active: ActiveLiveSession = {
          relayBase: latest.relay_base,
          sessionId: latest.session_id,
          teacherToken: latest.teacher_token,
          keyString: latest.key_string,
          sessionKey,
          joinLink: latest.join_link,
          title: latest.title,
          variantCode: latest.variant_code,
          endsAt: latest.ends_at,
          expiresAt: latest.expires_at,
          status: latest.status,
          revealed: latest.revealed,
          questionCount: latest.question_count,
          ...(latest.question_order ? { questionOrder: latest.question_order } : {}),
          revealPayload: latest.reveal_payload,
        };
        const list = savedAttempts
          .map((a) => ({
            attempt_id: a.attempt_id,
            student_code: a.student_code,
            seq: a.seq,
            submitted: a.submitted,
            answered_count: a.answered_count,
            total_count: a.total_count,
            events: a.events,
          }))
          .sort((a, b) => a.student_code.localeCompare(b.student_code, "vi"));
        setSession(active);
        setPulled(list);
        setCursor(latest.cursor);
        setRelayBase(latest.relay_base);
        setCounts({
          joined: list.length,
          submitted: list.filter((item) => item.submitted).length,
        });
        if (latest.status === "open") {
          startLiveStream(active);
        }
      } catch (err) {
        if (!cancelled) {
          setError(toUserMessage(err, "khoi-phuc-phien"));
        }
      }
    }
    void restore();
    return () => {
      cancelled = true;
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
    };
  }, [startLiveStream]);

  const toStoredSession = (active: ActiveLiveSession, nextCursor: string): StoredLiveSession => ({
    session_id: active.sessionId,
    teacher_token: active.teacherToken,
    key_string: active.keyString,
    relay_base: active.relayBase,
    join_link: active.joinLink,
    title: active.title,
    variant_code: active.variantCode,
    ends_at: active.endsAt,
    expires_at: active.expiresAt,
    created_at: new Date().toISOString(),
    status: active.status,
    revealed: active.revealed,
    question_count: active.questionCount,
    ...(active.questionOrder ? { question_order: active.questionOrder } : {}),
    reveal_payload: active.revealPayload,
    cursor: nextCursor,
  });

  const qrSvgDataUrl = useMemo(() => {
    if (!session) return "";
    try {
      const svg = qrToSvgMarkup(session.joinLink, 4);
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch {
      return "";
    }
  }, [session]);

  const handleCreateSession = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (props.questions.length === 0) {
      setError("Kho câu hỏi đang trống. Vui lòng nhập đề trước khi tạo phiên.");
      return;
    }

    const base = relayBase.trim().replace(/\/+$/, "");
    if (!base) {
      setError("Vui lòng nhập địa chỉ máy chủ thi.");
      return;
    }

    setBusy(true);
    try {
      const mins = Math.max(1, Math.min(1440, Math.floor(Number(durationMinutes) || 45)));
      const endsAt = new Date(Date.now() + mins * 60_000).toISOString();
      const { exam, reveal, variantCode } = buildExamAndReveal(
        props.questions,
        props.mixResult,
        selectedVariant,
        examTitle.trim() || "Quiz trực tiếp VietExam",
        endsAt,
      );

      // Mỗi phiên sinh một khóa mới hoàn toàn (ADR 0002 §3).
      const keyString = generateKey();
      const sessionKey = await importKey(keyString);
      const examCiphertext = await encryptBody(sessionKey, exam, examContext());

      const created = await createLiveSession(base, {
        exam_ciphertext: examCiphertext,
        ends_at: endsAt,
      });

      const joinBase = `${created.join_url_base.replace(/\/+$/, "")}/${encodeURIComponent(created.session_id)}`;
      const joinLink = joinUrl(joinBase, keyString);

      const active: ActiveLiveSession = {
        relayBase: base,
        sessionId: created.session_id,
        teacherToken: created.teacher_token,
        keyString,
        sessionKey,
        joinLink,
        title: exam.title,
        variantCode,
        endsAt,
        expiresAt: created.expires_at,
        status: "open",
        revealed: false,
        questionCount: exam.questions.length,
        questionOrder: [...exam.questions]
          .sort((a, b) => a.position - b.position)
          .map((q) => q.id),
        revealPayload: reveal,
      };

      // Lưu phiên (session_id, teacher_token, khóa) vào IndexedDB trước khi mở màn hình làm việc.
      await saveLiveSession(toStoredSession(active, "0"));

      setSession(active);
      setCounts({ joined: 0, submitted: 0 });
      setPulled([]);
      setCursor("0");
      setCorruptWarning(null);
      setConfirmDelete(false);
      setNotice(`Đã tạo phiên ${active.sessionId} với khóa mới. Học sinh quét mã QR để vào làm bài.`);
      await refreshClassCounts();
      startLiveStream(active);
    } catch (err) {
      setError(toUserMessage(err, "mo-phien"));
    } finally {
      setBusy(false);
    }
  };

  const handlePullAndAck = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setCorruptWarning(null);
    try {
      let nextCursor = cursor;
      const byAttempt = new Map<string, PulledAttemptSummary>();
      for (const item of pulled) byAttempt.set(item.attempt_id, item);

      const newStoredAttempts: StoredLiveAttempt[] = [];
      const toAck: { attempt_id: string; seq: number }[] = [];
      let decryptFailures = 0;

      // Kéo hết các trang mới từ relay.
      for (let page = 0; page < 20; page++) {
        const res = await pullAttempts(session.relayBase, session.sessionId, session.teacherToken, nextCursor);
        if (res.items.length === 0) break;

        for (const item of res.items) {
          const existing = byAttempt.get(item.attempt_id);
          // Bỏ qua bản có seq <= seq đã nhận (relay có thể phát lại bản cũ).
          if (!shouldAcceptAttemptSeq(existing?.seq, item.seq)) {
            continue;
          }
          try {
            const raw = await decryptBody(
              session.sessionKey,
              item.ciphertext,
              attemptContext(session.sessionId, item.attempt_id, item.seq),
            );
            const snapshot = parseAttemptSnapshot(raw);
            if (!snapshot || snapshot.attempt_id !== item.attempt_id || snapshot.seq !== item.seq) {
              // Bản hỏng hoặc lệch attempt_id/seq so với relay: KHÔNG ack.
              decryptFailures++;
              continue;
            }
            const firstEvent = snapshot.events[0];
            const studentCode = (firstEvent?.student_code ?? "").trim() || "CHUA-RO";
            const answeredCount = snapshot.events.filter((e) => e.selected !== null).length;

            const summary: PulledAttemptSummary = {
              attempt_id: item.attempt_id,
              student_code: studentCode,
              seq: snapshot.seq,
              submitted: snapshot.submitted,
              answered_count: answeredCount,
              total_count: snapshot.events.length || session.questionCount,
              events: snapshot.events,
            };
            byAttempt.set(item.attempt_id, summary);
            newStoredAttempts.push({
              session_id: session.sessionId,
              ...summary,
            });
            toAck.push({ attempt_id: item.attempt_id, seq: item.seq });
          } catch {
            // Giải mã lỗi: coi là bản hỏng, KHÔNG ack.
            decryptFailures++;
          }
        }

        if (res.cursor === nextCursor) break;
        nextCursor = res.cursor;
      }

      // Chỉ lưu cursor mới khi KHÔNG có bản hỏng nào bị bỏ lại để tránh bỏ qua bản hỏng.
      const cursorToSave = decryptFailures > 0 ? cursor : nextCursor;
      await savePulledAttemptsAndCursor(session.sessionId, newStoredAttempts, cursorToSave);

      // QUAN TRỌNG: Chỉ ack với relay SAU KHI đã ghi xong toàn bộ bài vào IndexedDB.
      let deletedCount = 0;
      if (toAck.length > 0) {
        const acked = await ackAttempts(session.relayBase, session.sessionId, session.teacherToken, toAck);
        deletedCount = acked.deleted;
      }

      const nextList = Array.from(byAttempt.values()).sort((a, b) =>
        a.student_code.localeCompare(b.student_code, "vi"),
      );
      setPulled(nextList);
      setCursor(cursorToSave);

      if (decryptFailures > 0) {
        setCorruptWarning(
          `Phát hiện ${decryptFailures} bài bị lỗi — đã giữ lại trên máy chủ để kiểm tra.`,
        );
      }
      setNotice(`Đã nhận và lưu ${nextList.length} bài trên máy (máy chủ đã xóa ${deletedCount} bản tạm).`);
      await refreshClassCounts();
    } catch (err) {
      setError(toUserMessage(err, "nhan-bai"));
    } finally {
      setBusy(false);
    }
  };

  const handleReveal = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const revealCiphertext = await encryptBody(
        session.sessionKey,
        session.revealPayload,
        revealContext(session.sessionId),
      );
      await publishReveal(session.relayBase, session.sessionId, session.teacherToken, revealCiphertext);
      const updated = { ...session, revealed: true };
      await saveLiveSession(toStoredSession(updated, cursor));
      setSession(updated);
      setNotice("Đã công bố đáp án. Học sinh sẽ thấy đáp án ở lần tải lại tiếp theo.");
    } catch (err) {
      setError(toUserMessage(err, "hien-dap-an"));
    } finally {
      setBusy(false);
    }
  };

  const handleCloseSession = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await closeLiveSession(session.relayBase, session.sessionId, session.teacherToken);
      const updated = { ...session, status: "closed" as const };
      await saveLiveSession(toStoredSession(updated, cursor));
      setSession(updated);
      setNotice("Đã đóng phiên thi. Học sinh không thể gửi bài mới.");
    } catch (err) {
      setError(toUserMessage(err, "dong-phien"));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    let relayDeleted: boolean;
    try {
      try {
        await deleteLiveSession(session.relayBase, session.sessionId, session.teacherToken);
        relayDeleted = true;
      } catch {
        // Mất mạng hoặc relay lỗi: vẫn xóa bản rõ trên máy, giữ phiên để thử lại.
        relayDeleted = false;
      }
      await deleteAttemptsForSession(session.sessionId);
      if (relayDeleted) {
        await deleteLiveSessionRecord(session.sessionId);
        unsubscribeRef.current?.();
        unsubscribeRef.current = null;
        setSession(null);
        setPulled([]);
        setCursor("0");
        setCounts({ joined: 0, submitted: 0 });
        setSseStatus("idle");
        setProjectorMode(false);
        setConfirmDelete(false);
        setCorruptWarning(null);
        setNotice("Đã xóa dữ liệu lớp trên máy và trên máy chủ (kho đề được giữ nguyên).");
      } else {
        setPulled([]);
        setConfirmDelete(false);
        setError(
          `Đã xóa bài trên máy nhưng chưa xóa được trên máy chủ. Bản tạm trên máy chủ tự xóa trước ${session.expiresAt}.`,
        );
      }
      await refreshClassCounts();
    } finally {
      setBusy(false);
    }
  };

  const handleClearAllClassData = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const currentSessions = await loadLiveSessions();
      const failed: StoredLiveSession[] = [];
      const deletedIds: string[] = [];

      // 1. Với mỗi phiên chưa hết hạn, gọi DELETE /v1/sessions/:id (204 hoặc 404 là xong).
      for (const s of currentSessions) {
        if (!isSessionUnexpired(s)) {
          deletedIds.push(s.session_id);
          continue;
        }
        try {
          await deleteLiveSession(s.relay_base, s.session_id, s.teacher_token);
          deletedIds.push(s.session_id);
        } catch {
          failed.push(s);
        }
      }

      // 2. Xóa toàn bộ dữ liệu trên máy TRƯỚC khi chờ đóng phiên nhận ảnh trên máy chủ,
      // để khi banner báo đã xóa trên máy thì tải lại trang không còn sót bài làm cũ.
      await clearAllAttempts();
      for (const id of deletedIds) {
        await deleteLiveSessionRecord(id);
      }
      let pendingScanCloseCount = 0;
      if (props.onClassDataCleared) {
        const cleared = await props.onClassDataCleared();
        if (cleared && typeof cleared === "object" && typeof cleared.pendingScanCloseCount === "number") {
          pendingScanCloseCount = cleared.pendingScanCloseCount;
        }
      } else {
        await clearAllOmrClassData();
      }

      // 3. Xóa trạng thái trong bộ nhớ nhất quán (không đụng kho câu hỏi hay đề đã lưu).
      setPulled([]);
      setConfirmClearClass(false);
      setConfirmDelete(false);
      setCorruptWarning(null);
      await refreshClassCounts();

      const resolution = resolveClearAllClassResult(session?.sessionId ?? null, deletedIds, failed);
      if (resolution.clearActiveSession) {
        unsubscribeRef.current?.();
        unsubscribeRef.current = null;
        setSession(null);
        setCursor("0");
        setCounts({ joined: 0, submitted: 0 });
        setSseStatus("idle");
        setProjectorMode(false);
      }
      if (pendingScanCloseCount > 0) {
        setNotice(null);
      } else if (resolution.notice) {
        setNotice(resolution.notice);
      } else if (!resolution.error) {
        setNotice("Đã xóa toàn bộ dữ liệu lớp (phiên thi, bài làm, ảnh phiếu và danh sách lớp) trên máy.");
      }
      if (resolution.error) setError(resolution.error);
    } catch (err) {
      setConfirmClearClass(false);
      await refreshClassCounts().catch(() => {});
      setNotice(null);
      console.error("Failed to clear class data:", err);
      setError("Không thể xóa dữ liệu lớp trên máy. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };



  // Màn chiếu: CHỈ hiện QR, link, số đếm và `student_code` — tuyệt đối không hiện thông tin cá nhân khác.
  if (session && projectorMode) {
    const uniqueStudentCodes = Array.from(new Set(pulled.map((p) => p.student_code))).sort((a, b) =>
      a.localeCompare(b, "vi"),
    );

    return h(
      "section",
      { className: "live-projector", "data-testid": "projector-view", "aria-labelledby": "projector-heading" },
      h(
        "div",
        { className: "live-projector-head" },
        h(
          "div",
          null,
          h("h1", { id: "projector-heading", className: "page-title" }, session.title),
          h("p", { className: "page-desc" }, `Mã đề ${session.variantCode} · Phiên ${session.status === "open" ? "đang mở" : "đã đóng"}`),
        ),
        h(
          "button",
          { type: "button", className: "btn", onClick: () => setProjectorMode(false) },
          "Thoát màn chiếu",
        ),
      ),

      h(
        "div",
        { className: "live-projector-grid" },
        h(
          "div",
          { className: "card live-qr-card" },
          qrSvgDataUrl
            ? h("img", {
                src: qrSvgDataUrl,
                alt: "Mã QR tham gia bài kiểm tra",
                className: "live-qr-img live-qr-img-lg",
              })
            : h("p", { className: "page-desc" }, "Link quá dài để tạo mã QR v1–v8."),
          h("p", { className: "mono live-link-text" }, session.joinLink),
        ),
        h(
          "div",
          { className: "card" },
          h(
            "div",
            { className: "summary-grid", style: { marginTop: 0 } },
            h(
              "div",
              { className: "stat-box" },
              h("p", { className: "stat-label" }, "Đã vào"),
              h("p", { className: "stat-value", "data-testid": "live-joined-count" }, String(counts.joined)),
            ),
            h(
              "div",
              { className: "stat-box" },
              h("p", { className: "stat-label" }, "Đã nộp"),
              h("p", { className: "stat-value", "data-testid": "live-submitted-count" }, String(counts.submitted)),
            ),
          ),
          h(
            "div",
            { style: { marginTop: "18px" } },
            h("strong", { style: { fontSize: "14px" } }, "Mã học sinh đã nhận:"),
            uniqueStudentCodes.length === 0
              ? h("p", { className: "page-desc", style: { marginTop: "8px" } }, "Chưa kéo bài nào về máy.")
              : h(
                  "ul",
                  { className: "live-code-grid", "data-testid": "projector-student-codes" },
                  uniqueStudentCodes.map((code) => h("li", { key: code, className: "badge badge-success mono" }, code)),
                ),
          ),
        ),
      ),
    );
  }

  return h(
    "section",
    { "aria-labelledby": "live-heading" },
    h(
      "div",
      { className: "page-header" },
      h(
        "div",
        null,
        h("h1", { id: "live-heading", className: "page-title" }, "Quiz trực tiếp qua QR"),
        h(
          "p",
          { className: "page-desc" },
          "Bài làm được khóa kín khi gửi qua mạng.",
        ),
      ),
      session
        ? h(
            "button",
            { type: "button", className: "btn btn-primary", onClick: () => setProjectorMode(true) },
            "Mở màn chiếu",
          )
        : null,
    ),

    (() => {
      const scanCount = props.omrScanCount ?? omrCounts.scanCount;
      const rosterBankCount = props.omrRosterBankCount ?? omrCounts.rosterBankCount;
      const hasClassData =
        allSessions.length > 0 || totalAttempts > 0 || scanCount > 0 || rosterBankCount > 0;
      if (!hasClassData) return null;
      const summaryParts = [
        `${allSessions.length} phiên`,
        `${totalAttempts} bài làm`,
        `${scanCount} ảnh phiếu`,
        `${rosterBankCount} danh sách lớp`,
      ].join(", ");
      return h(
        "div",
        { className: "card", "data-testid": "class-data-card" },
        h(
          "div",
          { className: "filter-bar" },
          h(
            "div",
            null,
            h("strong", null, "Dữ liệu lớp trên máy"),
            h(
              "p",
              { className: "page-desc", style: { margin: "2px 0 0" } },
              `Đang lưu ${summaryParts}. Tách biệt với nút "Xóa kho" (không đụng kho câu hỏi hay đề đã lưu).`,
            ),
          ),
          !confirmClearClass
            ? h(
                "button",
                {
                  type: "button",
                  className: "btn btn-danger",
                  disabled: busy,
                  onClick: () => setConfirmClearClass(true),
                },
                "Xóa dữ liệu lớp",
              )
            : null,
        ),
        confirmClearClass
          ? h(
              "div",
              {
                className: "banner banner-error",
                role: "alertdialog",
                "aria-labelledby": "clear-class-title",
                "data-testid": "clear-class-dialog",
                style: { marginTop: "12px", marginBottom: 0, flexDirection: "column", alignItems: "flex-start" },
              },
              h("strong", { id: "clear-class-title" }, "Xác nhận xóa dữ liệu lớp"),
              h(
                "p",
                { style: { margin: "4px 0" } },
                `Sẽ xóa ${summaryParts} trên máy (gồm mọi kho và bảng bài giấy trong Báo cáo; đồng thời gửi yêu cầu xóa phiên chưa hết hạn trên máy chủ). Kho câu hỏi và đề đã lưu sẽ được giữ nguyên.`,
              ),
              h(
                "p",
                { style: { margin: "4px 0" } },
                "Hãy xuất báo cáo trước nếu cần giữ lại. Lưu ý ngoài tầm ứng dụng: tệp đã tải về máy (CSV/HTML), ảnh chụp màn hình và bản sao lưu hồ sơ trình duyệt không bị xóa.",
              ),
              h(
                "div",
                { className: "btn-row", style: { marginTop: "8px" } },
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-danger btn-sm",
                    disabled: busy,
                    onClick: () => void handleClearAllClassData(),
                  },
                  "Xác nhận xóa dữ liệu lớp",
                ),
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-sm",
                    disabled: busy,
                    onClick: () => setConfirmClearClass(false),
                  },
                  "Hủy",
                ),
              ),
            )
          : null,
      );
    })(),

    !session
      ? h(
          "div",
          { className: "card" },
          props.questions.length === 0
            ? h(
                "div",
                { className: "empty-state" },
                h("p", { className: "empty-state-title" }, "Chưa có câu hỏi để tạo phiên"),
                h("p", { className: "empty-state-desc" }, "Hãy nhập tệp CSV hoặc .docx trước khi phát đề trực tiếp."),
                h("button", { type: "button", className: "btn btn-primary", onClick: props.onGoToImport }, "Đi tới Nhập tệp"),
                error ? h("div", { className: "banner banner-error", role: "alert", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, error)) : null,
              )
            : h(
                "form",
                { onSubmit: (e) => void handleCreateSession(e) },
                h("h2", { className: "card-title" }, "Tạo phiên thi mới"),
                h(
                  "div",
                  { className: "field-grid" },
                  h(
                    "div",
                    { className: "field" },
                    h("label", { htmlFor: "live-title" }, "Tên bài kiểm tra"),
                    h("input", {
                      id: "live-title",
                      type: "text",
                      value: examTitle,
                      onChange: (e) => setExamTitle(e.target.value),
                    }),
                  ),
                  h(
                    "div",
                    { className: "field" },
                    h("label", { htmlFor: "live-relay" }, "Địa chỉ máy chủ thi"),
                    h("input", {
                      id: "live-relay",
                      type: "text",
                      value: relayBase,
                      placeholder: "https://relay.example.com",
                      onChange: (e) => setRelayBase(e.target.value),
                    }),
                  ),
                  h(
                    "div",
                    { className: "field" },
                    h("label", { htmlFor: "live-duration" }, "Thời gian mở (phút)"),
                    h("input", {
                      id: "live-duration",
                      type: "number",
                      min: 1,
                      max: 1440,
                      value: durationMinutes,
                      onChange: (e) => setDurationMinutes(Number(e.target.value) || 45),
                    }),
                  ),
                  props.mixResult && props.mixResult.variants.length > 0
                    ? h(
                        "div",
                        { className: "field" },
                        h("label", { htmlFor: "live-variant" }, "Mã đề phát"),
                        h(
                          "select",
                          {
                            id: "live-variant",
                            value: selectedVariant,
                            onChange: (e) => setSelectedVariant((e.target as HTMLSelectElement).value),
                          },
                          props.mixResult.variants.map((v) =>
                            h("option", { key: v.variant_code, value: v.variant_code }, `Mã đề ${v.variant_code}`),
                          ),
                        ),
                      )
                    : null,
                ),
                h(
                  "div",
                  { className: "btn-row" },
                  h("button", { type: "submit", className: "btn btn-primary", disabled: busy }, busy ? "Đang tạo phiên…" : "Tạo phiên trực tiếp"),
                ),
                error ? h("div", { className: "banner banner-error", role: "alert", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, error)) : null,
                notice && !error ? h("div", { className: "banner banner-success", role: "status", "aria-live": "polite", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, notice)) : null,
              ),
        )
      : h(
          "div",
          null,
          h(
            "div",
            { className: "card" },
            h(
              "div",
              { className: "filter-bar" },
              h(
                "div",
                { className: "question-badges" },
                h("strong", null, `${session.title} (Mã đề ${session.variantCode})`),
                h("span", { className: session.status === "open" ? "badge badge-success" : "badge badge-error" }, session.status === "open" ? "Đang mở" : "Đã đóng"),
                session.revealed ? h("span", { className: "badge badge-info" }, "Đã hiện đáp án") : null,
                h(
                  "span",
                  { className: sseStatus === "connected" ? "badge badge-success" : "badge badge-warning" },
                  sseStatus === "connected" ? "Đang kết nối trực tiếp" : sseStatus === "reconnecting" ? "Đang kết nối lại" : "Mất kết nối",
                ),
              ),
            ),

            h(
              "div",
              { className: "summary-grid", style: { marginTop: "8px", marginBottom: "16px" } },
              h(
                "div",
                { className: "stat-box" },
                h("p", { className: "stat-label" }, "Đã vào"),
                h("p", { className: "stat-value", "data-testid": "live-joined-count" }, String(counts.joined)),
              ),
              h(
                "div",
                { className: "stat-box" },
                h("p", { className: "stat-label" }, "Đã nộp"),
                h("p", { className: "stat-value", "data-testid": "live-submitted-count" }, String(counts.submitted)),
              ),
              h(
                "div",
                { className: "stat-box" },
                h("p", { className: "stat-label" }, "Đã kéo về máy"),
                h("p", { className: "stat-value", "data-testid": "live-pulled-count" }, String(pulled.length)),
              ),
            ),

            h(
              "div",
              { className: "live-session-grid" },
              h(
                "div",
                { className: "live-qr-card" },
                qrSvgDataUrl
                  ? h("img", {
                      src: qrSvgDataUrl,
                      alt: "Mã QR tham gia bài kiểm tra",
                      className: "live-qr-img",
                    })
                  : h("p", { className: "page-desc" }, "Link quá dài để tạo mã QR v1–v8."),
                h("p", { className: "mono live-link-text", "data-testid": "live-join-link" }, session.joinLink),
              ),
              h(
                "div",
                { className: "live-actions-col" },
                h("p", { className: "page-desc" }, `Mã phiên: ${session.sessionId} · Số câu: ${session.questionCount}.`),
                h(
                  "div",
                  { className: "btn-row" },
                  h(
                    "button",
                    { type: "button", className: "btn btn-primary", disabled: busy, onClick: () => void handlePullAndAck() },
                    "Nhận bài",
                  ),
                  h(
                    "button",
                    { type: "button", className: "btn", disabled: busy, onClick: () => void handleReveal() },
                    session.revealed ? "Cập nhật đáp án" : "Hiện đáp án",
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "btn",
                      disabled: busy || session.status === "closed",
                      onClick: () => void handleCloseSession(),
                    },
                    "Đóng phiên",
                  ),
                  confirmDelete
                    ? h(
                        "div",
                        { className: "btn-row" },
                        h(
                          "button",
                          { type: "button", className: "btn btn-danger btn-sm", disabled: busy, onClick: () => void handleDeleteSession() },
                          "Xác nhận xóa",
                        ),
                        h(
                          "button",
                          { type: "button", className: "btn btn-sm", onClick: () => setConfirmDelete(false) },
                          "Hủy",
                        ),
                      )
                    : h(
                        "button",
                        { type: "button", className: "btn btn-danger", disabled: busy, onClick: () => setConfirmDelete(true) },
                        "Xóa phiên",
                      ),
                ),
                error ? h("div", { className: "banner banner-error", role: "alert", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, error)) : null,
                corruptWarning ? h("div", { className: "banner banner-warning", role: "alert", "data-testid": "corrupt-warning", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, corruptWarning)) : null,
                notice && !error ? h("div", { className: "banner banner-success", role: "status", "aria-live": "polite", style: { marginTop: "12px", marginBottom: 0 } }, h("span", null, notice)) : null,
              ),
            ),
          ),

          h(
            "div",
            { className: "card" },
            h("h2", { className: "card-title" }, `Bài làm đã kéo về (${pulled.length})`),
            pulled.length === 0
              ? h("p", { className: "page-desc" }, "Chưa có bài làm nào được nhận về. Bấm \"Nhận bài\" để lấy bài làm về máy.")
              : h(
                  "div",
                  { className: "table-wrap" },
                  h(
                    "table",
                    { className: "data-table" },
                    h(
                      "thead",
                      null,
                      h(
                        "tr",
                        null,
                        h("th", null, "Mã học sinh"),
                        h("th", null, "Trạng thái"),
                        h("th", null, "Đã trả lời"),
                        h("th", null, "Seq"),
                      ),
                    ),
                    h(
                      "tbody",
                      null,
                      pulled.map((item) =>
                        h(
                          "tr",
                          { key: item.attempt_id },
                          h("td", { className: "mono" }, item.student_code),
                          h(
                            "td",
                            null,
                            h("span", { className: item.submitted ? "badge badge-success" : "badge badge-warning" }, item.submitted ? "Đã nộp" : "Đang làm"),
                          ),
                          h("td", { className: "mono" }, `${item.answered_count}/${item.total_count}`),
                          h("td", { className: "mono" }, String(item.seq)),
                        ),
                      ),
                    ),
                  ),
                ),
          ),
        ),
  );
}
