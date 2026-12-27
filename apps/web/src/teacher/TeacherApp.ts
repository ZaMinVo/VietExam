import { Suspense, createElement as h, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, ConfigProvider, Drawer, Grid, Layout, Menu } from "antd";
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
  DEFAULT_BANK_ID,
  clearBank,
  createBank,
  deleteBank,
  deleteExam,
  deleteQuestion,
  listBanks,
  loadAllMedia,
  loadAllQuestions,
  loadDuplicateDecisions,
  clearAllOmrClassData,
  countAllOmrClassData,
  loadExams,
  loadLastImportMeta,
  loadLiveSessions,
  loadMixConfig,
  loadOmrExamId,
  loadOmrRoster,
  loadOmrScans,
  loadWarnings,
  mergeMedia,
  replaceMedia,
  replaceQuestions,
  replaceWarnings,
  saveDuplicateDecisions,
  saveExam,
  saveLastImportMeta,
  saveMixConfig,
  saveOmrExamId,
  saveOmrRoster,
  saveOmrScans,
  saveQuestion,
  saveQuestions,
  updateBank,
  type Bank,
  type BankDetails,
  type DuplicateDecisionsMap,
  type LastImportMeta,
  type StoredExam,
  type StoredLiveSession,
  type StoredWarning,
} from "./storage";
import { mergeImported } from "./mergeImport";
import { findOldTeacherSessions, TEACHER_RETENTION_DAYS } from "./retention";
import { BankSwitcherBar } from "./bank/BankSwitcherBar";
const BackupModal = lazy(() =>
  import("./bank/BackupModal").then((mod) => ({ default: mod.BackupModal })),
);
const ScanView = lazy(() =>
  import("./omr/ScanView").then((mod) => ({ default: mod.ScanView })),
);
import type { SavePhoneItemResult, ScannedItem } from "./omr/ScanView";
import { usePhoneScanSession } from "./omr/usePhoneScanSession";
import type { ImageLike } from "@vietexam/core/omr/types";
import { BankView } from "./components/BankView";
import { DuplicatesView } from "./components/DuplicatesView";
import { ImportView } from "./components/ImportView";
import { MixView, type MatrixDraw } from "./components/MixView";
import { WarningsView } from "./components/WarningsView";
import { LiveView } from "./live/LiveView";
import { ReportView, type PaperImport } from "./report/ReportView";
import { renderIcon, type IconName } from "./icons";
import { vietExamTheme } from "./theme";

type TabId = "import" | "warnings" | "bank" | "duplicates" | "mix" | "live" | "scan" | "report";
type SectionId = "bank" | "mix" | "online" | "paper";

const DEFAULT_MIX_CONFIG: MixConfig = {
  variant_count: 2,
  seed: "gk1-vatly-12",
  question_ids: [],
  locked_tail: [],
  shuffle_options: true,
  balance_topics: true,
};

const ACTIVE_BANK_STORAGE_KEY = "vietexam-active-bank-id";
const BACKUP_REMINDER_KEY = "vietexam-backup-reminder-dismissed";

