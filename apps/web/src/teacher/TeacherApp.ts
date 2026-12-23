import { createElement as h, useCallback, useEffect, useMemo, useState } from "react";
import type { MixConfig, Question, QuestionId } from "@vietexam/core/schema";
import { SAMPLE_CSV_NAME, SAMPLE_CSV_TEXT, importCsv, importDocxInWorker, readImportBytes } from "./coreAdapter";
import {
  clearAllData,
  deleteQuestion,
  loadAllQuestions,
  loadLastImportMeta,
  loadMixConfig,
  loadWarnings,
  replaceQuestions,
  replaceWarnings,
  saveLastImportMeta,
  saveMixConfig,
  saveQuestion,
  type LastImportMeta,
  type StoredWarning,
} from "./storage";
import { BankView } from "./components/BankView";
import { DuplicatesView } from "./components/DuplicatesView";
import { ImportView } from "./components/ImportView";
import { MixView } from "./components/MixView";
import { WarningsView } from "./components/WarningsView";

type TabId = "import" | "warnings" | "bank" | "duplicates" | "mix";

const DEFAULT_MIX_CONFIG: MixConfig = {
  variant_count: 2,
  seed: "gk1-vatly-12",
  question_ids: [],
  locked_tail: [],
  shuffle_options: true,
  balance_topics: true,
};

