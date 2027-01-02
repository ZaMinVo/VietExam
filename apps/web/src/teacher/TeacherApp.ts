import { Suspense, createElement as h, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, ConfigProvider, Drawer, Grid, Layout, Menu } from "antd";
import type { MenuProps } from "antd";
import viVN from "antd/locale/vi_VN";
import type { DuplicatePair, MixConfig, Question, QuestionId } from "@vietexam/core/schema";
import {
  SAMPLE_CSV_NAME,
  SAMPLE_CSV_TEXT,
  findDuplicates,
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
  loadOmrClearEpoch,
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
  OmrClassDataClearedError,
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
import { countPendingPairs, summarizeBank, UNASSIGNED } from "./bank/bankSummary";
const BackupModal = lazy(() =>
  import("./bank/BackupModal").then((mod) => ({ default: mod.BackupModal })),
);
const ScanView = lazy(() =>
  import("./omr/ScanView").then((mod) => ({ default: mod.ScanView })),
);
import type { SavePhoneItemResult, ScannedItem } from "./omr/ScanView";
import { usePhoneScanSession } from "./omr/usePhoneScanSession";
import type { ImageLike } from "@vietexam/core/omr/types";
import type { RestoreResult } from "./backup";
import { BankView } from "./components/BankView";
import { AppSidebar } from "./components/AppSidebar";
import { DuplicatesView } from "./components/DuplicatesView";
import { ImportView } from "./components/ImportView";
import { MixView, type MatrixDraw } from "./components/MixView";
import { WarningsView } from "./components/WarningsView";
import { LiveView } from "./live/LiveView";
import { ReportView, type PaperImport } from "./report/ReportView";
import { renderIcon, type IconName } from "./icons";
import { vietExamTheme } from "./theme";
import { toUserMessage } from "./userError";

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
  const [questions, setQuestions] = useState<Question[]>([]);
  const [media, setMedia] = useState<Record<string, Uint8Array>>({});
  const [warnings, setWarnings] = useState<StoredWarning[]>([]);
  const [duplicateDecisions, setDuplicateDecisions] = useState<DuplicateDecisionsMap>({});
  const [bankTopicFilter, setBankTopicFilter] = useState("all");
  const [bankChapterFilter, setBankChapterFilter] = useState("all");
  const [bankLevelFilter, setBankLevelFilter] = useState("all");
  const [bankQuery, setBankQuery] = useState("");
  const [dupThreshold, setDupThreshold] = useState(3);
  const [dupState, setDupState] = useState<{
    bankId: string;
    pairs: DuplicatePair[];
    scanning: boolean;
    scanned: boolean;
    error: string | null;
  }>({ bankId: "", pairs: [], scanning: false, scanned: false, error: null });
  const dupTimerRef = useRef<number | null>(null);
  const dupScannedSigRef = useRef<string>("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [mixResult, setMixResult] = useState<MixResult | null>(null);
  const [lastImport, setLastImport] = useState<LastImportMeta | null>(null);
  const [mixConfig, setMixConfig] = useState<MixConfig>(DEFAULT_MIX_CONFIG);
  const [mixConfigVersion, setMixConfigVersion] = useState(0);
  const [matrixDraw, setMatrixDraw] = useState<MatrixDraw | null>(null);
  const [paperImport, setPaperImport] = useState<PaperImport | null>(null);
  const [omrItems, setOmrItems] = useState<ScannedItem[]>([]);
  const [omrRosterText, setOmrRosterText] = useState("");
  const [omrExamId, setOmrExamId] = useState("");
  const activeBankIdRef = useRef(activeBankId);
  const omrCacheRef = useRef<Map<string, ScannedItem[]>>(new Map());
  const omrQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const omrRestoreGateRef = useRef<Promise<void> | null>(null);
  const omrRosterEditRef = useRef(0);
  const omrEpochRef = useRef(0);
  // `__omrClearEpoch__` mà bản dữ liệu lớp trong bộ nhớ của thẻ này được đọc theo.
  const omrSeenClearEpochRef = useRef<number | null>(null);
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
  const globalErrorRef = useRef<HTMLDivElement | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  useEffect(() => {
    if (globalError && activeTab !== "import") {
      globalErrorRef.current?.scrollIntoView({ block: "center" });
    }
  }, [globalError, activeTab]);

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
  const [omrClassNotice, setOmrClassNotice] = useState<{
    text: string;
    tone: "success" | "warning";
  } | null>(null);
  // Chỉ tự xóa thông báo thành công khi lưu mới; cảnh báo dữ liệu đã xóa chỉ tắt khi bấm ×.
  const clearOmrSuccessNotice = useCallback(() => {
    setOmrClassNotice((prev) => (prev?.tone === "success" ? null : prev));
  }, []);
  const [omrClassError, setOmrClassError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const screens = Grid.useBreakpoint();
  const isMobile = screens.md === false;
  const isStepsInHeader = !isMobile && screens.lg !== false;
  const isNarrowTablet = !isMobile && screens.lg === false;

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

  /** Thẻ khác đã xóa dữ liệu lớp: bỏ mọi bản đang giữ và các lượt ghi đang chờ của thẻ này. */
  const discardClearedClassData = useCallback((clearEpoch: number) => {
    const seen = omrSeenClearEpochRef.current;
    if (seen !== null && clearEpoch <= seen) return;
    omrSeenClearEpochRef.current = clearEpoch;
    omrEpochRef.current += 1;
    omrCacheRef.current.clear();
    setOmrItems([]);
    setOmrRosterText("");
    setPaperImport(null);
    setOmrClassError(null);
    setOmrClassNotice({
      tone: "warning",
      text: "Dữ liệu lớp đã được xóa ở thẻ khác hoặc vừa được khôi phục từ tệp sao lưu. Thay đổi vừa rồi ở thẻ này chưa được lưu; hãy kiểm tra và nhập lại nếu cần.",
    });
    // Nạp lại: sau khôi phục ở thẻ khác máy vẫn còn dữ liệu lớp. Lượt ghi sau chờ đọc xong.
    const bankId = activeBankIdRef.current;
    const readEpoch = omrEpochRef.current;
    const rosterEdit = omrRosterEditRef.current;
    const reload = Promise.all([loadOmrScans<ScannedItem>(bankId), loadOmrRoster(bankId), loadOmrExamId(bankId)])
      .then(([scans, roster, examId]) => {
        if (readEpoch !== omrEpochRef.current || bankId !== activeBankIdRef.current) return;
        omrCacheRef.current.set(bankId, scans);
        setOmrItems(scans);
        if (rosterEdit === omrRosterEditRef.current) setOmrRosterText(roster);
        setOmrExamId(examId);
      })
      .catch(() => undefined);
    omrQueueRef.current.set(bankId, reload);
    void countAllOmrClassData()
      .then(setOmrClassCounts)
      .catch(() => undefined);
  }, []);

  const loadBankData = useCallback(async (bankId: string) => {
    // Đọc mốc xóa trước dữ liệu: nếu có thẻ xóa xen giữa thì lượt ghi sau bị từ chối.
    const storedClearEpoch = await loadOmrClearEpoch();
    if (omrSeenClearEpochRef.current === null) {
      omrSeenClearEpochRef.current = storedClearEpoch;
    } else {
      discardClearedClassData(storedClearEpoch);
    }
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
    setMixConfigVersion((v) => v + 1);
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
          setGlobalError(toUserMessage(err, "tai-du-lieu"));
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
      if (dupTimerRef.current !== null) {
        window.clearTimeout(dupTimerRef.current);
        dupTimerRef.current = null;
      }
      dupScannedSigRef.current = "";
      activeBankIdRef.current = bankId;
      setActiveBankId(bankId);
      setQuestions([]);
      setWarnings([]);
      setDuplicateDecisions({});
      setBankTopicFilter("all");
      setBankChapterFilter("all");
      setBankLevelFilter("all");
      setBankQuery("");
      setDupState({ bankId, pairs: [], scanning: false, scanned: false, error: null });
      try {
        window.localStorage.setItem(ACTIVE_BANK_STORAGE_KEY, bankId);
      } catch {
        // Bỏ qua nếu localStorage bị chặn.
      }
      setLoading(true);
      setGlobalError(null);
      void loadBankData(bankId)
        .catch((err) => {
          if (activeBankIdRef.current === bankId) {
            setGlobalError(toUserMessage(err, "chuyen-kho"));
          }
        })
        .finally(() => {
          if (activeBankIdRef.current === bankId) {
            setLoading(false);
          }
        });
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

  const reloadAfterRestore = useCallback(async () => {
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
    activeBankIdRef.current = nextId;
    await loadBankData(nextId);
  }, [activeBankId, loadBankData]);

  /** Chờ lượt ghi phiếu đang chạy, khôi phục, nạp lại rồi mới cho ghi tiếp. Lỗi thì giữ nguyên bộ đệm và mốc. */
  const handleRestore = useCallback(
    async (restore: () => Promise<RestoreResult>) => {
      const pendingWrites = Array.from(omrQueueRef.current.values());
      let release = () => {};
      omrRestoreGateRef.current = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        await Promise.allSettled(pendingWrites);
        const { clearEpochBefore, clearEpochAfter } = await restore();
        // Thẻ khác đã xóa hoặc khôi phục trước đó: bỏ bản cũ của thẻ này như thường lệ.
        if (clearEpochBefore > (omrSeenClearEpochRef.current ?? 0)) discardClearedClassData(clearEpochBefore);
        omrSeenClearEpochRef.current = clearEpochAfter;
        omrCacheRef.current.clear();
        // Kho đã xóa ở thẻ này có thể vừa được khôi phục.
        deletedBanksRef.current.clear();
        await reloadAfterRestore();
      } finally {
        omrRestoreGateRef.current = null;
        release();
      }
    },
    [discardClearedClassData, reloadAfterRestore],
  );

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
      const epochAtEnqueue = omrSeenClearEpochRef.current ?? 0;
      const restoring = omrRestoreGateRef.current;
      const prevWrite = Promise.all([omrQueueRef.current.get(targetBankId), restoring]);
      const queued = prevWrite
        .then(async () => {
          // Lượt ghi chờ khôi phục xong áp lên bản vừa đọc lại, nên dùng mốc mới.
          const seenClearEpoch = restoring ? (omrSeenClearEpochRef.current ?? 0) : epochAtEnqueue;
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
          const saved = await saveOmrScans(toSave, targetBankId, seenClearEpoch);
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
            clearOmrSuccessNotice();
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
          if (err instanceof OmrClassDataClearedError) {
            discardClearedClassData(err.clearEpoch);
            return;
          }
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
      const epochAtEnqueue = omrSeenClearEpochRef.current ?? 0;
      const restoring = omrRestoreGateRef.current;
      const prevWrite = Promise.all([omrQueueRef.current.get(targetBankId), restoring]);
      const itemPromise = prevWrite.then(async (): Promise<SavePhoneItemResult> => {
        const seenClearEpoch = restoring ? (omrSeenClearEpochRef.current ?? 0) : epochAtEnqueue;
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
        let saved: boolean;
        try {
          saved = await saveOmrScans(toSave, targetBankId, seenClearEpoch);
        } catch (err) {
          if (!(err instanceof OmrClassDataClearedError)) throw err;
          // Tăng thế hệ nên lượt kéo này không ack: phiếu của phiên còn mở sẽ được kéo lại.
          discardClearedClassData(err.clearEpoch);
          return "stale";
        }
        if (expectedEpoch !== omrEpochRef.current) {
          return "stale";
        }
        if (!saved) {
          deletedBanksRef.current.add(targetBankId);
          omrCacheRef.current.delete(targetBankId);
          return "stale";
        }
        omrCacheRef.current.set(targetBankId, toSave);
        clearOmrSuccessNotice();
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
        clearOmrSuccessNotice();
        setOmrClassError(null);
      }
      setOmrRosterText(text);
      omrRosterEditRef.current += 1;
      void saveOmrRoster(text, activeBankIdRef.current, omrSeenClearEpochRef.current ?? 0)
        .then(() => countAllOmrClassData())
        .then((counts) => {
          if (writeEpoch === omrEpochRef.current) {
            setOmrClassCounts(counts);
          }
        })
        .catch((err) => {
          if (err instanceof OmrClassDataClearedError) {
            discardClearedClassData(err.clearEpoch);
            return;
          }
          if (writeEpoch === omrEpochRef.current) {
            setOmrClassError(toUserMessage(err, "luu-danh-sach"));
          }
        });
    },
    [],
  );

  const handleClassDataCleared = useCallback(async (): Promise<{ pendingScanCloseCount: number }> => {
    // Tăng thế hệ ngay lập tức để mọi lượt đọc/lưu OMR bắt đầu trước đó bị hủy/bỏ kết quả.
    const clearEpoch = ++omrEpochRef.current;
    const pendingWrites = Array.from(omrQueueRef.current.values());
    setConfirmClearOmrClass(false);
    setOmrClassNotice(null);
    setOmrClassError(null);
    if (pendingWrites.length > 0) {
      await Promise.allSettled(pendingWrites);
    }
    let pendingToClose;
    try {
      pendingToClose = await clearAllOmrClassData();
      // Chính thẻ này xóa: nhận mốc mới để lần nhập tiếp theo vẫn lưu được.
      omrSeenClearEpochRef.current = await loadOmrClearEpoch();
    } catch (err) {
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
    // Luôn đóng mọi phiên nhận ảnh trên relay trước mọi lối thoát sớm theo epoch.
    const closePromise = phoneScan.afterClassDataCleared(pendingToClose);
    if (clearEpoch === omrEpochRef.current) {
      omrCacheRef.current.clear();
      setOmrItems([]);
      setOmrRosterText("");
      setPaperImport(null);
      const [sessions, omr] = await Promise.all([loadLiveSessions(), countAllOmrClassData()]);
      if (clearEpoch === omrEpochRef.current) {
        setLiveSessionCount(sessions.length);
        setOldSessionCount(findOldTeacherSessions(sessions).length);
        setOmrClassCounts(omr);
      }
    }
    const remaining = await closePromise;
    return { pendingScanCloseCount: remaining };
  }, [phoneScan.afterClassDataCleared]);

  const handleLiveSessionsChange = useCallback((sessions: StoredLiveSession[]) => {
    setLiveSessionCount(sessions.length);
    setOldSessionCount(findOldTeacherSessions(sessions).length);
  }, []);

  const handleOmrExamIdChange = useCallback(
    (examId: string) => {
      setOmrExamId(examId);
      void saveOmrExamId(examId, activeBankIdRef.current).catch((err) => {
        setOmrClassError(toUserMessage(err, "chon-de-cham"));
      });
    },
    [],
  );

  const persistMixConfig = useCallback(
    (next: MixConfig) => {
      setMixConfig(next);
      void saveMixConfig(next, activeBankId)
        .then(() => {
          setGlobalError(null);
        })
        .catch((err) => {
          setGlobalError(toUserMessage(err, "luu-cau-hinh"));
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
            setMixConfigVersion((v) => v + 1);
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
          setMixConfigVersion((v) => v + 1);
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
        setGlobalError(toUserMessage(err, "nhap-tep"));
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
        setGlobalError(toUserMessage(err, "nhap-tep"));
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
      setGlobalError(null);
      try {
        await saveQuestion(updated, activeBankId);
        setQuestions((prev) => prev.map((q) => (q.id === id ? updated : q)));
      } catch (err) {
        setGlobalError(toUserMessage(err, "luu-cau-hoi"));
      }
    },
    [activeBankId, questions],
  );

  const handleDeleteQuestion = useCallback(
    async (id: QuestionId) => {
      setGlobalError(null);
      try {
        await deleteQuestion(id, activeBankId);
        setQuestions((prev) => prev.filter((q) => q.id !== id));
        persistMixConfig({
          ...mixConfig,
          question_ids: mixConfig.question_ids.filter((item) => item !== id),
          locked_tail: mixConfig.locked_tail.filter((item) => item !== id),
        });
      } catch (err) {
        setGlobalError(toUserMessage(err, "xoa-cau"));
      }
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

  const runDuplicateScan = useCallback(
    (threshold: number) => {
      if (dupTimerRef.current !== null) {
        window.clearTimeout(dupTimerRef.current);
        dupTimerRef.current = null;
      }
      const scanBankId = activeBankIdRef.current;
      const scanQuestions = questions;
      if (scanQuestions.length < 2) {
        setDupState({ bankId: scanBankId, pairs: [], scanning: false, scanned: true, error: null });
        return;
      }
      setDupState((prev) => ({
        bankId: scanBankId,
        pairs: prev.bankId === scanBankId ? prev.pairs : [],
        scanning: true,
        scanned: prev.bankId === scanBankId ? prev.scanned : false,
        error: null,
      }));
      // Nhường một nhịp cho trình duyệt vẽ danh sách câu trước khi dò O(n²).
      dupTimerRef.current = window.setTimeout(() => {
        dupTimerRef.current = null;
        if (activeBankIdRef.current !== scanBankId) return;
        try {
          const found = findDuplicates(scanQuestions, { maxHamming: threshold });
          if (activeBankIdRef.current !== scanBankId) return;
          setDupState({ bankId: scanBankId, pairs: found, scanning: false, scanned: true, error: null });
        } catch (err) {
          if (activeBankIdRef.current !== scanBankId) return;
          setDupState({
            bankId: scanBankId,
            pairs: [],
            scanning: false,
            scanned: false,
            error: err instanceof Error ? err.message : "Không thể quét câu gần trùng.",
          });
        }
      }, 0);
    },
    [questions],
  );

  const questionsSig = useMemo(
    () => `${activeBankId}:${questions.map((q) => q.id).join(",")}`,
    [activeBankId, questions],
  );
  const lastScannedIdsRef = useRef<Set<string>>(new Set());

  // Tự dò câu gần trùng một lần sau khi danh sách Kho đề / Câu bị trùng đã hiện.
  // Khi xóa câu hỏi (tập id mới là tập con của lần dò trước), tái dùng kết quả cũ qua countPendingPairs.
  useEffect(() => {
    if (loading) return;
    if (activeTab !== "bank" && activeTab !== "duplicates") return;
    const currentIds = new Set(questions.map((q) => q.id));
    const isSubsetOfLast =
      dupScannedSigRef.current.startsWith(`${activeBankId}:`) &&
      questions.every((q) => lastScannedIdsRef.current.has(q.id));
    if (isSubsetOfLast && (dupState.bankId === activeBankId && (dupState.scanned || dupState.scanning))) {
      return;
    }
    dupScannedSigRef.current = questionsSig;
    lastScannedIdsRef.current = currentIds;
    runDuplicateScan(dupThreshold);
  }, [activeBankId, activeTab, dupState.bankId, dupState.scanned, dupState.scanning, dupThreshold, loading, questions, questionsSig, runDuplicateScan]);

  useEffect(() => {
    return () => {
      if (dupTimerRef.current !== null) {
        window.clearTimeout(dupTimerRef.current);
        dupTimerRef.current = null;
      }
    };
  }, []);

  const bankSummary = useMemo(() => summarizeBank(questions), [questions]);
  const effectiveBankChapterFilter = useMemo(
    () =>
      bankChapterFilter !== "all" && bankSummary.chapters.some((c) => c.key === bankChapterFilter)
        ? bankChapterFilter
        : "all",
    [bankChapterFilter, bankSummary.chapters],
  );
  const effectiveBankLevelFilter = useMemo(
    () =>
      bankLevelFilter !== "all" && bankSummary.levels.some((l) => l.key === bankLevelFilter && l.count > 0)
        ? bankLevelFilter
        : "all",
    [bankLevelFilter, bankSummary.levels],
  );
  const effectiveBankTopicFilter = useMemo(
    () =>
      bankTopicFilter !== "all" && questions.some((q) => q.topic === bankTopicFilter)
        ? bankTopicFilter
        : "all",
    [bankTopicFilter, questions],
  );

  // Giá trị lọc không còn trong kho (vd vừa xóa câu cuối cùng của chương/mức/chủ đề) thì đưa về "all".
  useEffect(() => {
    if (loading) return;
    if (bankChapterFilter !== effectiveBankChapterFilter) setBankChapterFilter("all");
    if (bankLevelFilter !== effectiveBankLevelFilter) setBankLevelFilter("all");
    if (bankTopicFilter !== effectiveBankTopicFilter) setBankTopicFilter("all");
  }, [
    loading,
    bankChapterFilter,
    effectiveBankChapterFilter,
    bankLevelFilter,
    effectiveBankLevelFilter,
    bankTopicFilter,
    effectiveBankTopicFilter,
  ]);
  const activeDupPairs = dupState.bankId === activeBankId ? dupState.pairs : [];
  const activeDupScanned = dupState.bankId === activeBankId && dupState.scanned;
  const activeDupScanning = dupState.bankId === activeBankId && dupState.scanning;
  const activeDupError = dupState.bankId === activeBankId ? dupState.error : null;
  const pendingDuplicateCount = useMemo(
    () => (activeDupScanned ? countPendingPairs(activeDupPairs, duplicateDecisions, questions) : 0),
    [activeDupPairs, activeDupScanned, duplicateDecisions, questions],
  );

  const handleClearBank = useCallback(async () => {
    setGlobalError(null);
    try {
      await clearBank(activeBankId);
      dupScannedSigRef.current = "";
      lastScannedIdsRef.current = new Set();
      setQuestions([]);
      setWarnings([]);
      setDuplicateDecisions({});
      setBankTopicFilter("all");
      setBankChapterFilter("all");
      setBankLevelFilter("all");
      setBankQuery("");
      setDupState({ bankId: activeBankId, pairs: [], scanning: false, scanned: false, error: null });
      setMixResult(null);
      setLastImport(null);
      setPaperImport(null);
      setMixConfig(DEFAULT_MIX_CONFIG);
      setMixConfigVersion((v) => v + 1);
    } catch (err) {
      setGlobalError(toUserMessage(err, "xoa-kho"));
    }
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
                ? renderIcon("check", { size: 16 })
                : item.status === "error"
                  ? renderIcon("warning", { size: 16 })
                  : renderIcon(item.icon, { size: 16 }),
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

  const activeBankName = banks.find((b) => b.id === activeBankId)?.name ?? banks[0]?.name ?? "";

  const bankSwitcherNode = h(BankSwitcherBar, {
    banks,
    activeBankId,
    onSelectBank: handleSelectBank,
    onCreateBank: handleCreateBank,
    onRenameBank: handleRenameBank,
    onDeleteBank: handleDeleteBank,
    onOpenBackup: () => setBackupOpen(true),
  });

  const bankSidebarFilters =
    activeTab === "bank" && !loading && questions.length > 0
      ? h(
          "div",
          { className: "ve-side-filters", "data-testid": "bank-sidebar-filters" },
          bankSummary.hasChapters
            ? h(
                "div",
                { className: "ve-side-group", role: "group", "aria-label": "Chương trong kho" },
                h("div", { className: "ve-side-heading" }, "Chương"),
                h(
                  "button",
                  {
                    type: "button",
                    className: `ve-side-item${effectiveBankChapterFilter === "all" ? " is-active" : ""}`,
                    "aria-pressed": effectiveBankChapterFilter === "all",
                    onClick: () => setBankChapterFilter("all"),
                  },
                  h("span", { className: "ve-side-item-label" }, "Tất cả chương"),
                  h("span", { className: "ve-side-item-count" }, String(bankSummary.total)),
                ),
                bankSummary.chapters.map((ch) => {
                  const isActive = effectiveBankChapterFilter === ch.key;
                  return h(
                    "button",
                    {
                      key: ch.key,
                      type: "button",
                      className: `ve-side-item${isActive ? " is-active" : ""}`,
                      "aria-pressed": isActive,
                      "data-sidebar-chapter": ch.key,
                      onClick: () => setBankChapterFilter(isActive ? "all" : ch.key),
                    },
                    h(
                      "span",
                      { className: "ve-side-item-label" },
                      h("span", {
                        className: "ve-side-dot",
                        style: { backgroundColor: ch.color },
                        "aria-hidden": "true",
                      }),
                      h("span", { className: "ve-side-item-text" }, ch.label),
                    ),
                    h("span", { className: "ve-side-item-count" }, String(ch.count)),
                  );
                }),
              )
            : h(
                "div",
                { className: "ve-side-group" },
                h("div", { className: "ve-side-heading" }, "Chương"),
                h("p", { className: "ve-side-empty" }, "Kho này chưa có câu nào được gán chương"),
              ),
          h(
            "div",
            { className: "ve-side-group", role: "group", "aria-label": "Mức độ trong kho" },
            h("div", { className: "ve-side-heading" }, "Mức độ"),
            h(
              "button",
              {
                type: "button",
                className: `ve-side-item${effectiveBankLevelFilter === "all" ? " is-active" : ""}`,
                "aria-pressed": effectiveBankLevelFilter === "all",
                onClick: () => setBankLevelFilter("all"),
              },
              h("span", { className: "ve-side-item-label" }, "Tất cả mức độ"),
              h("span", { className: "ve-side-item-count" }, String(bankSummary.total)),
            ),
            bankSummary.levels.map((lv) => {
              const isActive = effectiveBankLevelFilter === lv.key;
              return h(
                "button",
                {
                  key: lv.key,
                  type: "button",
                  className: `ve-side-item${isActive ? " is-active" : ""}${lv.key === UNASSIGNED ? " is-unassigned" : ""}`,
                  "aria-pressed": isActive,
                  "data-sidebar-level": lv.key,
                  onClick: () => setBankLevelFilter(isActive ? "all" : lv.key),
                },
                h("span", { className: "ve-side-item-label" }, lv.label),
                h("span", { className: "ve-side-item-count" }, String(lv.count)),
              );
            }),
          ),
        )
      : null;

  return h(
    ConfigProvider,
    {
      locale: viVN,
      theme: vietExamTheme,
      select: { suffixIcon: renderIcon("chevron-down", { size: 16 }) },
      collapse: {
        expandIcon: ({ isActive }) =>
          renderIcon("chevron-right", {
            size: 16,
            className: isActive ? "ve-collapse-arrow is-active" : "ve-collapse-arrow",
          }),
      },
      modal: { closeIcon: renderIcon("close", { size: 16 }) },
      drawer: { closeIcon: renderIcon("close", { size: 16 }) },
      alert: { closeIcon: renderIcon("close", { size: 16 }) },
    },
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
              h("img", {
                src: "/icons/icon.svg",
                alt: "",
                width: 30,
                height: 30,
                className: "brand-mark ve-brand-mark",
                "aria-hidden": "true",
              }),
              h("p", { className: "brand-title ve-brand-title" }, "VietExam"),
            ),
          ),
          isStepsInHeader ? workflowStepsNav : null,
          h(
            "div",
            { className: "ve-header-status" },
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
                  renderIcon("menu", { size: 16 }),
                )
              : null,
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
        "div",
        {
          className: `ve-shell${isMobile ? " is-mobile" : isNarrowTablet ? " is-compact" : " is-desktop"}`,
        },
        !isMobile
          ? h(
              AppSidebar,
              {
                compact: isNarrowTablet,
                bankBar: bankSwitcherNode,
                activeBankName,
                subNav: topNav,
              },
              bankSidebarFilters,
            )
          : null,
        h(
          Layout.Content,
          { id: "main-content", className: "main-content ve-main-content" },
          !isStepsInHeader ? workflowStepsNav : null,
          isMobile ? bankSwitcherNode : null,
        phoneScan.pendingCloseCount > 0 || phoneScan.closeAllDone
          ? h(
              "div",
              {
                className: "ve-retention-alert",
                "data-testid": "scan-close-banner",
                role: phoneScan.pendingCloseCount > 0 ? "alert" : "status",
                "aria-live": "polite",
                style: { marginBottom: "16px" },
              },
              phoneScan.pendingCloseCount > 0 && phoneScan.closingPending
                ? h(Alert, {
                    type: "warning",
                    showIcon: true,
                    icon: renderIcon("warning", { size: 16 }),
                    title: "Đã xóa dữ liệu lớp trên máy. Đang đóng phiên nhận ảnh trên máy chủ…",
                  })
                : phoneScan.pendingCloseCount > 0
                  ? h(Alert, {
                      type: "error",
                      showIcon: true,
                      icon: renderIcon("close-circle", { size: 16 }),
                      title: (() => {
                        const base = `Đã xóa dữ liệu lớp trên máy, nhưng chưa đóng được ${phoneScan.pendingCloseCount} phiên nhận ảnh. Điện thoại đã quét mã QR vẫn có thể gửi ảnh lên máy chủ. Ứng dụng sẽ tự thử lại, hoặc bấm "Thử đóng lại".`;
                        if (!phoneScan.pendingCloseEndsAt) return base;
                        const d = new Date(phoneScan.pendingCloseEndsAt);
                        if (!Number.isFinite(d.getTime())) return base;
                        const hh = String(d.getHours()).padStart(2, "0");
                        const mm = String(d.getMinutes()).padStart(2, "0");
                        return `${base} Tự hết hạn chậm nhất lúc ${hh}:${mm}.`;
                      })(),
                      action: h(
                        Button,
                        {
                          size: "small",
                          type: "primary",
                          danger: true,
                          "data-testid": "retry-close-scan-btn",
                          loading: phoneScan.closingPending,
                          onClick: () => void phoneScan.retryClosePending(),
                        },
                        "Thử đóng lại",
                      ),
                    })
                  : h(Alert, {
                      type: "success",
                      showIcon: true,
                      icon: renderIcon("check-circle", { size: 16 }),
                      title: "Đã đóng mọi phiên nhận ảnh trên máy chủ",
                    }),
            )
          : null,
        oldSessionCount > 0
          ? h(
              "div",
              { className: "ve-retention-alert", "data-testid": "retention-180-banner" },
              h(Alert, {
                type: "warning",
                showIcon: true,
                icon: renderIcon("warning", { size: 16 }),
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
        globalError && activeTab !== "import"
          ? h(
              "div",
              {
                ref: globalErrorRef,
                className: "banner banner-error",
                role: "alert",
                "data-testid": "global-error-banner",
                style: { marginBottom: "16px" },
              },
              h("span", null, globalError),
              h(
                "button",
                {
                  type: "button",
                  className: "btn btn-sm",
                  "aria-label": "Đóng thông báo lỗi",
                  onClick: () => setGlobalError(null),
                },
                "×",
              ),
            )
          : null,
        (activeTab === "scan" || activeTab === "report") && omrClassNotice?.tone === "warning"
          ? h(
              "div",
              {
                className: "banner banner-warning",
                role: "alert",
                "data-testid": "class-data-notice",
                style: {
                  marginBottom: "16px",
                  position: "sticky",
                  top: "calc(66px + env(safe-area-inset-top, 0px))",
                  zIndex: 19,
                  boxShadow: "0 4px 12px rgba(15, 23, 42, 0.12)",
                },
              },
              h("span", null, omrClassNotice.text),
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
              bankId: activeBankId,
              questions,
              summary: bankSummary,
              topicFilter: effectiveBankTopicFilter,
              onTopicFilterChange: setBankTopicFilter,
              chapterFilter: effectiveBankChapterFilter,
              onChapterFilterChange: setBankChapterFilter,
              levelFilter: effectiveBankLevelFilter,
              onLevelFilterChange: setBankLevelFilter,
              query: bankQuery,
              onQueryChange: setBankQuery,
              pendingDuplicateCount,
              duplicatesScanning: activeDupScanning,
              onGoToDuplicates: () => handleSelectTab("duplicates"),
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
              pairs: activeDupPairs,
              scanning: activeDupScanning,
              scanned: activeDupScanned,
              scanError: activeDupError,
              maxHamming: dupThreshold,
              onThresholdChange: setDupThreshold,
              onRescan: (threshold: number) => {
                dupScannedSigRef.current = questionsSig;
                lastScannedIdsRef.current = new Set(questions.map((q) => q.id));
                runDuplicateScan(threshold);
              },
              onDecisionChange: handleDecisionChange,
              onDeleteQuestion: handleDeleteQuestion,
              onGoToImport: () => handleSelectTab("import"),
            })
          : null,
        activeTab === "mix"
          ? h(MixView, {
              // Đổi kho hoặc cấu hình bị thay từ bên ngoài thì dựng lại màn để ô chọn khớp cấu hình.
              key: `${activeBankId}:${mixConfigVersion}`,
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
        (activeTab === "scan" || activeTab === "report") && omrClassNotice?.tone === "success"
          ? h(
              "div",
              {
                className: "banner banner-success",
                role: "status",
                "aria-live": "polite",
                "data-testid": "class-data-notice",
                style: { marginTop: "16px", marginBottom: 0 },
              },
              h("span", null, omrClassNotice.text),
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
                    { className: "page-desc", style: { margin: "4px 0 0" } },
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
                            .then((res) => {
                              if (res.pendingScanCloseCount === 0) {
                                setOmrClassNotice({
                                  tone: "success",
                                  text: "Đã xóa ảnh phiếu, danh sách lớp ở mọi kho và bảng bài giấy.",
                                });
                              } else {
                                setOmrClassNotice(null);
                              }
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
      ),

      h(
        "footer",
        {
          className: "ve-footer",
          style: {
            borderTop: "1px solid var(--border, #d4dfe5)",
            padding: "16px 20px",
            textAlign: "center",
            fontSize: "13px",
            color: "var(--text-muted, #3f5a67)",
          },
        },
        h("span", null, "VietExam · Dữ liệu lưu trên máy bạn · "),
        h("a", { href: "/privacy.html", style: { color: "var(--accent, #0f4c6b)", fontWeight: 600 } }, "Chính sách quyền riêng tư"),
        h("span", null, " · "),
        h("a", { href: "/terms.html", style: { color: "var(--accent, #0f4c6b)", fontWeight: 600 } }, "Điều khoản sử dụng"),
      ),

      backupOpen
        ? h(
            Suspense,
            { fallback: null },
            h(BackupModal, {
              open: backupOpen,
              onClose: () => setBackupOpen(false),
              onRestore: handleRestore,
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
                renderIcon(item.icon, { size: 16 }),
                h("span", null, item.shortTitle),
              ),
            ),
          )
        : null,
    ),
  );
}