export function TeacherApp() {
  const [activeTab, setActiveTab] = useState<TabId>("import");
  const [reportSource, setReportSource] = useState<"live" | "paper">("live");
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [activeBankId, setActiveBankId] = useState<string>(() => {
    try {
      return window.localStorage.getItem(ACTIVE_BANK_STORAGE_KEY) || DEFAULT_BANK_ID;
    } catch {
      return DEFAULT_BANK_ID;
    }
  });
  const [exams, setExams] = useState<StoredExam[]>([]);
  const [backupOpen, setBackupOpen] = useState(false);
  const [showBackupReminder, setShowBackupReminder] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(BACKUP_REMINDER_KEY) !== "1";
    } catch {
      return true;
    }
  });
  const [questions, setQuestions] = useState<Question[]>([]);
  const [media, setMedia] = useState<Record<string, Uint8Array>>({});
  const [warnings, setWarnings] = useState<StoredWarning[]>([]);
  const [duplicateDecisions, setDuplicateDecisions] = useState<DuplicateDecisionsMap>({});
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [mixResult, setMixResult] = useState<MixResult | null>(null);
  const [lastImport, setLastImport] = useState<LastImportMeta | null>(null);
  const [mixConfig, setMixConfig] = useState<MixConfig>(DEFAULT_MIX_CONFIG);
  const [matrixDraw, setMatrixDraw] = useState<MatrixDraw | null>(null);
  const [paperImport, setPaperImport] = useState<PaperImport | null>(null);
  const [omrItems, setOmrItems] = useState<ScannedItem[]>([]);
  const [omrRosterText, setOmrRosterText] = useState("");
  const [omrExamId, setOmrExamId] = useState("");
  const activeBankIdRef = useRef(activeBankId);
  const omrCacheRef = useRef<Map<string, ScannedItem[]>>(new Map());
  const omrQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const omrEpochRef = useRef(0);
  const phoneScanReceiveRef = useRef<
    | ((
        targetBankId: string,
        fileName: string,
        image: ImageLike,
        thumbnailUrl: string,
        expectedEpoch: number,
        phoneKey: string,
      ) => Promise<SavePhoneItemResult>)
    | null
  >(null);
  const deletedBanksRef = useRef<Set<string>>(new Set());
  const [globalError, setGlobalError] = useState<string | null>(null);

  useEffect(() => {
    activeBankIdRef.current = activeBankId;
  }, [activeBankId]);
  const [oldSessionCount, setOldSessionCount] = useState(0);
  const [liveSessionCount, setLiveSessionCount] = useState(0);
  const [omrClassCounts, setOmrClassCounts] = useState<{ scanCount: number; rosterBankCount: number }>({
    scanCount: 0,
    rosterBankCount: 0,
  });
  const [confirmClearOmrClass, setConfirmClearOmrClass] = useState(false);
  const [omrClassNotice, setOmrClassNotice] = useState<string | null>(null);
  const [omrClassError, setOmrClassError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const screens = Grid.useBreakpoint();
  const isMobile = screens.md === false;
  const isStepsInHeader = !isMobile && screens.lg !== false;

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

  const loadBankData = useCallback(async (bankId: string) => {
    const readEpoch = omrEpochRef.current;
    const [
      loadedQuestions,
      loadedWarnings,
      loadedDecisions,
      loadedMeta,
      loadedConfig,
      loadedExams,
      loadedOmrScans,
      loadedOmrRoster,
      loadedOmrExamId,
    ] = await Promise.all([
      loadAllQuestions(bankId),
      loadWarnings(bankId),
      loadDuplicateDecisions(bankId),
      loadLastImportMeta(bankId),
      loadMixConfig(bankId),
      loadExams(bankId),
      loadOmrScans<ScannedItem>(bankId),
      loadOmrRoster(bankId),
      loadOmrExamId(bankId),
    ]);
    const omrStillValid = readEpoch === omrEpochRef.current;
    // Đọc từ bộ nhớ đệm nếu có đợt quét nền đang ghi dở cho kho này.
    const resolvedScans = omrStillValid ? (omrCacheRef.current.get(bankId) ?? loadedOmrScans) : [];
    if (omrStillValid) {
      omrCacheRef.current.set(bankId, resolvedScans);
    }
    if (activeBankIdRef.current !== bankId) return;
    setQuestions(loadedQuestions);
    setWarnings(loadedWarnings);
    setDuplicateDecisions(loadedDecisions);
    setLastImport(loadedMeta);
    setExams(loadedExams);
    if (omrStillValid) {
      setOmrItems(resolvedScans);
      setOmrRosterText(loadedOmrRoster);
    }
    setOmrExamId(loadedOmrExamId);
    setMixResult(null);
    setPaperImport(null);
    if (loadedConfig) {
      const validIds = new Set(loadedQuestions.map((q) => q.id));
      setMixConfig({
        ...loadedConfig,
        question_ids: loadedConfig.question_ids.filter((id) => validIds.has(id)),
        locked_tail: loadedConfig.locked_tail.filter((id) => validIds.has(id)),
      });
    } else {
      setMixConfig({
        ...DEFAULT_MIX_CONFIG,
        question_ids: loadedQuestions.map((q) => q.id),
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const [loadedBanks, loadedMedia, loadedSessions, loadedOmrCounts] = await Promise.all([
          listBanks(),
          loadAllMedia(),
          loadLiveSessions(),
          countAllOmrClassData(),
        ]);
        if (cancelled) return;
        const visibleBanks = loadedBanks.filter((b) => !b.archived);
        setBanks(visibleBanks);
        setMedia(loadedMedia);
        setLiveSessionCount(loadedSessions.length);
        setOldSessionCount(findOldTeacherSessions(loadedSessions).length);
        setOmrClassCounts(loadedOmrCounts);

        const resolvedBankId = visibleBanks.some((b) => b.id === activeBankId)
          ? activeBankId
          : (visibleBanks[0]?.id ?? DEFAULT_BANK_ID);
        setActiveBankId(resolvedBankId);
        await loadBankData(resolvedBankId);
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

  const handleSelectBank = useCallback(
    (bankId: string) => {
      activeBankIdRef.current = bankId;
      setActiveBankId(bankId);
      try {
        window.localStorage.setItem(ACTIVE_BANK_STORAGE_KEY, bankId);
      } catch {
        // Bỏ qua nếu localStorage bị chặn.
      }
      setLoading(true);
      setGlobalError(null);
      void loadBankData(bankId)
        .catch((err) => setGlobalError(err instanceof Error ? err.message : "Không thể chuyển kho."))
        .finally(() => setLoading(false));
    },
    [loadBankData],
  );

  const handleCreateBank = useCallback(
    async (details: BankDetails) => {
      const created = await createBank(details);
      const loaded = (await listBanks()).filter((b) => !b.archived);
      setBanks(loaded);
      handleSelectBank(created.id);
    },
    [handleSelectBank],
  );

  const handleRenameBank = useCallback(async (bankId: string, details: BankDetails) => {
    await updateBank(bankId, details);
    const loaded = (await listBanks()).filter((b) => !b.archived);
    setBanks(loaded);
  }, []);

  const handleDeleteBank = useCallback(
    async (bankId: string) => {
      deletedBanksRef.current.add(bankId);
      omrCacheRef.current.delete(bankId);
      omrQueueRef.current.delete(bankId);
      await deleteBank(bankId);
      const loaded = (await listBanks()).filter((b) => !b.archived);
      setBanks(loaded);
      handleSelectBank(DEFAULT_BANK_ID);
    },
    [handleSelectBank],
  );

  const handleRestored = useCallback(async () => {
    const pendingWrites = Array.from(omrQueueRef.current.values());
    if (pendingWrites.length > 0) {
      await Promise.allSettled(pendingWrites);
    }
    omrCacheRef.current.clear();
    omrQueueRef.current.clear();
    const [loadedBanks, loadedMedia, loadedSessions, loadedOmrCounts] = await Promise.all([
      listBanks(),
      loadAllMedia(),
      loadLiveSessions(),
      countAllOmrClassData(),
    ]);
    const visibleBanks = loadedBanks.filter((b) => !b.archived);
    setBanks(visibleBanks);
    setMedia(loadedMedia);
    setLiveSessionCount(loadedSessions.length);
    setOldSessionCount(findOldTeacherSessions(loadedSessions).length);
    setOmrClassCounts(loadedOmrCounts);
    const nextId = visibleBanks.some((b) => b.id === activeBankId) ? activeBankId : DEFAULT_BANK_ID;
    setActiveBankId(nextId);
    await loadBankData(nextId);
  }, [activeBankId, loadBankData]);

  const handleSaveExam = useCallback(
    async (exam: StoredExam) => {
      await saveExam(exam);
      setExams(await loadExams(activeBankId));
    },
    [activeBankId],
  );

  const handleDeleteExam = useCallback(
    async (examId: string) => {
      await deleteExam(examId);
      setExams(await loadExams(activeBankId));
    },
    [activeBankId],
  );

  const dismissBackupReminder = useCallback(() => {
    setShowBackupReminder(false);
    try {
      window.localStorage.setItem(BACKUP_REMINDER_KEY, "1");
    } catch {
      // Bỏ qua nếu localStorage bị chặn.
    }
  }, []);

  const getOmrEpoch = useCallback(() => omrEpochRef.current, []);

  const handleOmrItemsChange = useCallback(
    (
      targetBankId: string,
      updater: ScannedItem[] | ((prev: ScannedItem[]) => ScannedItem[]),
      expectedEpoch?: number,
    ): boolean => {
      if (deletedBanksRef.current.has(targetBankId)) return false;
      if (expectedEpoch !== undefined && expectedEpoch !== omrEpochRef.current) return false;
      const writeEpoch = omrEpochRef.current;
      const prevWrite = omrQueueRef.current.get(targetBankId) ?? Promise.resolve();
      const queued = prevWrite
        .then(async () => {
          if (deletedBanksRef.current.has(targetBankId) || writeEpoch !== omrEpochRef.current) {
            return;
          }
          // Một nguồn sự thật duy nhất mỗi kho: mọi lượt ghi (điện thoại và thao tác tay)
          // đều đọc danh sách đã lưu mới nhất BÊN TRONG hàng đợi rồi mới áp dụng updater.
          const base = omrCacheRef.current.get(targetBankId) ?? (await loadOmrScans<ScannedItem>(targetBankId));
          if (deletedBanksRef.current.has(targetBankId) || writeEpoch !== omrEpochRef.current) {
            return;
          }
          const toSave = typeof updater === "function" ? updater(base) : updater;
          const saved = await saveOmrScans(toSave, targetBankId);
          if (writeEpoch !== omrEpochRef.current) {
            return;
          }
          if (!saved) {
            deletedBanksRef.current.add(targetBankId);
            omrCacheRef.current.delete(targetBankId);
            return;
          }
          omrCacheRef.current.set(targetBankId, toSave);
          if (toSave.length > 0) {
            setOmrClassNotice(null);
            setOmrClassError(null);
          }
          if (targetBankId === activeBankIdRef.current) {
            setOmrItems(toSave);
          }
          const updatedCounts = await countAllOmrClassData().catch(() => null);
          if (updatedCounts && writeEpoch === omrEpochRef.current) {
            setOmrClassCounts(updatedCounts);
          }
        })
        .catch((err) => {
          // Không động tới bộ đệm hay UI vì lượt này chưa ghi thành công;
          // nhờ vậy mọi phiếu mà lượt khác vừa lưu vẫn còn nguyên.
          if (writeEpoch === omrEpochRef.current) {
            console.error("Failed to save OMR scans:", err);
            setOmrClassError("Không thể lưu thay đổi phiếu trên máy. Vui lòng thử lại.");
          }
        });
      omrQueueRef.current.set(targetBankId, queued);
      return true;
    },
    [],
  );

  // Ghi từng phiếu điện thoại với Promise riêng: resolve khi chính phiếu đó đã vào IndexedDB,
  // reject nếu ghi lỗi. Không dùng cờ chung của kho và không hoàn nguyên các phiếu đã lưu khác.
  const saveOmrPhoneItem = useCallback(
    (targetBankId: string, item: ScannedItem, expectedEpoch: number): Promise<SavePhoneItemResult> => {
      if (deletedBanksRef.current.has(targetBankId) || expectedEpoch !== omrEpochRef.current) {
        return Promise.resolve("stale");
      }
      const prevWrite = omrQueueRef.current.get(targetBankId) ?? Promise.resolve();
      const itemPromise = prevWrite.then(async (): Promise<SavePhoneItemResult> => {
        if (deletedBanksRef.current.has(targetBankId) || expectedEpoch !== omrEpochRef.current) {
          return "stale";
        }
        const base = omrCacheRef.current.get(targetBankId) ?? (await loadOmrScans<ScannedItem>(targetBankId));
        if (deletedBanksRef.current.has(targetBankId) || expectedEpoch !== omrEpochRef.current) {
          return "stale";
        }
        if (item.phoneKey && base.some((existing) => existing.phoneKey === item.phoneKey)) {
          return "duplicate";
        }
        const toSave = [item, ...base];
        const saved = await saveOmrScans(toSave, targetBankId);
        if (expectedEpoch !== omrEpochRef.current) {
          return "stale";
        }
        if (!saved) {
          deletedBanksRef.current.add(targetBankId);
          omrCacheRef.current.delete(targetBankId);
          return "stale";
        }
        omrCacheRef.current.set(targetBankId, toSave);
        setOmrClassNotice(null);
        setOmrClassError(null);
        if (targetBankId === activeBankIdRef.current) {
          setOmrItems(toSave);
        }
        const updatedCounts = await countAllOmrClassData().catch(() => null);
        if (updatedCounts && expectedEpoch === omrEpochRef.current) {
          setOmrClassCounts(updatedCounts);
        }
        return "saved";
      });
      omrQueueRef.current.set(
        targetBankId,
        itemPromise.then(
          () => undefined,
          () => undefined,
        ),
      );
      return itemPromise;
    },
    [],
  );

  const isOmrBankDeleted = useCallback((bankId: string) => deletedBanksRef.current.has(bankId), []);

  const phoneScan = usePhoneScanSession({
    isBankDeleted: isOmrBankDeleted,
    getOmrEpoch,
    onSavePhoneItem: saveOmrPhoneItem,
    receiveHandlerRef: phoneScanReceiveRef,
  });

  const handleOmrRosterChange = useCallback(
    (text: string) => {
      const writeEpoch = omrEpochRef.current;
      if (text.trim().length > 0) {
        setOmrClassNotice(null);
        setOmrClassError(null);
      }
      setOmrRosterText(text);
      void saveOmrRoster(text, activeBankIdRef.current)
        .then(() => countAllOmrClassData())
        .then((counts) => {
          if (writeEpoch === omrEpochRef.current) {
            setOmrClassCounts(counts);
          }
        })
        .catch(() => {});
    },
    [],
  );

  const handleClassDataCleared = useCallback(async () => {
    // Tăng thế hệ ngay lập tức để mọi lượt đọc/lưu OMR bắt đầu trước đó bị hủy/bỏ kết quả.
    const clearEpoch = ++omrEpochRef.current;
    // Dừng SSE và xóa khóa/token phiên trên máy trước (không chờ mạng).
    const sessionToClose = await phoneScan.closeLocalOnly();
    const pendingWrites = Array.from(omrQueueRef.current.values());
    setConfirmClearOmrClass(false);
    setOmrClassNotice(null);
    setOmrClassError(null);
    if (pendingWrites.length > 0) {
      await Promise.allSettled(pendingWrites);
    }
    try {
      await clearAllOmrClassData();
    } catch (err) {
      // Khóa trên máy đã bị xóa nên vẫn đóng phiên trên relay ở nền (có thời hạn).
      if (sessionToClose) {
        phoneScan.closeRemoteInBackground(sessionToClose);
      }
      const bankId = activeBankIdRef.current;
      const [dbItems, dbRoster, omr, sessions] = await Promise.all([
        loadOmrScans<ScannedItem>(bankId).catch(() => omrCacheRef.current.get(bankId) ?? []),
        loadOmrRoster(bankId).catch(() => ""),
        countAllOmrClassData().catch(() => ({ scanCount: 0, rosterBankCount: 0 })),
        loadLiveSessions().catch(() => []),
      ]);
      if (clearEpoch === omrEpochRef.current) {
        omrCacheRef.current.set(bankId, dbItems);
        setOmrItems(dbItems);
        setOmrRosterText(dbRoster);
        setOmrClassCounts(omr);
        setLiveSessionCount(sessions.length);
        setOldSessionCount(findOldTeacherSessions(sessions).length);
        setOmrClassNotice(null);
        console.error("Failed to clear class data:", err);
        setOmrClassError("Không thể xóa dữ liệu lớp trên máy. Vui lòng thử lại.");
      }
      throw err;
    }
    if (clearEpoch !== omrEpochRef.current) return;
    omrCacheRef.current.clear();
    setOmrItems([]);
    setOmrRosterText("");
    setPaperImport(null);
    const [sessions, omr] = await Promise.all([loadLiveSessions(), countAllOmrClassData()]);
    if (clearEpoch !== omrEpochRef.current) return;
    setLiveSessionCount(sessions.length);
    setOldSessionCount(findOldTeacherSessions(sessions).length);
    setOmrClassCounts(omr);
    // Đóng phiên trên relay ở nền (có thời hạn), lỗi mạng không chặn việc xóa.
    if (sessionToClose) {
      phoneScan.closeRemoteInBackground(sessionToClose);
    }
  }, [phoneScan.closeLocalOnly, phoneScan.closeRemoteInBackground]);

  const handleLiveSessionsChange = useCallback((sessions: StoredLiveSession[]) => {
    setLiveSessionCount(sessions.length);
    setOldSessionCount(findOldTeacherSessions(sessions).length);
  }, []);

  const handleOmrExamIdChange = useCallback(
    (examId: string) => {
      setOmrExamId(examId);
      void saveOmrExamId(examId, activeBankIdRef.current).catch(() => {});
    },
    [],
  );

  const persistMixConfig = useCallback(
    (next: MixConfig) => {
      setMixConfig(next);
      void saveMixConfig(next, activeBankId).catch((err) => {
        setGlobalError(err instanceof Error ? `Không thể lưu cấu hình trộn: ${err.message}` : "Không thể lưu cấu hình trộn.");
      });
    },
    [activeBankId],
  );

  const applyImportResult = useCallback(
    async (fileName: string, bytes: Uint8Array, isDocx: boolean) => {
      setImporting(true);
      setGlobalError(null);
      try {
        const docxResult = isDocx ? await importDocxInWorker(bytes, fileName) : null;
        const result = docxResult ?? importCsv(bytes, fileName);
        const incomingMedia: Record<string, Uint8Array> = docxResult ? docxResult.media : {};
        const hasErrorSeverity = result.warnings.some((w) => w.severity === "error");
        const storedWarnings = await replaceWarnings(result.warnings, fileName, activeBankId);
        setWarnings(storedWarnings);

        if (hasErrorSeverity) {
          const meta: LastImportMeta = {
            fileName,
            importedAt: new Date().toISOString(),
            questionCount: 0,
            warningCount: result.warnings.length,
            rejected: true,
          };
          await saveLastImportMeta(meta, activeBankId);
          setLastImport(meta);
          return;
        }

        if (result.questions.length > 0) {
          const shouldMerge = questions.length > 0 && importMode === "merge";
          if (shouldMerge) {
            const { merged, saved, addedCount } = mergeImported(questions, result.questions);
            await saveQuestions(saved, activeBankId);
            await mergeMedia(incomingMedia);
            setQuestions(merged);
            setMedia((prev) => ({ ...prev, ...incomingMedia }));
            const nextIds = Array.from(new Set([...mixConfig.question_ids, ...result.questions.map((q) => q.id)]));
            const nextConfig: MixConfig = { ...mixConfig, question_ids: nextIds };
            await saveMixConfig(nextConfig, activeBankId);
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
            await saveLastImportMeta(meta, activeBankId);
            setLastImport(meta);
            return;
          }

          await replaceQuestions(result.questions, activeBankId);
          await replaceMedia(incomingMedia);
          await saveDuplicateDecisions({}, activeBankId);
          setQuestions(result.questions);
          setMedia(incomingMedia);
          setDuplicateDecisions({});
          setMixResult(null);
          const nextConfig: MixConfig = {
            ...mixConfig,
            question_ids: result.questions.map((q) => q.id),
            locked_tail: [],
          };
          await saveMixConfig(nextConfig, activeBankId);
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
        await saveLastImportMeta(meta, activeBankId);
        setLastImport(meta);
      } catch (err) {
        setGlobalError(err instanceof Error ? `Lỗi khi nhập tệp: ${err.message}` : "Lỗi khi nhập tệp.");
      } finally {
        setImporting(false);
      }
    },
    [activeBankId, importMode, mixConfig, questions],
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
      await saveQuestion(updated, activeBankId);
      setQuestions((prev) => prev.map((q) => (q.id === id ? updated : q)));
    },
    [activeBankId, questions],
  );

  const handleDeleteQuestion = useCallback(
    async (id: QuestionId) => {
      await deleteQuestion(id, activeBankId);
      setQuestions((prev) => prev.filter((q) => q.id !== id));
      persistMixConfig({
        ...mixConfig,
        question_ids: mixConfig.question_ids.filter((item) => item !== id),
        locked_tail: mixConfig.locked_tail.filter((item) => item !== id),
      });
    },
    [activeBankId, mixConfig, persistMixConfig],
  );

  const handleDecisionChange = useCallback(
    async (key: string, decision: DuplicatePair["decision"]) => {
      const next = { ...duplicateDecisions, [key]: decision };
      await saveDuplicateDecisions(next, activeBankId);
      setDuplicateDecisions(next);
    },
    [activeBankId, duplicateDecisions],
  );

  const handleClearBank = useCallback(async () => {
    await clearBank(activeBankId);
    setQuestions([]);
    setWarnings([]);
    setDuplicateDecisions({});
    setMixResult(null);
    setLastImport(null);
    setPaperImport(null);
    setMixConfig(DEFAULT_MIX_CONFIG);
  }, [activeBankId]);

  const hasErrorWarnings = useMemo(
    () => warnings.some((w) => w.severity === "error"),
    [warnings],
  );

  const navItems: {
    key: string;
    tab: TabId;
    label: string;
    count?: number;
    isWarning?: boolean;
    section: SectionId;
    reportSource?: "live" | "paper";
  }[] = [
    { key: "bank", tab: "bank", label: "Kho câu hỏi", count: questions.length, section: "bank" },
    { key: "import", tab: "import", label: "Tải đề lên", section: "bank" },
    {
      key: "warnings",
      tab: "warnings",
      label: "Cần xem lại",
      count: warnings.length,
      isWarning: warnings.length > 0,
      section: "bank",
    },
    { key: "duplicates", tab: "duplicates", label: "Câu bị trùng", section: "bank" },
    { key: "mix", tab: "mix", label: "Trộn đề", section: "mix" },
    { key: "live", tab: "live", label: "Mở phiên (QR)", section: "online" },
    {
      key: "report-live",
      tab: "report",
      label: "Báo cáo phiên online",
      section: "online",
      reportSource: "live",
    },
    { key: "scan", tab: "scan", label: "In & chấm phiếu", section: "paper" },
    {
      key: "report-paper",
      tab: "report",
      label: "Báo cáo bài giấy",
      section: "paper",
      reportSource: "paper",
    },
  ];

  const handleSelectTab = useCallback((id: TabId) => {
    setActiveTab(id);
    setDrawerOpen(false);
  }, []);

  const handleSelectNavItem = useCallback(
    (item: (typeof navItems)[number]) => {
      if (item.reportSource) {
        setReportSource(item.reportSource);
      }
      handleSelectTab(item.tab);
    },
    [handleSelectTab],
  );

  const activeSection: SectionId = useMemo(() => {
    if (activeTab === "mix") return "mix";
    if (activeTab === "live") return "online";
    if (activeTab === "scan") return "paper";
    if (activeTab === "report") return reportSource === "paper" ? "paper" : "online";
    return "bank";
  }, [activeTab, reportSource]);

  const activeNavKey = useMemo(() => {
    if (activeTab === "report") {
      return reportSource === "paper" ? "report-paper" : "report-live";
    }
    return activeTab;
  }, [activeTab, reportSource]);

  const handleSectionChange = useCallback(
    (section: SectionId) => {
      if (section === "bank") {
        handleSelectTab(questions.length > 0 ? "bank" : "import");
      } else if (section === "mix") {
        handleSelectTab("mix");
      } else if (section === "online") {
        handleSelectTab("live");
      } else if (section === "paper") {
        handleSelectTab("scan");
      }
    },
    [handleSelectTab, questions.length],
  );

  const paperStudentCount = useMemo(() => {
    if (!paperImport) return 0;
    return new Set(paperImport.events.map((ev) => ev.attempt_id)).size;
  }, [paperImport]);

  const sectionItems: {
    id: SectionId;
    title: string;
    shortTitle: string;
    content: string;
    icon: IconName;
    status: "finish" | "process" | "wait" | "error";
  }[] = [
    {
      id: "bank",
      title: "Kho đề",
      shortTitle: "Kho đề",
      content:
        questions.length > 0
          ? warnings.length > 0
            ? `Đã nạp ${questions.length} câu, còn ${warnings.length} cảnh báo khi tải đề`
            : `Đã kiểm tra đủ ${questions.length} câu`
          : "Chưa tải đề lên",
      icon: "upload",
      status:
        activeTab === "warnings" && hasErrorWarnings
          ? "error"
          : activeSection === "bank"
            ? "process"
            : questions.length > 0 && warnings.length === 0
              ? "finish"
              : "wait",
    },
    {
      id: "mix",
      title: "Tạo đề",
      shortTitle: "Tạo đề",
      content: mixResult
        ? `Đã tạo ${mixResult.variants.length} mã đề`
        : questions.length > 0 && warnings.length > 0
          ? "Xong Kho đề là trộn được"
          : "Chưa trộn đề",
      icon: "shuffle",
      status: activeSection === "mix" ? "process" : mixResult ? "finish" : "wait",
    },
    {
      id: "online",
      title: "Thi online",
      shortTitle: "Thi online",
      content: liveSessionCount > 0 ? `Đã mở ${liveSessionCount} ca thi` : "Chưa có ca thi",
      icon: "timer",
      status: activeSection === "online" ? "process" : liveSessionCount > 0 ? "finish" : "wait",
    },
    {
      id: "paper",
      title: "Thi giấy",
      shortTitle: "Thi giấy",
      content:
        paperStudentCount > 0
          ? `Đã thu ${paperStudentCount} bài giấy`
          : omrClassCounts.scanCount > 0
            ? `Đã quét ${omrClassCounts.scanCount} phiếu`
            : "Chưa có bài giấy",
      icon: "print",
      status:
        activeSection === "paper"
          ? "process"
          : paperStudentCount > 0 || omrClassCounts.scanCount > 0
            ? "finish"
            : "wait",
    },
  ];

  const activeSectionLabel =
    sectionItems.find((item) => item.id === activeSection)?.title ?? "Kho đề";

  // Sub-nav trên header CHỈ hiện các tab con của mục đang mở.
  const activeSectionNavItems = useMemo(
    () => navItems.filter((item) => item.section === activeSection),
    [activeSection, navItems],
  );

  const renderNavButton = (item: (typeof navItems)[number], className: string) =>
    h(
      "button",
      {
        type: "button",
        className,
        "aria-current": activeNavKey === item.key ? "page" : undefined,
        onClick: () => handleSelectNavItem(item),
      },
      h(
        "span",
        { className: "ve-menu-label" },
        item.count !== undefined && item.count > 0 && item.tab === "warnings"
          ? `${item.label} (${item.count})`
          : item.label,
      ),
    );

  const drawerMenuItems: MenuProps["items"] = sectionItems.map((section) => ({
    type: "group",
    label: section.title,
    children: navItems
      .filter((item) => item.section === section.id)
      .map((item) => ({
        key: item.key,
        role: "none",
        label: renderNavButton(item, "ve-menu-btn"),
      })),
  }));

  const topNav = h(
    "nav",
    { className: "ve-top-nav", "aria-label": `Mục con của ${activeSectionLabel}` },
    activeSectionNavItems.map((item) =>
      h(
        "span",
        { key: item.key, className: "ve-top-nav-slot" },
        renderNavButton(
          item,
          `ve-top-nav-btn${activeNavKey === item.key ? " is-active" : ""}${item.isWarning ? " is-warning" : ""}`,
        ),
      ),
    ),
  );

  const drawerNavMenu = h(
    "nav",
    { className: "ve-nav", "aria-label": "Điều hướng chính" },
    h(Menu, {
      mode: "inline",
      role: "presentation",
      selectedKeys: [activeNavKey],
      items: drawerMenuItems,
      className: "ve-menu",
    }),
  );

  const workflowStepsNav = h(
    "nav",
    {
      className: `ve-steps-strip${isStepsInHeader ? " is-in-header" : ""}`,
      "aria-label": "Mục chính",
      "data-testid": "workflow-steps",
    },
    h(
      "ol",
      { className: `ve-steps${isMobile ? " is-mobile" : ""}` },
      sectionItems.map((item, idx) =>
        h(
          "li",
          {
            key: item.id,
            className: `ve-step is-${item.status}`,
          },
          h(
            "button",
            {
              type: "button",
              className: "ve-step-btn",
              "aria-current": activeSection === item.id ? "page" : undefined,
              "aria-label": `${item.title}: ${item.content}`,
              onClick: () => handleSectionChange(item.id),
            },
            h(
              "span",
              { className: "ve-step-icon", "aria-hidden": "true" },
              item.status === "finish" && activeSection !== item.id
                ? renderIcon("check", { size: isMobile ? 16 : isStepsInHeader ? 15 : 21 })
                : item.status === "error"
                  ? renderIcon("warning", { size: isMobile ? 16 : isStepsInHeader ? 15 : 21 })
                  : renderIcon(item.icon, { size: isMobile ? 17 : isStepsInHeader ? 16 : 22 }),
            ),
            h(
              "span",
              { className: "ve-step-text" },
              h("span", { className: "ve-step-title" }, isMobile ? item.shortTitle : item.title),
              !isMobile
                ? h("span", { className: "ve-step-content", title: item.content }, item.content)
                : null,
            ),
          ),
          idx < sectionItems.length - 1
            ? h("span", {
                className: `ve-step-rail${item.status === "finish" ? " is-done" : activeSection === item.id ? " is-partial" : ""}`,
                "aria-hidden": "true",
              })
            : null,
        ),
      ),
    ),
  );

  const statusText = isOnline
    ? isMobile
      ? "Dùng khi mất mạng"
      : "Dùng được khi mất mạng"
    : "Đang mất mạng";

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
            h(
              "div",
              { className: "brand ve-brand" },
              h("span", { className: "brand-mark ve-brand-mark", "aria-hidden": "true" }, "V"),
              h("p", { className: "brand-title ve-brand-title" }, "VietExam"),
            ),
          ),
          isStepsInHeader ? workflowStepsNav : null,
          h(
            "div",
            { className: "ve-header-status" },
            !isMobile && warnings.length > 0
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "ve-status-inline is-warning",
                    title: `Còn ${warnings.length} cảnh báo khi tải đề`,
                    "aria-label": `Còn ${warnings.length} cảnh báo khi tải đề`,
                    onClick: () => handleSelectTab("warnings"),
                  },
                  h("span", { className: "ve-status-dot", "aria-hidden": "true" }),
                  `${warnings.length} cảnh báo`,
                )
              : null,
            h(
              "span",
              {
                role: "status",
                className: `ve-status-inline${isOnline ? " is-online" : " is-offline"}`,
              },
              h("span", { className: "ve-status-dot", "aria-hidden": "true" }),
              statusText,
            ),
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
                  renderIcon("menu", { size: 21 }),
                )
              : null,
          ),
        ),
      ),

      !isMobile
        ? h("div", { className: "ve-subnav-bar" }, h("div", { className: "ve-subnav-inner" }, topNav))
        : null,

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
        !isStepsInHeader ? workflowStepsNav : null,
        showBackupReminder
          ? h(
              "div",
              {
                role: "status",
                "aria-label": "Gợi ý sao lưu dữ liệu",
                "data-testid": "backup-reminder-banner",
                className: "ve-backup-reminder",
              },
              h(
                "span",
                { className: "ve-backup-reminder-text" },
                "Mẹo an toàn: Hãy sao lưu dữ liệu trước khi nâng cấp trình duyệt hoặc chuyển máy tính.",
              ),
              h(
                "div",
                { style: { display: "flex", alignItems: "center", gap: 8, flexShrink: 0 } },
                h(
                  Button,
                  { size: "small", type: "primary", onClick: () => setBackupOpen(true) },
                  "Sao lưu ngay",
                ),
                h(
                  Button,
                  { size: "small", type: "text", "aria-label": "Đóng gợi ý sao lưu", onClick: dismissBackupReminder },
                  "×",
                ),
              ),
            )
          : null,
        h(BankSwitcherBar, {
          banks,
          activeBankId,
          onSelectBank: handleSelectBank,
          onCreateBank: handleCreateBank,
          onRenameBank: handleRenameBank,
          onDeleteBank: handleDeleteBank,
          onOpenBackup: () => setBackupOpen(true),
        }),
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
              // Đổi kho thì bỏ hết trạng thái tạm của tab (số câu trong ma trận, thông báo).
              key: activeBankId,
              draw: matrixDraw,
              onDrawChange: setMatrixDraw,
              bankId: activeBankId,
              questions,
              media,
              config: mixConfig,
              result: mixResult,
              exams,
              onResultChange: setMixResult,
              onConfigChange: persistMixConfig,
              onSaveExam: handleSaveExam,
              onDeleteExam: handleDeleteExam,
              onGoToImport: () => handleSelectTab("import"),
            })
          : null,
        activeTab === "live"
          ? h(LiveView, {
              questions,
              mixResult,
              onGoToImport: () => handleSelectTab("import"),
              omrScanCount: omrClassCounts.scanCount,
              omrRosterBankCount: omrClassCounts.rosterBankCount,
              onClassDataCleared: handleClassDataCleared,
              onSessionsChange: handleLiveSessionsChange,
            })
          : null,
        activeTab === "scan"
          ? h(
              Suspense,
              { fallback: h("p", { role: "status", style: { padding: "16px 0" } }, "Đang tải màn hình chấm phiếu…") },
              h(ScanView, {
                bankId: activeBankId,
                questions,
                exams,
                items: omrItems,
                onItemsChange: handleOmrItemsChange,
                getOmrEpoch,
                onSavePhoneItem: saveOmrPhoneItem,
                phoneScan,
                phoneScanReceiveRef,
                isBankDeleted: isOmrBankDeleted,
                rosterText: omrRosterText,
                onRosterTextChange: handleOmrRosterChange,
                selectedExamId: omrExamId,
                onSelectedExamIdChange: handleOmrExamIdChange,
                existingPaperImport: paperImport,
                onApplyPaperImport: (next: PaperImport) => {
                  setPaperImport(next);
                  setReportSource("paper");
                  handleSelectTab("report");
                },
                onGoToImport: () => handleSelectTab("import"),
              }),
            )
          : null,
        activeTab === "report"
          ? h(ReportView, {
              questions,
              mixResult,
              exams,
              paperImport,
              onPaperImportChange: setPaperImport,
              onGoToImport: () => handleSelectTab("import"),
              defaultSource: reportSource,
              onSourceChange: setReportSource,
            })
          : null,
        (activeTab === "scan" || activeTab === "report") && omrClassError
          ? h(
              "div",
              {
                className: "banner banner-error",
                role: "alert",
                "data-testid": "class-data-error",
                style: { marginTop: "16px", marginBottom: 0 },
              },
              h("span", null, omrClassError),
              h(
                "button",
                {
                  type: "button",
                  className: "btn btn-sm",
                  "aria-label": "Đóng thông báo lỗi",
                  onClick: () => setOmrClassError(null),
                },
                "×",
              ),
            )
          : null,
        (activeTab === "scan" || activeTab === "report") && omrClassNotice
          ? h(
              "div",
              {
                className: "banner banner-success",
                role: "status",
                "aria-live": "polite",
                "data-testid": "class-data-notice",
                style: { marginTop: "16px", marginBottom: 0 },
              },
              h("span", null, omrClassNotice),
              h(
                "button",
                {
                  type: "button",
                  className: "btn btn-sm",
                  "aria-label": "Đóng thông báo",
                  onClick: () => setOmrClassNotice(null),
                },
                "×",
              ),
            )
          : null,
        (activeTab === "scan" || activeTab === "report") &&
        (omrClassCounts.scanCount > 0 ||
          omrClassCounts.rosterBankCount > 0 ||
          Boolean(paperImport && paperImport.events.length > 0))
          ? h(
              "div",
              { className: "card", "data-testid": "class-data-card", style: { marginTop: "16px" } },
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
                    `Đang lưu ${omrClassCounts.scanCount} ảnh phiếu và ${omrClassCounts.rosterBankCount} danh sách lớp (mọi kho). Không đụng kho câu hỏi hay đề đã lưu.`,
                  ),
                ),
                !confirmClearOmrClass
                  ? h(
                      "button",
                      {
                        type: "button",
                        className: "btn btn-danger",
                        onClick: () => setConfirmClearOmrClass(true),
                      },
                      "Xóa dữ liệu lớp",
                    )
                  : null,
              ),
              confirmClearOmrClass
                ? h(
                    "div",
                    {
                      className: "banner banner-error",
                      role: "alertdialog",
                      "aria-labelledby": "clear-omr-class-title",
                      "data-testid": "clear-class-dialog",
                      style: { marginTop: "12px", marginBottom: 0, flexDirection: "column", alignItems: "flex-start" },
                    },
                    h("strong", { id: "clear-omr-class-title" }, "Xác nhận xóa dữ liệu lớp"),
                    h(
                      "p",
                      { style: { margin: "4px 0" } },
                      `Sẽ xóa ${omrClassCounts.scanCount} ảnh phiếu, ${omrClassCounts.rosterBankCount} danh sách lớp ở mọi kho và bảng bài giấy trong Báo cáo. Kho câu hỏi và đề đã lưu sẽ được giữ nguyên.`,
                    ),
                    liveSessionCount > 0
                      ? h(
                          "p",
                          { style: { margin: "4px 0" } },
                          `Hiện còn ${liveSessionCount} phiên thi trực tiếp — để xóa cả phiên trên relay, vui lòng mở mục Trực tiếp.`,
                        )
                      : null,
                    h(
                      "div",
                      { className: "btn-row", style: { marginTop: "8px" } },
                      h(
                        "button",
                        {
                          type: "button",
                          className: "btn btn-danger btn-sm",
                          onClick: () => {
                          void handleClassDataCleared()
                            .then(() => {
                              setOmrClassNotice("Đã xóa ảnh phiếu, danh sách lớp ở mọi kho và bảng bài giấy.");
                            })
                            .catch(() => {
                              // Lỗi đã được hiển thị qua banner class-data-error và đồng bộ lại từ IndexedDB.
                            });
                        },
                        },
                        "Xác nhận xóa dữ liệu lớp",
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          className: "btn btn-sm",
                          onClick: () => setConfirmClearOmrClass(false),
                        },
                        "Hủy",
                      ),
                    ),
                  )
                : null,
            )
          : null,
      ),

      h(
        "footer",
        {
          className: "ve-footer",
          style: {
            borderTop: "1px solid var(--border, #dfdcd3)",
            padding: "14px 20px",
            textAlign: "center",
            fontSize: "13px",
            color: "var(--text-muted, #526071)",
          },
        },
        h("span", null, "VietExam · Dữ liệu lưu trên máy bạn · "),
        h("a", { href: "/privacy.html", style: { color: "var(--accent, #1d4e6f)", fontWeight: 600 } }, "Chính sách quyền riêng tư"),
        h("span", null, " · "),
        h("a", { href: "/terms.html", style: { color: "var(--accent, #1d4e6f)", fontWeight: 600 } }, "Điều khoản sử dụng"),
      ),

      backupOpen
        ? h(
            Suspense,
            { fallback: null },
            h(BackupModal, {
              open: backupOpen,
              onClose: () => setBackupOpen(false),
              onRestored: handleRestored,
            }),
          )
        : null,

      isMobile
        ? h(
            "nav",
            { className: "ve-bottom-tabs", "aria-label": "Chuyển nhanh 4 mục" },
            sectionItems.map((item) =>
              h(
                "button",
                {
                  key: item.id,
                  type: "button",
                  className: `ve-bottom-tab${activeSection === item.id ? " is-active" : ""}`,
                  "aria-current": activeSection === item.id ? "page" : undefined,
                  onClick: () => handleSectionChange(item.id),
                },
                renderIcon(item.icon, { size: 20 }),
                h("span", null, item.shortTitle),
              ),
            ),
          )
        : null,
    ),
  );
}