export function TeacherApp() {
  const [activeTab, setActiveTab] = useState<TabId>("import");
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [warnings, setWarnings] = useState<StoredWarning[]>([]);
  const [lastImport, setLastImport] = useState<LastImportMeta | null>(null);
  const [mixConfig, setMixConfig] = useState<MixConfig>(DEFAULT_MIX_CONFIG);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const [loadedQuestions, loadedWarnings, loadedMeta, loadedConfig] = await Promise.all([
          loadAllQuestions(),
          loadWarnings(),
          loadLastImportMeta(),
          loadMixConfig(),
        ]);
        if (cancelled) return;
        setQuestions(loadedQuestions);
        setWarnings(loadedWarnings);
        setLastImport(loadedMeta);
        if (loadedConfig) {
          const validIds = new Set(loadedQuestions.map((q) => q.id));
          setMixConfig({
            ...loadedConfig,
            question_ids: loadedConfig.question_ids.filter((id) => validIds.has(id)),
            locked_tail: loadedConfig.locked_tail.filter((id) => validIds.has(id)),
          });
        } else if (loadedQuestions.length > 0) {
          setMixConfig({
            ...DEFAULT_MIX_CONFIG,
            question_ids: loadedQuestions.map((q) => q.id),
          });
        }
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error
              ? `Không thể đọc kho dữ liệu IndexedDB: ${err.message}`
              : "Không thể đọc kho dữ liệu IndexedDB.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistMixConfig = useCallback((next: MixConfig) => {
    setMixConfig(next);
    void saveMixConfig(next).catch((err) => {
      setGlobalError(err instanceof Error ? `Không thể lưu cấu hình trộn: ${err.message}` : "Không thể lưu cấu hình trộn.");
    });
  }, []);

  const applyImportResult = useCallback(
    async (fileName: string, bytes: Uint8Array, isDocx: boolean) => {
      setImporting(true);
      setGlobalError(null);
      try {
        const result = isDocx ? await importDocxInWorker(bytes, fileName) : importCsv(bytes, fileName);
        const hasErrorSeverity = result.warnings.some((w) => w.severity === "error");
        const storedWarnings = await replaceWarnings(result.warnings, fileName);
        setWarnings(storedWarnings);

        if (hasErrorSeverity) {
          const meta: LastImportMeta = {
            fileName,
            importedAt: new Date().toISOString(),
            questionCount: 0,
            warningCount: result.warnings.length,
            rejected: true,
          };
          await saveLastImportMeta(meta);
          setLastImport(meta);
          return;
        }

        if (result.questions.length > 0) {
          await replaceQuestions(result.questions);
          setQuestions(result.questions);
          const nextConfig: MixConfig = {
            ...mixConfig,
            question_ids: result.questions.map((q) => q.id),
            locked_tail: [],
          };
          await saveMixConfig(nextConfig);
          setMixConfig(nextConfig);
        }

        const meta: LastImportMeta = {
          fileName,
          importedAt: new Date().toISOString(),
          questionCount: result.questions.length,
          warningCount: result.warnings.length,
          rejected: false,
        };
        await saveLastImportMeta(meta);
        setLastImport(meta);
      } catch (err) {
        setGlobalError(err instanceof Error ? `Lỗi khi nhập tệp: ${err.message}` : "Lỗi khi nhập tệp.");
      } finally {
        setImporting(false);
      }
    },
    [mixConfig],
  );

  const handleImportSample = useCallback(async () => {
    const bytes = new TextEncoder().encode(SAMPLE_CSV_TEXT);
    await applyImportResult(SAMPLE_CSV_NAME, bytes, false);
  }, [applyImportResult]);

  const handleImportFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const isDocx = lower.endsWith(".docx");
      setImporting(true);
      setGlobalError(null);
      try {
        const bytes = await readImportBytes(file, isDocx);
        await applyImportResult(file.name, bytes, isDocx);
      } catch (err) {
        setGlobalError(err instanceof Error ? `Lỗi khi đọc tệp: ${err.message}` : "Lỗi khi đọc tệp.");
        setImporting(false);
      }
    },
    [applyImportResult],
  );

  const handleToggleKeepOrder = useCallback(
    async (id: QuestionId) => {
      const target = questions.find((q) => q.id === id);
      if (!target) return;
      const updated: Question = { ...target, keep_option_order: !target.keep_option_order };
      await saveQuestion(updated);
      setQuestions((prev) => prev.map((q) => (q.id === id ? updated : q)));
    },
    [questions],
  );

  const handleDeleteQuestion = useCallback(
    async (id: QuestionId) => {
      await deleteQuestion(id);
      setQuestions((prev) => prev.filter((q) => q.id !== id));
      persistMixConfig({
        ...mixConfig,
        question_ids: mixConfig.question_ids.filter((item) => item !== id),
        locked_tail: mixConfig.locked_tail.filter((item) => item !== id),
      });
    },
    [mixConfig, persistMixConfig],
  );

  const handleClearBank = useCallback(async () => {
    await clearAllData();
    setQuestions([]);
    setWarnings([]);
    setLastImport(null);
    setMixConfig(DEFAULT_MIX_CONFIG);
  }, []);

  const hasErrorWarnings = useMemo(
    () => warnings.some((w) => w.severity === "error"),
    [warnings],
  );

  const navItems: { id: TabId; label: string; count?: number; badgeClass?: string }[] = [
    { id: "import", label: "Nhập tệp" },
    {
      id: "warnings",
      label: "Cảnh báo",
      count: warnings.length,
      badgeClass: hasErrorWarnings ? "count-badge count-badge-error" : warnings.length > 0 ? "count-badge count-badge-warning" : "count-badge",
    },
    { id: "bank", label: "Kho câu hỏi", count: questions.length, badgeClass: "count-badge" },
    { id: "duplicates", label: "Trùng lặp" },
    { id: "mix", label: "Cấu hình trộn đề" },
  ];

  return h(
    "div",
    { className: "app-shell" },
    h("a", { href: "#main-content", className: "skip-link" }, "Chuyển tới nội dung chính"),
    h(
      "header",
      { className: "topbar" },
      h(
        "div",
        { className: "topbar-inner" },
        h(
          "div",
          { className: "brand-row" },
          h(
            "div",
            { className: "brand" },
            h("span", { className: "brand-mark", "aria-hidden": "true" }, "VE"),
            h(
              "div",
              null,
              h("p", { className: "brand-title" }, "VietExam"),
              h("p", { className: "brand-subtitle" }, "Không gian giáo viên · Dữ liệu lưu cục bộ"),
            ),
          ),
          h(
            "div",
            { className: "status-pills" },
            h(
              "span",
              { className: isOnline ? "pill" : "pill pill-offline", role: "status" },
              h("span", { className: "pill-dot", "aria-hidden": "true" }),
              isOnline ? "Sẵn sàng offline" : "Đang ngoại tuyến",
            ),
          ),
        ),
        h(
          "nav",
          { className: "nav-tabs", "aria-label": "Điều hướng chính" },
          navItems.map((item) =>
            h(
              "button",
              {
                key: item.id,
                type: "button",
                className: "nav-tab",
                "aria-current": activeTab === item.id ? "page" : undefined,
                onClick: () => setActiveTab(item.id),
              },
              item.label,
              item.count !== undefined && item.count > 0
                ? h("span", { className: item.badgeClass ?? "count-badge" }, String(item.count))
                : null,
            ),
          ),
        ),
      ),
    ),

    h(
      "main",
      { id: "main-content", className: "main-content" },
      activeTab === "import"
        ? h(ImportView, {
            importing,
            lastImport,
            lastWarnings: warnings,
            errorMessage: globalError,
            onImportSample: handleImportSample,
            onImportFile: handleImportFile,
            onGoToWarnings: () => setActiveTab("warnings"),
            onGoToBank: () => setActiveTab("bank"),
          })
        : null,
      activeTab === "warnings"
        ? h(WarningsView, {
            warnings,
            onGoToImport: () => setActiveTab("import"),
          })
        : null,
      activeTab === "bank"
        ? h(BankView, {
            loading,
            questions,
            onToggleKeepOrder: handleToggleKeepOrder,
            onDeleteQuestion: handleDeleteQuestion,
            onClearBank: handleClearBank,
            onGoToImport: () => setActiveTab("import"),
            onGoToDuplicates: () => setActiveTab("duplicates"),
            onGoToMix: () => setActiveTab("mix"),
          })
        : null,
      activeTab === "duplicates"
        ? h(DuplicatesView, {
            questions,
            onDeleteQuestion: handleDeleteQuestion,
            onGoToImport: () => setActiveTab("import"),
          })
        : null,
      activeTab === "mix"
        ? h(MixView, {
            questions,
            config: mixConfig,
            onConfigChange: persistMixConfig,
            onGoToImport: () => setActiveTab("import"),
          })
        : null,
    ),

    h(
      "footer",
      { className: "footer" },
      h(
        "div",
        { className: "footer-inner" },
        h("span", null, "VietExam MVP (M1) · Không gọi mạng ra ngoài."),
        h("span", null, "Đã nối @vietexam/core cho nhập CSV/.docx (Web Worker), trộn đề, xuất CSV, tìm kiếm BM25 và phát hiện trùng SimHash."),
      ),
    ),
  );
}
