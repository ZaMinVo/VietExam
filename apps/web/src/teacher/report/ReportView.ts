import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analyze } from "@vietexam/core/analyze";
import { exportReport } from "@vietexam/core/export/report";
import { importPaperAnswers } from "@vietexam/core/import/paper";
import type {
  AnalysisReport,
  AnswerKey,
  AttemptEvent,
  ExamVariant,
  OptionId,
  ParseWarning,
  Question,
} from "@vietexam/core/schema";
import { readImportBytes, type MixResult } from "../coreAdapter";
import { loadAttemptsForSession, loadLiveSessions, type StoredExam, type StoredLiveSession } from "../storage";
import {
  buildQuestionPositions,
  buildQuestionPositionsFromOrder,
  buildReportHtml,
  formatFlagCode,
  formatMetric,
  formatQuestionDisplay,
  formatQuestionLabel,
  formatWilson,
  isPaperReport,
} from "./reportHtml";

/** Ảnh chụp đáp án và câu hỏi tại thời điểm gửi/nhập bài giấy (ADR 0008). */
export interface PaperAnswerSnapshot {
  examId: string;
  examTitle: string;
  variants: ExamVariant[];
  answerKey: AnswerKey;
  questions: Question[];
}

/** Bài giấy đã nhập/gửi. Mang theo ảnh chụp đáp án riêng, không phụ thuộc mixResult đang mở. */
export interface PaperImport {
  fileName: string;
  events: AttemptEvent[];
  warnings: ParseWarning[];
  snapshot: PaperAnswerSnapshot;
  /** Ánh xạ attempt_id -> id phiếu quét (ScannedItem.id) để nhận ra khi cùng 1 phiếu được sửa/gửi lại. */
  attemptScanIds?: Record<string, string>;
}

export interface ReportViewProps {
  questions: Question[];
  mixResult: MixResult | null;
  exams?: StoredExam[];
  paperImport: PaperImport | null;
  onPaperImportChange: (next: PaperImport | null) => void;
  onGoToImport: () => void;
  defaultSource?: SourceKind;
  onSourceChange?: (next: SourceKind) => void;
}

type SourceKind = "live" | "paper";

const LABELS = "ABCDEF";

export const DESKTOP_SAVE_NOTICE = "Đã tạo tệp. Chọn nơi lưu trong hộp thoại.";

export function getReportExportNotice(
  format: "csv-items" | "csv-attempts" | "html",
  protocol?: string,
): string {
  const current = protocol ?? (typeof window !== "undefined" ? window.location.protocol : "");
  if (current === "app:") {
    return DESKTOP_SAVE_NOTICE;
  }
  if (format === "html") {
    return "Đã tải tệp HTML tự chứa.";
  }
  return `Đã tải tệp CSV (${format === "csv-items" ? "theo câu" : "theo học sinh"}).`;
}

function downloadBytes(bytes: Uint8Array, fileName: string, mimeType: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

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

function analyzePaperSnapshot(events: AttemptEvent[], snapshot: PaperAnswerSnapshot): AnalysisReport {
  return analyze(events, snapshot.answerKey, snapshot.questions, { variants: snapshot.variants });
}

const VARIANT_HEADERS = ["variant_code", "ma de"];

function foldCsvHeader(s: string): string {
  return s
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ");
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === "\"") {
        if (line[i + 1] === "\"") {
          current += "\"";
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === "\"") {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function extractPaperVariantCodes(bytes: Uint8Array): string[] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return [];
  }
  if (text.includes("\0")) return [];
  const lines = text.split(/\r?\n/);
  const firstLine = lines[0];
  if (!firstLine) return [];
  const count = (d: string) => firstLine.split(d).length;
  const delimiter = [",", ";", "\t"].reduce((best, d) => (count(d) > count(best) ? d : best));
  const header = splitCsvLine(firstLine, delimiter);
  const variantCol = header.findIndex((title) => VARIANT_HEADERS.includes(foldCsvHeader(title)));
  if (variantCol < 0) return [];
  const codes = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const cells = splitCsvLine(line, delimiter);
    const code = (cells[variantCol] ?? "").trim().normalize("NFC");
    if (code) codes.add(code);
  }
  return Array.from(codes);
}

