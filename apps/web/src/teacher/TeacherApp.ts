import { createElement as h, useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, ConfigProvider, Drawer, Grid, Layout, Menu, Tag } from "antd";
import type { MenuProps } from "antd";
import viVN from "antd/locale/vi_VN";
import type { DuplicatePair, MixConfig, Question, QuestionId } from "@vietexam/core/schema";
import {
  SAMPLE_CSV_NAME,
  SAMPLE_CSV_TEXT,
  importCsv,
  importDocxInWorker,
  readImportBytes,
  type MixResult,
} from "./coreAdapter";
import {
  clearAllData,
  deleteQuestion,
  loadAllMedia,
  loadAllQuestions,
  loadDuplicateDecisions,
  loadLastImportMeta,
  loadLiveSessions,
  loadMixConfig,
  loadWarnings,
  mergeMedia,
  replaceMedia,
  replaceQuestions,
  replaceWarnings,
  saveDuplicateDecisions,
  saveLastImportMeta,
  saveMixConfig,
  saveQuestion,
  saveQuestions,
  type DuplicateDecisionsMap,
  type LastImportMeta,
  type StoredWarning,
} from "./storage";
import { findOldTeacherSessions, TEACHER_RETENTION_DAYS } from "./retention";
import { BankView } from "./components/BankView";
import { DuplicatesView } from "./components/DuplicatesView";
import { ImportView } from "./components/ImportView";
import { MixView } from "./components/MixView";
import { WarningsView } from "./components/WarningsView";
import { LiveView } from "./live/LiveView";
import { ReportView, type PaperImport } from "./report/ReportView";
import { vietExamTheme } from "./theme";