function getUsableSavedExams(exams: StoredExam[] = [], questions: Question[] = []): StoredExam[] {
  if (questions.length === 0) return [];
  const bankIds = new Set(questions.map((q) => q.id));
  return exams
    .filter((e) => {
      if (!e.answer_key) return false;
      const keyedVariants = e.variants.filter((v) => Boolean(e.answer_key!.variants[v.variant_code]));
      if (keyedVariants.length === 0) return false;
      return keyedVariants.every(
        (v) => v.items.length > 0 && v.items.every((item) => bankIds.has(item.question_id)),
      );
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function pickSavedExam(usable: StoredExam[], csvVariantCodes: string[]): StoredExam | null {
  if (usable.length === 0) return null;
  if (csvVariantCodes.length > 0) {
    const matched = usable.find((e) => {
      const codes = new Set(
        e.variants
          .filter((v) => Boolean(e.answer_key?.variants[v.variant_code]))
          .map((v) => v.variant_code),
      );
      return csvVariantCodes.every((code) => codes.has(code));
    });
    if (matched) return matched;
  }
  return usable[0] ?? null;
}

function snapshotFromCurrentMix(
  questions: Question[],
  mixResult: MixResult | null,
  exams: StoredExam[] = [],
  csvVariantCodes: string[] = [],
): PaperAnswerSnapshot {
  const mixed = mixResult && mixResult.variants.length > 0 ? mixResult : null;
  if (mixed) {
    const matched =
      exams.find((e) => e.answer_key?.exam_id === mixed.answerKey.exam_id) ??
      exams.find((e) => {
        if (!e.answer_key) return false;
        const aKeys = Object.keys(e.answer_key.variants).sort();
        const bKeys = Object.keys(mixed.answerKey.variants).sort();
        if (aKeys.length !== bKeys.length || aKeys.some((k, i) => k !== bKeys[i])) return false;
        return aKeys.every(
          (k) => JSON.stringify(e.answer_key!.variants[k]) === JSON.stringify(mixed.answerKey.variants[k]),
        );
      });
    if (matched && matched.answer_key) {
      return {
        examId: matched.id,
        examTitle: matched.title,
        variants: matched.variants.filter((v) => Boolean(matched.answer_key!.variants[v.variant_code])),
        answerKey: matched.answer_key,
        questions,
      };
    }
    return {
      examId: mixed.answerKey.exam_id,
      examTitle: "Đề đang mở",
      variants: mixed.variants,
      answerKey: mixed.answerKey,
      questions,
    };
  }
  const saved = pickSavedExam(getUsableSavedExams(exams, questions), csvVariantCodes);
  if (saved && saved.answer_key) {
    return {
      examId: saved.id,
      examTitle: saved.title,
      variants: saved.variants.filter((v) => Boolean(saved.answer_key!.variants[v.variant_code])),
      answerKey: saved.answer_key,
      questions,
    };
  }
  const fallback = buildDefaultVariantAndKey(questions);
  return {
    examId: fallback.answerKey.exam_id,
    examTitle: "Mã đề mặc định 101",
    variants: [fallback.variant],
    answerKey: fallback.answerKey,
    questions,
  };
}

function buildLiveVariantAndKey(
  session: StoredLiveSession,
  questions: Question[],
  events: AttemptEvent[],
): { variants: ExamVariant[]; answerKey: AnswerKey; bank: Question[] } {
  const bankById = new Map(questions.map((q) => [q.id, q]));
  const questionIds = Array.from(
    new Set([
      ...Object.keys(session.reveal_payload.answers),
      ...events.map((e) => e.question_id),
    ]),
  );

  // Bổ sung câu tối thiểu từ reveal_payload nếu giáo viên đã xóa/đổi kho đề sau khi thi.
  for (const qId of questionIds) {
    if (bankById.has(qId)) continue;
    const ans = session.reveal_payload.answers[qId];
    const correct = ans?.correct ?? ["A"];
    const optIds = Array.from(new Set(["A", "B", "C", "D", ...correct]));
    bankById.set(qId, {
      id: qId,
      type: "single",
      stem: [{ kind: "text", text: qId }],
      options: optIds.map((id) => ({ id, content: [{ kind: "text", text: id }] })),
      correct,
      keep_option_order: true,
      topic: "Khác",
      tags: [],
      source: { file: session.session_id, locator: qId },
      simhash: "0000000000000000",
      low_confidence_hash: true,
      has_media: false,
      has_ole_equation: false,
    });
  }

  const orderedBank = questionIds
    .map((id) => bankById.get(id))
    .filter((q): q is Question => q !== undefined);
  const items = orderedBank.map((q, idx) => ({
    position: idx + 1,
    question_id: q.id,
    option_order: q.options.map((o) => o.id),
  }));
  const labels = orderedBank.map((q, idx) => {
    const correctId = session.reveal_payload.answers[q.id]?.correct[0] ?? q.correct[0];
    const optIndex = correctId ? items[idx]!.option_order.indexOf(correctId) : -1;
    return (optIndex >= 0 ? LABELS[optIndex] : "A") as OptionId;
  });

  return {
    variants: [{ variant_code: session.variant_code, seed: session.session_id, items }],
    answerKey: { exam_id: session.session_id, variants: { [session.variant_code]: labels } },
    bank: Array.from(bankById.values()),
  };
}

export function ReportView(props: ReportViewProps) {
  const paperImport = props.paperImport;
  const paperEvents = paperImport?.events ?? [];
  const paperWarnings = paperImport?.warnings ?? [];
  const paperFileName = paperImport?.fileName ?? null;
  const initialSource: SourceKind = props.defaultSource ?? (paperImport ? "paper" : "live");
  const [source, setSource] = useState<SourceKind>(initialSource);
  const [sessions, setSessions] = useState<StoredLiveSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>("");
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const [liveEvents, setLiveEvents] = useState<AttemptEvent[]>([]);
  const [report, setReport] = useState<AnalysisReport | null>(() =>
    initialSource === "paper" && paperImport && paperImport.events.length > 0
      ? analyzePaperSnapshot(paperImport.events, paperImport.snapshot)
      : null,
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const usableSavedExams = useMemo(
    () => getUsableSavedExams(props.exams, props.questions),
    [props.exams, props.questions],
  );
  const savedPaperExam = usableSavedExams[0] ?? null;
  const savedPaperVariantCount = savedPaperExam?.answer_key
    ? savedPaperExam.variants.filter((v) => Boolean(savedPaperExam.answer_key!.variants[v.variant_code])).length
    : 0;

  useEffect(() => {
    if (!props.defaultSource) return;
    setSource(props.defaultSource);
    setError(null);
    setExportNotice(null);
  }, [props.defaultSource]);

  useEffect(() => {
    if (source !== "paper") return;
    setReport(
      paperImport && paperImport.events.length > 0
        ? analyzePaperSnapshot(paperImport.events, paperImport.snapshot)
        : null,
    );
  }, [paperImport, source]);

  // Nạp danh sách phiên trực tiếp đã lưu trong IndexedDB.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const list = await loadLiveSessions();
        if (cancelled) return;
        const sorted = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
        setSessions(sorted);
        if (sorted[0]) {
          setSelectedSessionId(sorted[0].session_id);
        } else if (!props.defaultSource) {
          setSource("paper");
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? `Không đọc được danh sách phiên: ${err.message}` : "Không đọc được danh sách phiên.");
        }
      } finally {
        if (!cancelled) setLoadingSessions(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const analyzeLiveSession = useCallback(
    async (sessionId: string) => {
      const target = sessions.find((s) => s.session_id === sessionId);
      if (!target) {
        setReport(null);
        setLiveEvents([]);
        return;
      }
      setLoadingReport(true);
      setError(null);
      setExportNotice(null);
      try {
        const storedAttempts = await loadAttemptsForSession(target.session_id);
        const events = storedAttempts.flatMap((a) => a.events);
        setLiveEvents(events);
        if (events.length === 0) {
          setReport(null);
          return;
        }
        const { variants, answerKey, bank } = buildLiveVariantAndKey(target, props.questions, events);
        const nextReport = analyze(events, answerKey, bank, { variants });
        setReport(nextReport);
      } catch (err) {
        setReport(null);
        setError(err instanceof Error ? `Không phân tích được phiên: ${err.message}` : "Không phân tích được phiên.");
      } finally {
        setLoadingReport(false);
      }
    },
    [props.questions, sessions],
  );

  useEffect(() => {
    if (source !== "live") return;
    if (loadingSessions || !selectedSessionId) {
      setReport(null);
      setLiveEvents([]);
      return;
    }
    void analyzeLiveSession(selectedSessionId);
  }, [analyzeLiveSession, loadingSessions, selectedSessionId, source]);

  const handlePaperFileChange = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setExportNotice(null);
    setReport(null);
    props.onPaperImportChange(null);

    if (props.questions.length === 0 && !props.mixResult && !savedPaperExam) {
      setError("Kho câu hỏi đang trống. Vui lòng nhập đề trước khi nhập CSV bài giấy.");
      return;
    }

    setLoadingReport(true);
    try {
      const bytes = await readImportBytes(file, false);
      const csvVariantCodes = extractPaperVariantCodes(bytes);
      const snapshot = snapshotFromCurrentMix(
        props.questions,
        props.mixResult,
        props.exams,
        csvVariantCodes,
      );
      const parsed = importPaperAnswers(bytes, snapshot.answerKey, snapshot.variants, {
        answered_at: new Date().toISOString(),
      });
      props.onPaperImportChange({
        fileName: file.name,
        events: parsed.events,
        warnings: parsed.warnings,
        snapshot,
      });
      if (parsed.events.length === 0) return;

      setReport(analyzePaperSnapshot(parsed.events, snapshot));
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? `Không đọc được CSV bài giấy: ${err.message}` : "Không đọc được CSV bài giấy.");
    } finally {
      setLoadingReport(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSwitchSource = (next: SourceKind) => {
    if (next === source) return;
    setSource(next);
    setError(null);
    setExportNotice(null);
    if (next === "paper") {
      setReport(
        paperImport && paperEvents.length > 0
          ? analyzePaperSnapshot(paperEvents, paperImport.snapshot)
          : null,
      );
    } else {
      setReport(null);
      setLiveEvents([]);
    }
    props.onSourceChange?.(next);
  };

  const activeSourceLabel = useMemo(() => {
    if (source === "paper") return paperFileName ? `Bài giấy (${paperFileName})` : "Bài giấy (CSV)";
    const target = sessions.find((s) => s.session_id === selectedSessionId);
    return target ? `Phiên trực tiếp: ${target.title} (${target.session_id})` : "Phiên trực tiếp";
  }, [paperFileName, selectedSessionId, sessions, source]);

  const handleExportCsv = (table: "items" | "attempts") => {
    if (!report) return;
    const bytes = exportReport(report, "csv", { table });
    const suffix = table === "items" ? "theo-cau" : "theo-hoc-sinh";
    downloadBytes(bytes, `vietexam-bao-cao-${suffix}.csv`, "text/csv;charset=utf-8");
    setExportNotice(getReportExportNotice(table === "items" ? "csv-items" : "csv-attempts"));
  };

  const questionStems = useMemo(() => {
    const activeQuestions =
      source === "paper" ? paperImport?.snapshot.questions ?? props.questions : props.questions;
    const map: Record<string, string> = {};
    for (const q of activeQuestions) {
      const text = q.stem.map((b) => b.text).join(" ").replace(/\s+/g, " ").trim();
      if (text && text !== q.id) {
        map[q.id] = text;
      }
    }
    return map;
  }, [paperImport?.snapshot.questions, props.questions, source]);

  const questionPositions = useMemo(() => {
    if (!report) {
      return { variantCodes: [], byQuestion: {} };
    }
    if (source === "paper") {
      const activeCodes = report.attempts.map((a) => a.variant_code);
      return buildQuestionPositions(paperImport?.snapshot.variants ?? [], activeCodes);
    }
    const target = sessions.find((s) => s.session_id === selectedSessionId);
    if (!target) {
      return { variantCodes: [], byQuestion: {} };
    }
    return buildQuestionPositionsFromOrder(target.variant_code, target.question_order);
  }, [paperImport?.snapshot.variants, report, selectedSessionId, sessions, source]);

  const variantCount = questionPositions.variantCodes.length;

  const handleExportHtml = () => {
    if (!report) return;
    const bytes = buildReportHtml(report, {
      title: "Báo cáo phân tích VietExam",
      sourceLabel: activeSourceLabel,
      generatedAt: new Date().toLocaleString("vi-VN"),
      questionStems,
      questionPositions,
    });
    downloadBytes(bytes, "vietexam-bao-cao.html", "text/html;charset=utf-8");
    setExportNotice(getReportExportNotice("html"));
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const paper = report ? isPaperReport(report) : false;
  const flaggedCount = report ? report.items.filter((i) => i.flags.length > 0).length : 0;
  const reviewCount = report ? report.attempts.filter((a) => a.needs_review).length : 0;

  return h(
    "section",
    { className: "report-view", "aria-labelledby": "report-heading" },
    h(
      "div",
      { className: "page-header" },
      h(
        "div",
        null,
        h("h1", { id: "report-heading", className: "page-title" }, "Báo cáo phân tích"),
        h(
          "p",
          { className: "page-desc" },
          "Phân tích độ khó (p kèm Wilson 95%), độ phân biệt item-rest (r_pb), phương án nhiễu và danh sách bài cần xem lại. Mọi phép tính chạy hoàn toàn trên máy giáo viên.",
        ),
      ),
      report
        ? h(
            "div",
            { className: "btn-row no-print" },
            h(
              "button",
              { type: "button", className: "btn", onClick: () => handleExportCsv("items") },
              "Xuất CSV (theo câu)",
            ),
            h(
              "button",
              { type: "button", className: "btn", onClick: () => handleExportCsv("attempts") },
              "Xuất CSV (theo học sinh)",
            ),
            h("button", { type: "button", className: "btn", onClick: handleExportHtml }, "Xuất HTML"),
            h(
              "button",
              { type: "button", className: "btn btn-primary", onClick: handlePrintPdf },
              "In / Lưu PDF",
            ),
          )
        : null,
    ),

    error ? h("div", { className: "banner banner-error no-print", role: "alert" }, h("span", null, error)) : null,
    exportNotice
      ? h("div", { className: "banner banner-success no-print", role: "status", "aria-live": "polite" }, h("span", null, exportNotice))
      : null,

    h(
      "div",
      { className: "card no-print" },
      h("h2", { className: "card-title" }, "Nguồn bài làm"),
      h(
        "div",
        { className: "btn-row", role: "group", "aria-label": "Chọn nguồn bài làm" },
        h(
          "button",
          {
            type: "button",
            className: source === "live" ? "btn btn-primary btn-sm" : "btn btn-sm",
            "aria-pressed": source === "live",
            onClick: () => handleSwitchSource("live"),
          },
          `Phiên trực tiếp (${sessions.length})`,
        ),
        h(
          "button",
          {
            type: "button",
            className: source === "paper" ? "btn btn-primary btn-sm" : "btn btn-sm",
            "aria-pressed": source === "paper",
            onClick: () => handleSwitchSource("paper"),
          },
          "Nhập CSV bài giấy",
        ),
      ),

      source === "live"
        ? loadingSessions
          ? h("p", { className: "page-desc", role: "status", style: { marginTop: "12px" } }, "Đang tải danh sách phiên…")
          : sessions.length === 0
            ? h(
                "p",
                { className: "page-desc", style: { marginTop: "12px" } },
                "Chưa có phiên trực tiếp nào đã lưu trên máy. Bạn có thể chuyển sang mục \"Nhập CSV bài giấy\".",
              )
            : h(
                "div",
                { className: "field", style: { marginTop: "12px", maxWidth: "460px" } },
                h("label", { htmlFor: "report-session-select" }, "Chọn phiên đã lưu"),
                h(
                  "select",
                  {
                    id: "report-session-select",
                    value: selectedSessionId,
                    onChange: (e: Event) => setSelectedSessionId((e.target as HTMLSelectElement).value),
                  },
                  sessions.map((s) =>
                    h(
                      "option",
                      { key: s.session_id, value: s.session_id },
                      `${s.title} (${s.variant_code}) · ${s.session_id}`,
                    ),
                  ),
                ),
              )
        : h(
            "div",
            { style: { marginTop: "12px" } },
            props.questions.length === 0 && !props.mixResult && !savedPaperExam
              ? h(
                  "div",
                  { className: "empty-state" },
                  h("p", { className: "empty-state-title" }, "Chưa có đề để chấm bài giấy"),
                  h("p", { className: "empty-state-desc" }, "Vui lòng nhập kho câu hỏi (và trộn đề nếu có nhiều mã đề) trước."),
                  h("button", { type: "button", className: "btn btn-primary", onClick: props.onGoToImport }, "Đi tới Nhập tệp"),
                )
              : h(
                  "div",
                  { className: "field", style: { maxWidth: "460px" } },
                  h("label", { htmlFor: "paper-csv-input" }, "Chọn tệp CSV bài giấy (student_code, variant_code, 1..n)"),
                  h("input", {
                    ref: fileInputRef,
                    id: "paper-csv-input",
                    type: "file",
                    accept: ".csv,text/csv",
                    onChange: (e: Event) => {
                      const file = (e.target as HTMLInputElement).files?.[0];
                      void handlePaperFileChange(file);
                    },
                  }),
                  h(
                    "p",
                    { className: "filter-note", style: { marginTop: "6px" } },
                    props.mixResult && props.mixResult.variants.length > 0
                      ? `Đang đối chiếu với ${props.mixResult.variants.length} mã đề đã trộn.`
                      : paperImport && usableSavedExams.some((e) => e.id === paperImport.snapshot.examId)
                        ? `Đang đối chiếu với đề đã lưu "${paperImport.snapshot.examTitle}" (${paperImport.snapshot.variants.length} mã đề).`
                        : savedPaperExam
                          ? `Đang đối chiếu với đề đã lưu mới nhất "${savedPaperExam.title}" (${savedPaperVariantCount} mã đề).`
                          : `Chưa trộn đề: đang đối chiếu với 1 mã đề mặc định 101 gồm ${props.questions.length} câu.`,
                  ),
                ),
          ),
    ),

    source === "paper" && paperWarnings.length > 0
      ? h(
          "div",
          { className: "card no-print", "data-testid": "paper-warnings-card" },
          h("h2", { className: "card-title" }, `Cảnh báo nhập CSV bài giấy (${paperWarnings.length})`),
          h(
            "ul",
            { className: "report-warning-list" },
            paperWarnings.map((w, idx) =>
              h(
                "li",
                { key: `${w.code}:${w.locator}:${idx}` },
                h(
                  "span",
                  {
                    className:
                      w.severity === "error"
                        ? "badge badge-error"
                        : w.severity === "warning"
                          ? "badge badge-warning"
                          : "badge badge-info",
                  },
                  w.locator,
                ),
                h("span", null, ` ${w.message}`),
              ),
            ),
          ),
        )
      : null,

    loadingReport
      ? h("div", { className: "card", role: "status" }, "Đang tính toán báo cáo phân tích…")
      : !report
        ? h(
            "div",
            { className: "card" },
            h(
              "div",
              { className: "empty-state", "data-testid": "report-empty" },
              h(
                "p",
                { className: "empty-state-title" },
                source === "paper" && paperFileName
                  ? `Không tạo được báo cáo từ ${paperFileName}`
                  : "Chưa có dữ liệu báo cáo",
              ),
              h(
                "p",
                { className: "empty-state-desc" },
                source === "live"
                  ? liveEvents.length === 0
                    ? "Phiên đã chọn chưa có bài nào được kéo về máy. Hãy vào tab Trực tiếp → Kéo bài & ack."
                    : "Không có dữ liệu hợp lệ để phân tích."
                  : paperFileName
                    ? "Không có dòng bài làm nào đọc được. Xem cảnh báo ở trên; số cột câu trong tệp phải khớp số câu của đề đang đối chiếu."
                    : "Hãy chọn tệp CSV bài giấy để tạo báo cáo phân tích.",
              ),
            ),
          )
        : h(
            "div",
            { className: "report-output", "data-testid": "report-output" },
            h(
              "div",
              { className: "card" },
              h(
                "div",
                { className: "print-only-header" },
                h("h2", { className: "card-title" }, "Báo cáo phân tích VietExam"),
                h("p", { className: "page-desc" }, `Nguồn: ${activeSourceLabel}`),
              ),
              h(
                "div",
                { className: "summary-grid", style: { marginTop: 0 } },
                h(
                  "div",
                  { className: "stat-box" },
                  h("p", { className: "stat-label" }, "Số học sinh"),
                  h("p", { className: "stat-value" }, String(report.attempts.length)),
                ),
                h(
                  "div",
                  { className: "stat-box" },
                  h("p", { className: "stat-label" }, "Số câu hỏi"),
                  h("p", { className: "stat-value" }, String(report.items.length)),
                ),
                h(
                  "div",
                  { className: "stat-box" },
                  h("p", { className: "stat-label" }, "Câu có cờ cần xem lại"),
                  h("p", { className: "stat-value" }, String(flaggedCount)),
                ),
                h(
                  "div",
                  { className: "stat-box" },
                  h("p", { className: "stat-label" }, "Bài cần xem lại"),
                  h("p", { className: "stat-value" }, String(reviewCount)),
                ),
              ),
              paper
                ? h(
                    "div",
                    { className: "banner banner-info", style: { marginTop: "12px", marginBottom: 0 }, "data-testid": "no-timing-note" },
                    h("span", null, "Bài giấy: không có dữ liệu thời gian — không xét trả lời quá nhanh."),
                  )
                : null,
            ),

            report.warnings.length > 0
              ? h(
                  "div",
                  { className: "card" },
                  h("h2", { className: "card-title" }, `Cảnh báo phân tích (${report.warnings.length})`),
                  h(
                    "ul",
                    { className: "report-warning-list" },
                    report.warnings.map((w, idx) =>
                      h(
                        "li",
                        { key: `${w.code}:${w.question_id ?? ""}:${idx}` },
                        h("span", { className: "badge badge-warning mono" }, w.code),
                        h(
                          "span",
                          null,
                          ` ${
                            w.question_id
                              ? `[${formatQuestionLabel(w.question_id, {
                                  positions: questionPositions.byQuestion[w.question_id],
                                  variantCount,
                                  stem: questionStems[w.question_id],
                                })}] `
                              : ""
                          }${w.message}`,
                        ),
                      ),
                    ),
                  ),
                )
              : null,

            h(
              "div",
              { className: "card" },
              h("h2", { className: "card-title" }, "Phân tích theo câu hỏi"),
              h(
                "p",
                { className: "filter-note" },
                "Dưới 20 học sinh trả lời: chỉ hiển thị số đếm, không gắn cờ. Độ khó p chỉ tạm ổn định khi có ≥ 8 lượt đúng và ≥ 8 lượt sai.",
              ),
              h(
                "div",
                { className: "table-wrap" },
                h(
                  "table",
                  { className: "data-table", "data-testid": "report-items-table" },
                  h(
                    "thead",
                    null,
                    h(
                      "tr",
                      null,
                      h("th", null, "Câu"),
                      h("th", null, "Trả lời / Trống / Đúng"),
                      h("th", null, "Độ khó p"),
                      h("th", null, "Wilson 95%"),
                      h("th", null, "r_pb (item-rest)"),
                      h("th", null, "Phương án nhiễu"),
                      h("th", null, "Ổn định"),
                      h("th", null, "Cờ & lý do"),
                    ),
                  ),
                  h(
                    "tbody",
                    null,
                    report.items.map((item) => {
                      const dist = Object.entries(item.option_counts)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([opt, count]) => `${opt}: ${count}`)
                        .join(" · ");
                      const display = formatQuestionDisplay(item.question_id, {
                        positions: questionPositions.byQuestion[item.question_id],
                        variantCount,
                        stem: questionStems[item.question_id],
                      });
                      return h(
                        "tr",
                        { key: item.question_id },
                        h(
                          "td",
                          {
                            className: display.isFallbackId ? "mono" : undefined,
                            title: item.question_id,
                          },
                          display.text,
                          display.subline
                            ? h(
                                "div",
                                { className: "filter-note", style: { marginTop: "2px", fontSize: "12px" } },
                                display.subline,
                              )
                            : null,
                        ),
                        h("td", { className: "mono" }, `${item.n} / ${item.blank_count} / ${item.correct_count}`),
                        h("td", null, formatMetric(item.p)),
                        h("td", null, formatWilson(item.p_low, item.p_high)),
                        h("td", null, formatMetric(item.r_pb)),
                        h("td", { className: "mono" }, dist || "—"),
                        h(
                          "td",
                          null,
                          item.stable
                            ? h("span", { className: "badge badge-success" }, "Tạm ổn định")
                            : h("span", { className: "badge badge-neutral" }, "Chưa ổn định"),
                        ),
                        h(
                          "td",
                          null,
                          item.flags.length === 0
                            ? "—"
                            : h(
                                "ul",
                                { className: "report-flag-list" },
                                item.flags.map((f, idx) =>
                                  h(
                                    "li",
                                    { key: `${f.code}:${idx}` },
                                    h("span", { className: "badge badge-warning" }, formatFlagCode(f.code)),
                                    ` ${f.reason}`,
                                  ),
                                ),
                              ),
                        ),
                      );
                    }),
                  ),
                ),
              ),
            ),

            h(
              "div",
              { className: "card" },
              h("h2", { className: "card-title" }, "Kết quả theo học sinh"),
              h(
                "p",
                { className: "filter-note" },
                "Chỉ hiển thị mã học sinh (student_code). Mọi dấu hiệu chỉ mang tính gợi ý để giáo viên xem lại.",
              ),
              h(
                "div",
                { className: "table-wrap" },
                h(
                  "table",
                  { className: "data-table", "data-testid": "report-attempts-table" },
                  h(
                    "thead",
                    null,
                    h(
                      "tr",
                      null,
                      h("th", null, "student_code"),
                      h("th", null, "Mã đề"),
                      h("th", null, "Điểm"),
                      h("th", null, "Số câu trả lời"),
                      h("th", null, "H^T"),
                      h("th", null, "Tỉ lệ trả lời quá nhanh"),
                      h("th", null, "Trạng thái"),
                      h("th", null, "Lý do"),
                    ),
                  ),
                  h(
                    "tbody",
                    null,
                    report.attempts.map((a) =>
                      h(
                        "tr",
                        { key: a.attempt_id },
                        h("td", { className: "mono" }, a.student_code),
                        h("td", { className: "mono" }, a.variant_code),
                        h("td", null, String(a.score)),
                        h("td", null, String(a.answered)),
                        h("td", null, formatMetric(a.h_t)),
                        h("td", null, formatMetric(a.rapid_share)),
                        h(
                          "td",
                          null,
                          a.needs_review
                            ? h("span", { className: "badge badge-warning" }, "Cần xem lại")
                            : h("span", { className: "badge badge-success" }, "Bình thường"),
                        ),
                        h(
                          "td",
                          null,
                          a.reasons.length === 0
                            ? "—"
                            : a.reasons.map((r) => r.reason).join(" "),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
  );
}