type TabId = "import" | "warnings" | "bank" | "duplicates" | "mix" | "live" | "report";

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
  const [media, setMedia] = useState<Record<string, Uint8Array>>({});
  const [warnings, setWarnings] = useState<StoredWarning[]>([]);
  const [duplicateDecisions, setDuplicateDecisions] = useState<DuplicateDecisionsMap>({});
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [mixResult, setMixResult] = useState<MixResult | null>(null);
  const [lastImport, setLastImport] = useState<LastImportMeta | null>(null);
  const [mixConfig, setMixConfig] = useState<MixConfig>(DEFAULT_MIX_CONFIG);
  const [paperImport, setPaperImport] = useState<PaperImport | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [oldSessionCount, setOldSessionCount] = useState(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const screens = Grid.useBreakpoint();
  const isMobile = screens.md === false;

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
        const [loadedQuestions, loadedMedia, loadedWarnings, loadedDecisions, loadedMeta, loadedConfig, loadedSessions] = await Promise.all([
          loadAllQuestions(),
          loadAllMedia(),
          loadWarnings(),
          loadDuplicateDecisions(),
          loadLastImportMeta(),
          loadMixConfig(),
          loadLiveSessions(),
        ]);
        if (cancelled) return;
        setQuestions(loadedQuestions);
        setMedia(loadedMedia);
        setWarnings(loadedWarnings);
        setDuplicateDecisions(loadedDecisions);
        setLastImport(loadedMeta);
        setOldSessionCount(findOldTeacherSessions(loadedSessions).length);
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
              ? `Không thể đọc dữ liệu trên trình duyệt: ${err.message}`
              : "Không thể đọc dữ liệu trên trình duyệt.",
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
        const docxResult = isDocx ? await importDocxInWorker(bytes, fileName) : null;
        const result = docxResult ?? importCsv(bytes, fileName);
        const incomingMedia: Record<string, Uint8Array> = docxResult ? docxResult.media : {};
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
          const shouldMerge = questions.length > 0 && importMode === "merge";
          if (shouldMerge) {
            const existingById = new Map(questions.map((q) => [q.id, q]));
            let addedCount = 0;
            const mergedList = [...questions];
            for (const q of result.questions) {
              if (!existingById.has(q.id)) {
                existingById.set(q.id, q);
                mergedList.push(q);
                addedCount++;
              }
            }
            await saveQuestions(result.questions);
            await mergeMedia(incomingMedia);
            setQuestions(mergedList);
            setMedia((prev) => ({ ...prev, ...incomingMedia }));
            const nextIds = Array.from(new Set([...mixConfig.question_ids, ...result.questions.map((q) => q.id)]));
            const nextConfig: MixConfig = { ...mixConfig, question_ids: nextIds };
            await saveMixConfig(nextConfig);
            setMixConfig(nextConfig);
            setMixResult(null);

            const meta: LastImportMeta = {
              fileName,
              importedAt: new Date().toISOString(),
              questionCount: result.questions.length,
              warningCount: result.warnings.length,
              rejected: false,
              mode: "merge",
              addedCount,
            };
            await saveLastImportMeta(meta);
            setLastImport(meta);
            return;
          }

          await replaceQuestions(result.questions);
          await replaceMedia(incomingMedia);
          await saveDuplicateDecisions({});
          setQuestions(result.questions);
          setMedia(incomingMedia);
          setDuplicateDecisions({});
          setMixResult(null);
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
          mode: "replace",
        };
        await saveLastImportMeta(meta);
        setLastImport(meta);
      } catch (err) {
        setGlobalError(err instanceof Error ? `Lỗi khi nhập tệp: ${err.message}` : "Lỗi khi nhập tệp.");
      } finally {
        setImporting(false);
      }
    },
    [importMode, mixConfig, questions],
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

  const handleDecisionChange = useCallback(
    async (key: string, decision: DuplicatePair["decision"]) => {
      const next = { ...duplicateDecisions, [key]: decision };
      await saveDuplicateDecisions(next);
      setDuplicateDecisions(next);
    },
    [duplicateDecisions],
  );

  const handleClearBank = useCallback(async () => {
    await clearAllData();
    setQuestions([]);
    setMedia({});
    setWarnings([]);
    setDuplicateDecisions({});
    setMixResult(null);
    setLastImport(null);
    setPaperImport(null);
    setMixConfig(DEFAULT_MIX_CONFIG);
  }, []);

  const hasErrorWarnings = useMemo(
    () => warnings.some((w) => w.severity === "error"),
    [warnings],
  );

  const navItems: { id: TabId; label: string; count?: number; badgeColor?: string; group: "author" | "run" }[] = [
    { id: "import", label: "Nhập tệp", group: "author" },
    {
      id: "warnings",
      label: "Cảnh báo",
      count: warnings.length,
      badgeColor: hasErrorWarnings ? "#991b1b" : warnings.length > 0 ? "#b45309" : undefined,
      group: "author",
    },
    { id: "bank", label: "Kho câu hỏi", count: questions.length, badgeColor: "#0f766e", group: "author" },
    { id: "duplicates", label: "Trùng lặp", group: "author" },
    { id: "mix", label: "Cấu hình trộn đề", group: "run" },
    { id: "live", label: "Trực tiếp", group: "run" },
    { id: "report", label: "Báo cáo", group: "run" },
  ];

  const handleSelectTab = useCallback((id: TabId) => {
    setActiveTab(id);
    setDrawerOpen(false);
  }, []);

  const currentStepIndex = useMemo(() => {
    if (activeTab === "mix") return 1;
    if (activeTab === "live") return 2;
    if (activeTab === "report") return 3;
    return 0;
  }, [activeTab]);

  const handleStepChange = useCallback(
    (index: number) => {
      if (index === 0) {
        handleSelectTab(questions.length > 0 ? "bank" : "import");
      } else if (index === 1) {
        handleSelectTab("mix");
      } else if (index === 2) {
        handleSelectTab("live");
      } else if (index === 3) {
        handleSelectTab("report");
      }
    },
    [handleSelectTab, questions.length],
  );

  const stepItems: { title: string; content: string; status: "finish" | "process" | "wait" | "error" }[] = [
    {
      title: "Nhập đề",
      content: questions.length > 0 ? `${questions.length} câu đã nạp` : "Nạp CSV hoặc Word",
      status: activeTab === "warnings" && hasErrorWarnings ? "error" : currentStepIndex > 0 ? "finish" : currentStepIndex === 0 ? "process" : "wait",
    },
    {
      title: "Trộn đề",
      content: mixResult ? `${mixResult.variants.length} mã đề đã tạo` : "Tạo các mã đề",
      status: currentStepIndex > 1 ? "finish" : currentStepIndex === 1 ? "process" : "wait",
    },
    {
      title: "Tổ chức thi",
      content: "Trực tiếp hoặc giấy",
      status: currentStepIndex > 2 ? "finish" : currentStepIndex === 2 ? "process" : "wait",
    },
    {
      title: "Xem báo cáo",
      content: paperImport ? "Đã có bài giấy" : "Phân tích & chữa bài",
      status: currentStepIndex === 3 ? "process" : "wait",
    },
  ];

  const renderNavButton = (item: (typeof navItems)[number], className: string) =>
    h(
      "button",
      {
        type: "button",
        className,
        "aria-current": activeTab === item.id ? "page" : undefined,
        onClick: () => handleSelectTab(item.id),
      },
      h("span", { className: "ve-menu-label" }, item.label),
      item.count !== undefined && item.count > 0
        ? h(Badge, {
            count: item.count,
            size: "small",
            color: item.badgeColor,
            className: "ve-menu-badge",
          })
        : null,
    );

  const drawerMenuItems: MenuProps["items"] = [
    {
      type: "group",
      label: "Bước 1 · Nhập đề",
      children: navItems
        .filter((item) => item.group === "author")
        .map((item) => ({
          key: item.id,
          role: "none",
          label: renderNavButton(item, "ve-menu-btn"),
        })),
    },
    {
      type: "group",
      label: "Các bước tiếp theo",
      children: navItems
        .filter((item) => item.group === "run")
        .map((item) => ({
          key: item.id,
          role: "none",
          label: renderNavButton(item, "ve-menu-btn"),
        })),
    },
  ];

  const topNav = h(
    "nav",
    { className: "ve-top-nav", "aria-label": "Điều hướng chính" },
    navItems.map((item) =>
      h(
        "span",
        { key: item.id, className: "ve-top-nav-slot" },
        renderNavButton(item, `ve-top-nav-btn${activeTab === item.id ? " is-active" : ""}`),
      ),
    ),
  );

  const drawerNavMenu = h(
    "nav",
    { className: "ve-nav", "aria-label": "Điều hướng chính" },
    h(Menu, {
      mode: "inline",
      role: "presentation",
      selectedKeys: [activeTab],
      items: drawerMenuItems,
      className: "ve-menu",
    }),
  );

  return h(
    ConfigProvider,
    { locale: viVN, theme: vietExamTheme },
    h(
      Layout,
      { className: "ve-layout" },
      h("a", { href: "#main-content", className: "skip-link" }, "Chuyển tới nội dung chính"),
      h(
        Layout.Header,
        { className: "ve-header" },
        h(
          "div",
          { className: "ve-header-inner" },
          h(
            "div",
            { className: "ve-header-left" },
            isMobile
              ? h(
                  Button,
                  {
                    type: "text",
                    className: "ve-mobile-menu-btn",
                    "aria-label": "Mở menu điều hướng",
                    "aria-expanded": drawerOpen,
                    onClick: () => setDrawerOpen(true),
                  },
                  "☰",
                )
              : null,
            h(
              "div",
              { className: "brand ve-brand" },
              h("span", { className: "brand-mark ve-brand-mark", "aria-hidden": "true" }, "V"),
              h("p", { className: "brand-title ve-brand-title" }, "VietExam"),
            ),
            !isMobile ? topNav : null,
          ),
          h(
            Tag,
            {
              color: isOnline ? "success" : "warning",
              role: "status",
              className: `ve-status-tag${isOnline ? " is-online" : " is-offline"}`,
            },
            isOnline ? "● Sẵn sàng offline" : "● Đang ngoại tuyến",
          ),
        ),
      ),

      isMobile
        ? h(
            Drawer,
            {
              title: "VietExam",
              placement: "left",
              open: drawerOpen,
              onClose: () => setDrawerOpen(false),
              width: 272,
              styles: { body: { padding: "8px 0" } },
            },
            drawerNavMenu,
          )
        : null,

      h(
        Layout.Content,
        { id: "main-content", className: "main-content ve-main-content" },
        h(
          "div",
          { className: "ve-steps-card", "data-testid": "workflow-steps" },
          isMobile
            ? h(
                "div",
                { className: "ve-steps-mobile-meta" },
                h("span", { className: "ve-steps-mobile-label" }, `Bước ${currentStepIndex + 1}/4`),
                h("span", { className: "ve-steps-mobile-title" }, stepItems[currentStepIndex]?.title ?? ""),
              )
            : null,
          h(
            "ol",
            { className: `ve-steps${isMobile ? " is-mobile" : ""}`, "aria-label": "Quy trình làm việc" },
            stepItems.map((item, idx) =>
              h(
                "li",
                {
                  key: item.title,
                  className: `ve-step is-${item.status}`,
                },
                h(
                  "button",
                  {
                    type: "button",
                    className: "ve-step-btn",
                    "aria-current": currentStepIndex === idx ? "step" : undefined,
                    "aria-label": `${item.title}: ${item.content}`,
                    onClick: () => handleStepChange(idx),
                  },
                  h(
                    "span",
                    { className: "ve-step-icon", "aria-hidden": "true" },
                    item.status === "finish" ? "✓" : item.status === "error" ? "!" : String(idx + 1),
                  ),
                  !isMobile
                    ? h(
                        "span",
                        { className: "ve-step-text" },
                        h("span", { className: "ve-step-title" }, item.title),
                        h("span", { className: "ve-step-content" }, item.content),
                      )
                    : null,
                ),
                idx < stepItems.length - 1
                  ? h("span", {
                      className: `ve-step-rail${item.status === "finish" ? " is-done" : ""}`,
                      "aria-hidden": "true",
                    })
                  : null,
              ),
            ),
          ),
        ),
        oldSessionCount > 0
          ? h(
              "div",
              { className: "ve-retention-alert", "data-testid": "retention-180-banner" },
              h(Alert, {
                type: "warning",
                showIcon: true,
                title: `Có ${oldSessionCount} phiên thi lưu trên máy lâu hơn ${TEACHER_RETENTION_DAYS} ngày. Nên xuất báo cáo (nếu cần) rồi xóa dữ liệu lớp.`,
                action:
                  activeTab !== "live"
                    ? h(
                        Button,
                        { size: "small", onClick: () => handleSelectTab("live") },
                        "Quản lý dữ liệu lớp",
                      )
                    : null,
              }),
            )
          : null,
        activeTab === "import"
          ? h(ImportView, {
              importing,
              hasExistingQuestions: questions.length > 0,
              importMode,
              onImportModeChange: setImportMode,
              lastImport,
              lastWarnings: warnings,
              errorMessage: globalError,
              onImportSample: handleImportSample,
              onImportFile: handleImportFile,
              onGoToWarnings: () => handleSelectTab("warnings"),
              onGoToBank: () => handleSelectTab("bank"),
            })
          : null,
        activeTab === "warnings"
          ? h(WarningsView, {
              warnings,
              onGoToImport: () => handleSelectTab("import"),
            })
          : null,
        activeTab === "bank"
          ? h(BankView, {
              loading,
              questions,
              onToggleKeepOrder: handleToggleKeepOrder,
              onDeleteQuestion: handleDeleteQuestion,
              onClearBank: handleClearBank,
              onGoToImport: () => handleSelectTab("import"),
              onGoToDuplicates: () => handleSelectTab("duplicates"),
              onGoToMix: () => handleSelectTab("mix"),
            })
          : null,
        activeTab === "duplicates"
          ? h(DuplicatesView, {
              questions,
              decisions: duplicateDecisions,
              onDecisionChange: handleDecisionChange,
              onDeleteQuestion: handleDeleteQuestion,
              onGoToImport: () => handleSelectTab("import"),
            })
          : null,
        activeTab === "mix"
          ? h(MixView, {
              questions,
              media,
              config: mixConfig,
              result: mixResult,
              onResultChange: setMixResult,
              onConfigChange: persistMixConfig,
              onGoToImport: () => handleSelectTab("import"),
            })
          : null,
        activeTab === "live"
          ? h(LiveView, {
              questions,
              mixResult,
              onGoToImport: () => handleSelectTab("import"),
            })
          : null,
        activeTab === "report"
          ? h(ReportView, {
              questions,
              mixResult,
              paperImport,
              onPaperImportChange: setPaperImport,
              onGoToImport: () => handleSelectTab("import"),
            })
          : null,
      ),

      h(
        Layout.Footer,
        { className: "footer ve-footer" },
        h(
          "div",
          { className: "footer-inner ve-footer-inner" },
          h("span", null, "VietExam · Dữ liệu lưu trên máy bạn."),
          h("span", null, "Hoạt động ngoại tuyến sau lần mở đầu tiên."),
        ),
      ),
    ),
  );
}
