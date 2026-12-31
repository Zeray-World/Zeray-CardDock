import {CardWindow,boxSelect} from "../studio/grid";
import { Studio, useStudio } from "../studio/Studio";
import {virtual,caption,allCards,launchKey} from "../studio/model";
import {quiet,studioCall,collectMeta,options,record,runPlan,cancelPlan,openOne} from "../studio/runtime";
import {
  Box,
  Text,
  HStack,
  VStack,
  Input,
  IconButton,
  Button,
  Tooltip,
  Flex,
  Spinner,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  useColorModeValue,
} from "@chakra-ui/react";
import { AnimatePresence, motion } from "framer-motion";
import { useAdaptiveTextColor } from "@/hooks/use-adaptive-text-color";
import { useAddProgress } from "@/hooks/use-add-progress";
import { useThemeSurface } from "@/hooks/use-theme-surface";
import { getContrastColor } from "@/lib/color-utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { settingsFromFile } from "@/lib/browser-mock";
import { store } from "@/lib/store";
import { getGreeting } from "@/lib/greetings";
import {
  LuPencil,
  LuCheck,
  LuX,
  LuRotateCcw,
  LuShieldAlert,
  LuShieldCheck,
} from "react-icons/lu";
import { CheckCheck, ChevronRight, Heart, LayoutGrid, Plus, FolderPlus, Search, Sparkles, Stethoscope, Trash2, X, RefreshCw, ArrowUpDown, AlertTriangle, Grid2X2, Rows3, Play, Pause, SkipBack, SkipForward } from "lucide-react";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import { useAudio } from "@/contexts/audio-context";
import { useNavigate } from "react-router-dom";
import {
  copyFolderToLibrary,
  copyProgramToLibrary,
  deleteLibraryPaths,
  extractProgramIcon,
  getPathInfo,
  isAdmin,
  launchProgram,
  libraryUrl,
  listEntryCandidates,
  openFolder,
  pickFolder,
  pickProgramFile,
  restartAsAdmin,
  revealInFolder,
  backupPath,
  checkPathsExist,
  getSystemUsername,
  type EntryCandidate,
} from "@/lib/native-bridge";
import {
  loadGreetingSettings,
  saveGreetingSettings,
  readGreetingSettingsSync,
  normalizeGreeting,
  normalizeGreetingList,
  normalizeInterval,
  nextGreetingIndex,
  GREETING_COLOR_VALUES,
  type GreetingSettings,
  type GreetingColor,
} from "@/lib/greeting-rotation";
import {
  MAX_BATCH_TASKS,
  MAX_QUEUE_SIZE,
  PENDING_CARDS_READY,
  loadBatchQueue,
  loadPendingCards,
  pendingCardKey,
  removePendingCards,
  makeBatchTask,
  saveBatchQueue,
} from "@/lib/batch-queue";
import { flog, flogAsync } from "@/lib/debug-log";
import { EntryPickerModal, type EntryPickResult } from "@/components/home/entry-picker-modal";
import {
  DEFAULT_TAB_ID,
  HOME_PAGE_ID,
  LAUNCHER_PREFS_CHANGED,
  LAUNCHER_DATA_RELOAD,
  LAUNCHER_PATHS_CHANGED,
  addIgnored,
  autoPageName,
  collectFavorites,
  createId,
  describeResourceKind,
  fileOpenModeLabel,
  findDuplicateItem,
  findItemOwner,
  isCompactPage,
  isCopiedItem,
  isExecutablePath,
  isLibraryPath,
  libraryPathsOfTabs,
  libraryPathsUsedElsewhere,
  loadLaunchers,
  loadPrefs,
  normalizeStoredPath,
  nextSort,
  patchItemAt,
  pushRecent,
  readPrefsSync,
  readRecentSync,
  removeRecentByIds,
  saveLaunchers,
  savePrefs,
  sortItems,
  humanAgo,
  viewerKindOf,
  type FavoriteEntry,
  type ItemOwner,
  type LauncherData,
  type LauncherItem,
  type LauncherPage,
  type LauncherPrefs,
  type LauncherTab,
  type RecentEntry,
  type TabSource,
} from "@/lib/launchers";
import { ImportFolderModal, type ImportChoice } from "@/components/home/import-folder-modal";
import { AddMenu, type AddChoice, type AddStorage } from "@/components/home/add-menu";
import { DesktopOrganizer } from "@/components/home/desktop-organizer";
import { importFolderToCards } from "@/lib/import-engine";
import {
  describeSync,
  hasSyncChanges,
  refreshTab,
  rememberDeletions,
  type SyncStats,
} from "@/lib/sync-engine";
import { SortMenu } from "@/components/home/sort-menu";
import { ProgramCard, cardGridStyle, type CardDensity } from "@/components/home/program-card";
import { CardContextMenu } from "@/components/home/card-menu";
import { RedirectConfirmDialog, RedirectModal, type RedirectValue } from "@/components/home/redirect-modal";
import {
  HealthCheckModal,
  MoveToPageModal,
  SearchPalette,
  type HealthIssue,
  type MoveTarget,
  type SearchHit,
} from "@/components/home/launcher-tools";
import { LauncherIconView } from "@/components/home/launcher-icons";
import { FileViewer } from "@/components/home/file-viewer";
import {
  OpenFailureDialog,
  type OpenFailure,
} from "@/components/home/open-failure-dialog";
import {
  ConfirmDialog,
  DeletePageModal,
  PageModal,
  ProgramModal,
  type DeletePageNode,
  type DeletePick,
  type PageFormValue,
  type ProgramFormValue,
} from "@/components/home/launcher-modals";
import { GREETING_STORE_KEY, LAUNCH_DEDUPE_MS, backupArchiveOf, getItemAtSafe, getTabItemsSafe, isDirectoryItem, planLibraryRemoval, rememberTabDeletion, replaceTabItems, splitEmojiBlock } from "./home/home-utils";
import { consumePendingCards as consumePendingCardsImpl } from "./home/handlers/consume-pending-cards";
import { submitProgram as submitProgramImpl } from "./home/handlers/submit-program";
import { handleOpen as handleOpenImpl } from "./home/handlers/handle-open";
import { handleReveal as handleRevealImpl } from "./home/handlers/handle-reveal";
import { handleCopyIntoLibrary as handleCopyIntoLibraryImpl } from "./home/handlers/handle-copy-into-library";
import { handleDeleteSelected as handleDeleteSelectedImpl } from "./home/handlers/handle-delete-selected";
import { handleImportConfirm as handleImportConfirmImpl } from "./home/handlers/handle-import-confirm";
import { handleEntryPicked as handleEntryPickedImpl } from "./home/handlers/handle-entry-picked";
import { handleMoveItem as handleMoveItemImpl } from "./home/handlers/handle-move-item";
import { deleteItemWithBackup as deleteItemWithBackupImpl } from "./home/handlers/delete-item-with-backup";
import { applyRedirect as applyRedirectImpl } from "./home/handlers/apply-redirect";
import { finishRedirect as finishRedirectImpl } from "./home/handlers/finish-redirect";
import { handleRefreshTab as handleRefreshTabImpl } from "./home/handlers/handle-refresh-tab";
import { runHealthCheck as runHealthCheckImpl } from "./home/handlers/run-health-check";
import { submitPage as submitPageImpl } from "./home/handlers/submit-page";
import { handleDeletePage as handleDeletePageImpl } from "./home/handlers/handle-delete-page";
import { HomeFavAllModalSection } from "./home/fav-all-modal-section";
import { HomeActionModalsSection } from "./home/action-modals-section";
import { HomeBasicModalsSection } from "./home/basic-modals-section";
import { HomeCardGridSection } from "./home/card-grid-section";
import { HomeBulkBarSection } from "./home/bulk-bar-section";
import { HomeTabsBarSection } from "./home/tabs-bar-section";
import { HomeTopBarSection } from "./home/top-bar-section";
import { HomeDataHealthBanner } from "./home/data-health-banner";
import { HandleAudioPlayClickLogic as HandleAudioPlayClickLogicImpl } from "./home/handlers/handle-audio-play-click";
import { HandleSaveLogic as HandleSaveLogicImpl } from "./home/handlers/handle-save";
import { PersistLogic as PersistLogicImpl } from "./home/handlers/persist";
import { AddItemLogic as AddItemLogicImpl } from "./home/handlers/add-item";
import { DropOnCardLogic as DropOnCardLogicImpl } from "./home/handlers/drop-on-card";
import { DropOnTabLogic as DropOnTabLogicImpl } from "./home/handlers/drop-on-tab";
import { BulkFavoriteLogic as BulkFavoriteLogicImpl } from "./home/handlers/bulk-favorite";
import { HandleAddChoiceLogic as HandleAddChoiceLogicImpl } from "./home/handlers/handle-add-choice";
import { HandleAddFolderLinkLogic as HandleAddFolderLinkLogicImpl } from "./home/handlers/handle-add-folder-link";
import { HandleGameLinkLogic as HandleGameLinkLogicImpl } from "./home/handlers/handle-game-link";
import { HandleGameLinkPickedLogic as HandleGameLinkPickedLogicImpl } from "./home/handlers/handle-game-link-picked";
import { HandleCopyProgramLogic as HandleCopyProgramLogicImpl } from "./home/handlers/handle-copy-program";
import { HandleCopyFolderLogic as HandleCopyFolderLogicImpl } from "./home/handlers/handle-copy-folder";
import { ApplyHealthCleanupLogic as ApplyHealthCleanupLogicImpl } from "./home/handlers/apply-health-cleanup";
import { DeleteNodesLogic as DeleteNodesLogicImpl } from "./home/handlers/delete-nodes";

export default function HomePage({
  pageId = HOME_PAGE_ID,
  active = true,
}: {
  pageId?: string;
  active?: boolean;
}) {
  const navigate = useNavigate();
  const adaptiveTextColor = useAdaptiveTextColor();
  const toast = useDynamicIsland();
  const {
    tracks: audioTracks,
    isPlaying: audioIsPlaying,
    sourceMode: audioSourceMode,
    audioStopped,
    togglePlay: toggleAudioPlay,
    next: nextAudioTrack,
    prev: prevAudioTrack,
  } = useAudio();
  const [greetingText, setGreetingText] = useState("");
  /** 轮播列表（空 = 用自动问候） */
  const [greetingList, setGreetingList] = useState<string[]>([]);
  /**
   * greetingList 的同步镜像。
   * 用户名变更监听器只在挂载时注册一次，闭包里的 greetingList 永远是初始的 []
   * （后来加载出的自定义列表它看不到），要判断「有没有自定义问候语」必须读 ref。
   */
  const greetingListRef = useRef<string[]>([]);
  /** 当前显示列表里的第几条 */
  const [greetingIndex, setGreetingIndex] = useState(0);
  /** 首页问候语颜色（auto = 跟随背景明暗自适应；black / white / cyan 为设置页手动选的） */
  const [greetingColor, setGreetingColor] = useState<GreetingColor>(
    () => readGreetingSettingsSync().color
  );
  const greetingSettingsRef = useRef<GreetingSettings>(readGreetingSettingsSync());
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef("");

  // 管理员权限状态（仅 Windows 桌面环境有意义）
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [adminLoading, setAdminLoading] = useState(true);
  const [elevating, setElevating] = useState(false);

  useEffect(() => {
    void (async () => {
      const admin = await isAdmin();
      setIsAdminUser(admin);
      setAdminLoading(false);
    })();
  }, []);

  const handleElevate = async () => {
    setElevating(true);
    try {
      const r = await restartAsAdmin();
      if (r.ok) {
        // 提权成功：新实例会接管，旧窗口由后端自动关闭
        return;
      }
      // 用户拒绝 UAC 或环境不支持：给一次反馈，不要静默
      toast({
        title: "提权未完成",
        description: r.message,
        status: "warning",
        duration: 4000,
        isClosable: true,
      });
    } finally {
      setElevating(false);
    }
  };

  const handleAudioPlayClick = () => HandleAudioPlayClickLogicImpl({ toast, toggleAudioPlay });

  const handleAudioPrev = () => {
    if (audioStopped) {
      toast({
        title: "已停止播放音乐",
        description: "请先到 设置 → 音频 取消「停止播放音乐」",
        status: "warning",
        duration: 3000,
        isClosable: true,
      });
      return;
    }
    if (!prevAudioTrack()) {
      toast({ title: "播放失败，没有音乐", status: "warning", duration: 2500, isClosable: true });
    }
  };

  const handleAudioNext = () => {
    if (audioStopped) {
      toast({
        title: "已停止播放音乐",
        description: "请先到 设置 → 音频 取消「停止播放音乐」",
        status: "warning",
        duration: 3000,
        isClosable: true,
      });
      return;
    }
    if (!nextAudioTrack()) {
      toast({ title: "播放失败，没有音乐", status: "warning", duration: 2500, isClosable: true });
    }
  };

  const subColor = useColorModeValue("gray.600", "whiteAlpha.700");

  // 计算默认问候语（按时间段 + 用户名）
  const computeDefaultGreeting = () => getGreeting(new Date(), usernameRef.current).text;

  // 初始化：读取用户名、问候语列表
  useEffect(() => {
    (async () => {
      try {
        const custom = await store.get<string>("nexbox_home_username");
        if (custom && custom.trim()) {
          usernameRef.current = custom.trim();
        } else {
          const ls = localStorage.getItem("nexbox_home_username");
          if (ls && ls.trim()) {
            usernameRef.current = ls.trim();
          } else {
            usernameRef.current = await getSystemUsername();
          }
        }
      } catch {
        usernameRef.current = "";
      }

      // 读取轮播列表（store 权威）
      const settings = await loadGreetingSettings();
      // 兼容旧版单条自定义问候：列表为空但旧键有值时当作一条
      let list = settings.list;
      if (!list.length) {
        let legacy = "";
        try {
          legacy = (await store.get<string>(GREETING_STORE_KEY)) || "";
        } catch {
          legacy = "";
        }
        if (!legacy && !settingsFromFile) legacy = localStorage.getItem(GREETING_STORE_KEY) || "";
        const one = normalizeGreeting(legacy);
        if (one) list = [one];
      }

      greetingSettingsRef.current = { ...settings, list };
      setGreetingList(list);
      setGreetingIndex(0);
      setGreetingColor(settings.color ?? "auto");
      setGreetingText(list.length ? list[0] : computeDefaultGreeting());
    })();
  }, []);

  useEffect(() => {
    greetingListRef.current = greetingList;
  }, [greetingList]);

  /**
   * 轮播定时器。
   * 只有「列表 ≥ 2 条」才启动 —— 单条没有切换的意义（用户明确要求不切）。
   */
  useEffect(() => {
    if (isEditing || greetingList.length < 2) return;
    const intervalMs = normalizeInterval(greetingSettingsRef.current.interval) * 1000;
    const mode = greetingSettingsRef.current.mode;
    const timer = window.setInterval(() => {
      setGreetingIndex((cur) => {
        const next = nextGreetingIndex(cur, greetingList.length, mode);
        setGreetingText(greetingList[next] ?? "");
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [greetingList, isEditing]);

  // 每分钟刷新默认问候（仅在没有任何自定义问候时生效）
  useEffect(() => {
    if (greetingList.length > 0) return;
    const timer = setInterval(() => {
      setGreetingText(computeDefaultGreeting());
    }, 60000);
    return () => clearInterval(timer);
  }, [greetingList.length]);

  /**
   * 设置页改了问候语后同步到首页。
   * 首页是常驻挂载的，不监听就会「存了但界面还是旧的」。
   */
  useEffect(() => {
    const handler = () => {
      void (async () => {
        const settings = await loadGreetingSettings();
        greetingSettingsRef.current = settings;
        setGreetingList(settings.list);
        setGreetingColor(settings.color ?? "auto");
        setGreetingIndex(0);
        setGreetingText(
          settings.list.length ? settings.list[0] : computeDefaultGreeting()
        );
      })();
    };
    window.addEventListener("home-greetings-changed", handler);
    return () => window.removeEventListener("home-greetings-changed", handler);
  }, []);

  /**
   * 监听用户名变更：设置页改了「标题用户名」后，
   * 首页是常驻挂载的，不会重新执行上面的初始化 effect，
   * 若不监听就会出现「存盘了但界面还是旧名字」。
   */
  useEffect(() => {
    const handler = () => {
      void (async () => {
        try {
          const custom = await store.get<string>("nexbox_home_username");
          if (custom && custom.trim()) {
            usernameRef.current = custom.trim();
          } else {
            const ls = localStorage.getItem("nexbox_home_username");
          usernameRef.current = ls && ls.trim() ? ls.trim() : await getSystemUsername();
          }
        } catch {
          usernameRef.current = "";
        }
        // 没自定义问候语时，跟随新用户名刷新默认问候。
        // ⚠️ 不能写成「cur !== computeDefaultGreeting() 才替换」：getGreeting 内部带
        //    Math.random()（10% 彩蛋 / 40% 关怀语），每次调用都可能是不同文案，比较几乎恒为
        //    true → 永远保留旧用户名的问候，改名后标题用户名不更新。改成按列表是否为空判断。
        if (greetingListRef.current.length === 0) {
          setGreetingText(computeDefaultGreeting());
        }
      })();
    };
    window.addEventListener("home-username-setting-changed", handler);
    return () => window.removeEventListener("home-username-setting-changed", handler);
  }, []);

  // 进入编辑态时初始化草稿并聚焦输入框。
  // 编辑时暂停轮播，避免保存或删除时改到另一条问候语。
  useEffect(() => {
    if (!isEditing) return;
    // 编辑的是「当前正在显示的那条」：列表里就取对应项，否则就是自动问候
    setDraft(greetingList[greetingIndex] || greetingText);
    requestAnimationFrame(() => inputRef.current?.focus());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing]);

  const persistGreeting = async (value: string) => {
    try {
      if (value) {
        await store.set(GREETING_STORE_KEY, value);
        await store.save();
        localStorage.setItem(GREETING_STORE_KEY, value);
      } else {
        await store.delete(GREETING_STORE_KEY);
        await store.save();
        localStorage.removeItem(GREETING_STORE_KEY);
      }
    } catch {
      // store 不可用时至少保证 localStorage 生效
      if (value) localStorage.setItem(GREETING_STORE_KEY, value);
      else localStorage.removeItem(GREETING_STORE_KEY);
    }
  };

  /**
   * 首页快捷编辑：改的是「当前显示的这一条」。
   * - 列表为空：把输入内容作为第一条加入列表
   * - 列表有内容：替换当前 index 那条（留空则删除该条）
   * 更完整的多条管理在「设置 → 通用 → 问候语」里。
   */
  const handleSave = async () => HandleSaveLogicImpl({ computeDefaultGreeting, draft, greetingIndex, greetingList, greetingSettingsRef, persistGreeting, setGreetingIndex, setGreetingList, setGreetingText, setIsEditing });

  const handleCancel = () => setIsEditing(false);

  const handleReset = async () => {
    // 「恢复自动问候」= 清空整个列表
    const nextSettings: GreetingSettings = {
      list: [],
      interval: greetingSettingsRef.current.interval,
      mode: greetingSettingsRef.current.mode,
      color: greetingSettingsRef.current.color,
    };
    await saveGreetingSettings(nextSettings);
    await persistGreeting("");
    greetingSettingsRef.current = nextSettings;
    setGreetingList([]);
    setGreetingIndex(0);
    setGreetingText(computeDefaultGreeting());
    setDraft("");
    setIsEditing(false);
    window.dispatchEvent(new CustomEvent("home-greetings-changed"));
  };

  const greeting = greetingText || "你好";
  const { main: greetingMain, emoji: greetingEmoji } = splitEmojiBlock(greeting);
  // 问候语文字颜色：auto 走原来的背景自适应；选了黑/白/青就固定用所选颜色（带顺滑过渡）
  const greetingDisplayColor =
    greetingColor === "auto" ? adaptiveTextColor.text : GREETING_COLOR_VALUES[greetingColor];
  const greetingDisplayShadow =
    greetingColor === "auto"
      ? adaptiveTextColor.shadow
      : greetingColor === "white"
        ? "0 2px 6px rgba(0,0,0,0.38)"
        : greetingColor === "black"
          ? "0 1px 2px rgba(255,255,255,0.18)"
          : "0 2px 6px rgba(0,0,0,0.32)";

  /* ------------------------------------------------------------------ */
  /*                        程序启动器（分页 + 卡片）                      */
  /* ------------------------------------------------------------------ */

  const [data, setData] = useState<LauncherData | null>(null);
  // 「添加程序 / 目录 / 资源」的灵动岛进度（开始立即显示，失败换成错误图标）
  const addProgress = useAddProgress();
  // 工具栏 / 标签 / 按钮的皮肤：跟着 液态玻璃 / 毛玻璃 / 纯色 + 主题色走
  const t = useThemeSurface();
  /**
   * `data` 的实时镜像。
   *
   * 为什么需要：异步回调（批量建卡、刷新收尾）里拿到的 `data` 是**闭包快照**，
   * 可能是几秒前的旧值。用 ref 拿最新值，避免「基于旧数据重建 → 覆盖掉
   * 用户在等待期间做的改动」。
   */
  const dataRef = useRef<LauncherData | null>(null);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  /** 当前小分页（标签） */
  const [activeTabId, setActiveTabId] = useState<string>(DEFAULT_TAB_ID);

  const [programModal, setProgramModal] = useState<
    { mode: "create"; item: null } | { mode: "edit"; item: LauncherItem } | null
  >(null);
  const [pageModal, setPageModal] = useState<
    | { mode: "create"; page: null }
    | { mode: "edit"; scope: "big"; page: LauncherPage }
    | { mode: "edit"; scope: "small"; page: LauncherPage; tab: LauncherTab }
    | null
  >(null);
  const [pendingDelete, setPendingDelete] = useState<{ kind: "item"; item: LauncherItem } | null>(
    null
  );
  /** 删除分页弹窗（选分页 → 二次确认 → 真删） */
  const [deletePageOpen, setDeletePageOpen] = useState(false);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  /**
   * 启动的**同步锁**（双击去重）。
   *
   * 为什么不能用 `launchingId` state 挡双击：
   *   用户实测双击 → 日志里出现两条 `card:open` + 后端启动两遍。
   *   原因是 `setLaunchingId` 是**异步**的：两次 mousedown 间隔约 50ms，
   *   都发生在 React 完成重渲染之前，第二次读 `launchingId` 还是旧值 `null`，
   *   `if (launchingId) return` 根本没拦住。
   *
   * ref 是同步写入的 —— 第一次点击当场写进去，第二次点击立刻读到，能拦住。
   *
   * 为什么是**按路径 + 1 秒窗口**而不是「全局布尔」：
   *   1. 用户可能同时开两个不同程序（先点 A 再马上点 B），全局锁会误拦 B；
   *   2. 只加"clicking"布尔的话，`await` 一返回就解锁，1.2 秒后双击的第二下
   *      仍然能穿过来（启动调用本身只要几十毫秒）。用户明确要求的是
   *      **「一秒内不管点击多少下只启动一下」**，所以要记时间戳而不是布尔。
   */
  const lastLaunchRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  /** 「点路径行定位」的同步锁，和上面同一个道理（独立 ref，两种动作互不干扰） */
  const lastRevealRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });

  /** 启动器设置：非程序文件的打开方式 + 添加时是否复制 */
  const [prefs, setPrefs] = useState<LauncherPrefs>(() => readPrefsSync());

  /**
   * 切换极简模式（只影响非首页分页）。
   * 内存立刻更新，store + 镜像由 savePrefs 负责，重启后保持。
   */
  const toggleMinimalMode = useCallback(() => {
    setPrefs((cur) => {
      const next = { ...cur, minimalMode: !cur.minimalMode };
      void savePrefs(next);
      return next;
    });
  }, []);
  /** 批量勾选（换电脑后一次清掉一堆失效条目用） */
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  /** 批量删除的二次确认（一次删好几个，不能点了就删） */
  const [bulkConfirm, setBulkConfirm] = useState(false);
  /** 内置查看器当前打开的文件 */
  const [viewerItem, setViewerItem] = useState<LauncherItem | null>(null);
  /**
   * 打开失败详情（系统默认程序打不开时弹窗，带「复制错误」和「用内置查看器打开」）。
   *
   * 为什么要弹窗而不是 toast：用户需要把**完整错误原文**发出去让别人分析，
   * toast 几秒就消失、文字还截断，根本没法复制。
   */
  const [openFailure, setOpenFailure] = useState<OpenFailure | null>(null);
  /**
   * 「复制目录」第一步：选入口。
   *
   * 现在的流程（用户明确要求「先全部选完之后再开始复制」）：
   *   选目录 → 扫源目录列候选 → 选入口 → 选「立即复制」或「加入队列」
   * 复制是**最后一步**，不在选目录时就开拷（那样十几分钟里啥也干不了）。
   */
  const [entryPicker, setEntryPicker] = useState<{
    /** 源目录绝对路径 */
    dir: string;
    /** 源目录名 */
    name: string;
    /** 正在扫候选 */
    scanning: boolean;
    /** 扫到的候选 */
    candidates: EntryCandidate[];
    /** 目录里真实文件总数 */
    total: number;
    /** 超出上限没返回的数量 */
    hidden: number;
    /** 扫描失败原因 */
    error: string;
    /** 目录总体积（整目录任务的估算） */
    bytes: number;
    /**
     * bytes 是不是「没数完的下限」。
     *
     * 后端数目录体积有 2 秒上限（否则选 C:\Windows 会把这次 IPC 拖死几分钟），
     * 超时就返回已数到的值 + partial=true。这里要一路带到界面和批量队列里：
     *   · 弹窗显示「≥ X」而不是「X」
     *   · 队列任务的 bytes 只是估算，磁盘检查本来就允许偏小（不够时复制自己会报错），
     *     但不能让用户以为那是精确值
     */
    bytesPartial?: boolean;
  } | null>(null);
  const [copying, setCopying] = useState(false);

  /**
   * 「导入目录」向导：用户选了目录后先扫描再让他决定怎么加（见
   * import-folder-modal.tsx）。null = 弹窗关着。
   */
  const [importFolder, setImportFolder] = useState<{
    path: string;
    /** true = 把文件拷进 library 再建卡（彻底独立）；false = 引用原目录（能同步） */
    copyIntoLibrary?: boolean;
  } | null>(null);
  /** 用户点了取消导入 */
  const importCancelRef = useRef(false);
  /** 「+ 添加」选择面板是否展开（合并了原来的 复制程序/复制目录/导入目录 三个入口） */
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  /** 排序菜单是否展开（一个分页只有一个按钮，所以用简单布尔） */
  const [sortMenuOpen, setSortMenuOpen] = useState(false);

  /* ---- 这次新增的交互状态 ---- */

  /** ⋮ 菜单 / 右键菜单：锚点 + 目标卡片（null = 关着） */
  const [menuState, setMenuState] = useState<{
    item: LauncherItem;
    owner: ItemOwner;
    anchor: { x: number; y: number };
    favoriteMode?: boolean;
  } | null>(null);

  /** 重定向：第一步选路径 */
  const [redirectTarget, setRedirectTarget] = useState<{
    item: LauncherItem;
    owner: ItemOwner;
  } | null>(null);
  /** 重定向：复制型卡片的二次确认 */
  const [redirectConfirm, setRedirectConfirm] = useState<{
    item: LauncherItem;
    owner: ItemOwner;
    value: RedirectValue;
  } | null>(null);
  const [redirectBusy, setRedirectBusy] = useState(false);
  const [redirectError, setRedirectError] = useState("");
  /**
   * 目录型重定向的收尾上下文。
   * 目录里有多个 exe 时会弹「挑主程序」，用户点完才有主程序路径 ——
   * 那份上下文只能临时存这里（用 state 会触发多余重渲染）。
   */
  const pendingRedirectRef = useRef<{
    item: LauncherItem;
    owner: ItemOwner;
    value: RedirectValue;
    copiedDirRel: string;
    oldPath: string;
  } | null>(null);

  /** 移动卡片到别的分页 */
  const [moveTarget, setMoveTarget] = useState<{ item: LauncherItem; owner: ItemOwner } | null>(null);

  /** 全量体检 */
  const [healthOpen, setHealthOpen] = useState(false);
  const [healthRunning, setHealthRunning] = useState(false);
  const [healthIssues, setHealthIssues] = useState<HealthIssue[]>([]);
  const [healthChecked, setHealthChecked] = useState(0);

  /** Ctrl+K 搜索 */
  const [searchOpen, setSearchOpen] = useState(false);

  /** 最近使用（只存 localStorage，丢了不影响数据） */
  const [recent, setRecent] = useState<RecentEntry[]>(() => readRecentSync());

  /** 失效卡片：path 集合（描红 + 点击给提示） */
  const [missingPaths, setMissingPaths] = useState<Set<string>>(() => new Set());

  /** 收藏区是否折叠（默认展开；收藏多时用户可能想收起来） */
  const [favCollapsed, setFavCollapsed] = useState(false);
  /** 「全部收藏」大视图（点九宫格右下角小箭头打开） */
  const [favAllOpen, setFavAllOpen] = useState(false);

  /**
   * 拖拽：正在被拖的卡片 + 它原来的位置。
   * 拖拽是纯前端交互，不写进数据；松手时才改 JSON。
   */
  const [dragging, setDragging] = useState<{ item: LauncherItem; owner: ItemOwner } | null>(null);

  // 设置页改了「打开方式 / 添加时复制」要立刻生效（首页常驻挂载，不重挂）
  useEffect(() => {
    void (async () => setPrefs(await loadPrefs()))();
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<LauncherPrefs>).detail;
      if (detail?.fileOpenMode) setPrefs(detail);
      else void loadPrefs().then(setPrefs);
    };
    window.addEventListener(LAUNCHER_PREFS_CHANGED, handler);
    return () => window.removeEventListener(LAUNCHER_PREFS_CHANGED, handler);
  }, []);

  // 设置页（如「一键补全图标」「清理缩略图缓存」）直接写 程序列表.json 后，
  // 常驻的首页必须同步内存；否则用户回首页任意操作一次 persist，
  // 就会用旧快照覆盖掉设置页刚写进磁盘的结果。
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<LauncherData>).detail;
      if (!detail || !Array.isArray(detail.pages)) return;
      dataRef.current = detail;
      setData(detail);
    };
    window.addEventListener(LAUNCHER_DATA_RELOAD, handler);
    return () => window.removeEventListener(LAUNCHER_DATA_RELOAD, handler);
  }, []);

  // 首次加载：文件（权威）→ localStorage 镜像 → 空数据
  //
  // ⚠️ 这个 effect 用到的 dataHealthyRef / setDataHealthy / setDataProblem
  //    必须在它**之前**声明（下面紧跟着的那几个）—— 否则 const 的暂时性死区
  //    会让首次加载直接抛 ReferenceError，整个首页白屏。
  /** 磁盘上的 程序列表.json 是否健康（false = 只读保护模式） */
  const [dataHealthy, setDataHealthy] = useState(true);
  /** 不健康的原因 + 备份位置（界面上明确告诉用户） */
  const [dataProblem, setDataProblem] = useState<{
    message: string;
    quarantinePath: string;
  } | null>(null);
  /** dataHealthy 的同步镜像（persist 里要同步读，state 是异步的） */
  const dataHealthyRef = useRef(true);

  useEffect(() => {
    void (async () => {
      const loaded = await loadLaunchers();
      setData(loaded.data);
      setActiveTabId(
        loaded.data.lastTabId || loaded.data.pages[0]?.tabs?.[0]?.id || DEFAULT_TAB_ID
      );
      // 文件存在但读不出来：进只读保护模式，并把现场告诉用户。
      // 这一步是整个程序最重要的一道闸 —— 不拦的话，用户下一次任意操作
      // 都会把这份兜底空数据写成新的权威文件，上百张卡永久消失。
      dataHealthyRef.current = loaded.healthy;
      setDataHealthy(loaded.healthy);
      if (!loaded.healthy) {
        setDataProblem({
          message: loaded.problem || "程序列表.json 读不出来",
          quarantinePath: loaded.quarantinePath,
        });
        flog("data:unhealthy", {
          problem: loaded.problem,
          quarantinePath: loaded.quarantinePath,
        });
      }
    })();
  }, []);

  /** 当前大分页：路由给了就用路由的，找不到（被删/手改 URL）就回主页 */
  const activePage = useMemo<LauncherPage | null>(() => {
    if (!data) return null;
    return data.pages.find((p) => p.id === pageId) ?? data.pages[0] ?? null;
  }, [data, pageId]);

  // URL 里的大分页不存在 → 悄悄回主页，别让用户停在一张空白页上
  useEffect(() => {
    if (!data) return;
    if (pageId !== HOME_PAGE_ID && !data.pages.some((p) => p.id === pageId)) {
      navigate("/", { replace: true });
    }
  }, [data, pageId, navigate]);

  const tabs = activePage?.tabs ?? [];

  /** 当前小分页（标签）：记着的那个不在当前大分页里就退回第一个 */
  const activeTab = useMemo<LauncherTab | null>(() => {
    if (!tabs.length) return null;
    return tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  }, [tabs, activeTabId]);

  // 换大分页 / 换标签时清空勾选。
  // 侧边栏切换是路由跳转，不走 handleSwitchPage，所以这里必须兜一刀：
  // 留着上一页的 id 会让操作条在新页上显示「已选 0 个」（有工具栏、没内容），
  // 再切回来又把这个 id 算进「已选 N 个」，和眼前勾着的卡片对不上。
  useEffect(() => {
    setSelectedIds(new Set());
  }, [activePage?.id, activeTab?.id]);

  /** 统一写盘：先更新内存（界面立刻响应），再落盘；失败要告诉用户 */
  /**
   * 统一写盘入口。
   *
   * ⚠️ 两条铁律（改这里之前务必读完）：
   *
   * 1. **必须串行化**。`saveLaunchers` 是异步写文件，两个并发的 persist 完成顺序
   *    不保证 —— 后返回的旧快照会把先返回的新快照覆盖掉。实测表现：
   *    连点两张卡收藏，重启后只有后一次生效；拖拽排序紧接刷新，排序结果被
   *    刷新结果覆盖。所以所有写盘都排进同一条 Promise 链。
   *
   * 2. **返回 ok，调用方必须检查**。以前这里失败只弹 toast，于是
   *    「删分页」照删磁盘副本、「批量建卡」照清待建清单 —— 都是不可恢复的操作。
   *
   * 3. **保护模式下拒绝写盘**。磁盘上的 程序列表.json 存在但读不出来时
   *    （空文件 / 编码坏 / JSON 坏），写盘等于用兜底的空数据覆盖用户唯一的数据源。
   */
  const writeChainRef = useRef<Promise<unknown>>(Promise.resolve());

  const persist = useCallback(
    (arg0) => PersistLogicImpl({ dataHealthyRef, dataRef, setData, toast, writeChainRef }, arg0),
    [toast]
  );

  /**
   * 改某个大分页（返回新数据，不落盘）。
   *
   * ⚠️ 基底用 `dataRef.current`（实时镜像）而不是闭包里的 `data`。
   *    长操作（导入目录、批量复制、刷新）await 几秒到几分钟，
   *    期间用户可能已经改过数据 —— 从闭包快照展开会把那些改动整体覆盖掉。
   */
  const patchPage = useCallback(
    (targetId: string, patch: (page: LauncherPage) => LauncherPage): LauncherData | null => {
      const base = dataRef.current ?? data;
      if (!base) return null;
      return {
        ...base,
        pages: base.pages.map((p) => (p.id === targetId ? patch(p) : p)),
      };
    },
    [data]
  );

  /** 改某个小分页里的条目（基底同样是 dataRef，理由见上） */
  const patchTab = useCallback(
    (
      tabId: string,
      patch: (tab: LauncherTab) => LauncherTab,
      pageIdOverride?: string
    ): LauncherData | null => {
      const base = dataRef.current ?? data;
      if (!base) return null;
      const targetPageId = pageIdOverride ?? activePage?.id;
      if (!targetPageId) return null;
      const page = base.pages.find((p) => p.id === targetPageId);
      if (!page) return null;
      if (!page.tabs.some((t) => t.id === tabId)) return null;
      return {
        ...base,
        pages: base.pages.map((p) =>
          p.id === targetPageId
            ? { ...p, tabs: p.tabs.map((t) => (t.id === tabId ? patch(t) : t)) }
            : p
        ),
      };
    },
    [data, activePage?.id]
  );

  /** 切小分页（标签）：只改内存 + 记住位置 */
  const handleSwitchTab = (tabId: string) => {
    if (!data || tabId === activeTab?.id) return;
    setActiveTabId(tabId);
    setSelectedIds(new Set());
    void persist({ ...data, lastPageId: activePage?.id ?? HOME_PAGE_ID, lastTabId: tabId });
  };

  /* ---- 程序：增 / 改 / 删 / 启动 ---- */

  /**
   * 消费「批量复制留下的待建卡片」。
   *
   * 为什么要有这个中转：批量复制在「设置 → 批量」页面做，但卡片数据
   * （`程序列表.json`）归首页管。让设置页直接改首页数据会造成两个 owner
   * 同时写同一个 JSON → 互相覆盖丢卡片。
   *
   * 所以批量页只负责「拷 + 登记待办」，首页负责建卡。
   *
   * ⚠️ 触发方式必须是「事件 + 首次挂载」两条，**不能只用挂载**（踩过的真 Bug）：
   *   首页在 App.tsx 里是常驻的（切到设置页只是 display:none，不卸载），
   *   所以「挂载时读一次」只能覆盖程序启动那一刻。用户启动后再去批量复制，
   *   回首页时 effect 根本不会重跑 → **一张卡都不建**，只有重启才出现。
   *   现在批量页 pushPendingCards() 会派发 PENDING_CARDS_READY 事件，
   *   这里监听即可，跟挂载时机彻底无关。
   *
   * 并发保护：用 `consumingRef` 防止「事件和首次挂载同时触发」时跑两遍
   * （虽然 loadPendingCards + clearPendingCards 本身幂等，但两遍会抽两次图标、
   *  弹两次 toast）。注意它**不阻断后续调用**，只是防重入。
   */
  const consumingRef = useRef(false);

  const consumePendingCards = useCallback(async () => consumePendingCardsImpl({ activePage, activeTab, consumingRef, data, dataRef, patchTab, persist, toast }), [data, activePage?.id, activeTab?.id]);

  // ① 首次数据就绪时消费一次（覆盖「上次没消费完就退出了」的情况）
  useEffect(() => {
    if (!data) return;
    void consumePendingCards();
  }, [data !== null]);

  // ② 批量页复制完会派发事件 —— 这是主路径（首页常驻，不能靠重挂载）
  useEffect(() => {
    const handler = () => {
      void consumePendingCards();
    };
    window.addEventListener(PENDING_CARDS_READY, handler);
    return () => window.removeEventListener(PENDING_CARDS_READY, handler);
  }, [consumePendingCards]);

  /** 往当前小分页塞一张卡片（添加/复制/挑主程序都走这里，也会记日志） */
  const addItem = (arg0, arg1) => AddItemLogicImpl({ activePage, activeTab, data, patchTab, persist, toast }, arg0, arg1);

  const submitProgram = async (arg0) => submitProgramImpl({ activePage, activeTab, addItem, data, dataRef, persist, prefs, programModal, setData, setProgramModal, toast }, arg0);

  /**
   * 点卡片打开：
   *   - 程序 → 直接启动
   *   - 图片/视频/文档 → 看设置里选的是「系统默认」还是「程序内置查看器」
   *
   * @param opts.skipDedupe 跳过一次「1 秒双击去重」。
   *   只有「内置查看器 → 用系统程序打开」这一个入口需要它，原因见下面那段说明。
   */
  const handleOpen = async (arg0, arg1 = {}) => handleOpenImpl({ dataRef, lastLaunchRef, launchingId, missingPaths, prefs, runningPlan, setLaunchingId, setMissingPaths, setOpenFailure, setProgressName, setRecent, setViewerItem, studio, toast, virtualBusy }, arg0, arg1);

  /**
   * 「定位 / 打开路径」——点卡片上的路径那一行、或菜单里的「在文件夹中打开」都走这里。
   *
   * ⚠️ 这里**必须按卡片类型分流**，不能一刀切用 revealInFolder：
   *
   *   目录卡（isDir:true）
   *     → openFolder      → `explorer <目录>`
   *       直接进入这个目录。用户点的是这个目录的路径，想看的就是它里面的东西。
   *
   *   文件/程序卡
   *     → revealInFolder  → `explorer /select, <文件>`
   *       停在这个文件所在的目录并选中它。文件没有"自己里面"可进，这才是对的行为。
   *
   * 历史 Bug（用户反复报过）：
   *   以前这里不管三七二十一都用 revealInFolder，于是目录卡点路径行
   *   打开的是**父目录**（`/select,` 的语义就是"停在父目录并选中"），
   *   用户看到的现象是「我点这个目录的路径，结果它给我打开了上一级」。
   *
   *   注意：点**卡片主体**走的是 handleOpen → openFolder，那条路一直是对的，
   *   所以这个 Bug 只在「点路径行」和「菜单项」两个入口复现 —— 别只修一处。
   */
  const handleReveal = async (arg0) => handleRevealImpl({ lastRevealRef, studio, toast }, arg0);

  /**
   * 把一张**引用卡**转成**副本卡**（复制进程序目录）。
   *
   * 用户场景（原话）：
   *   「我为了方便把工作区复制到程序内部，然后把几个框架引用的工作区路径改成内部，
   *    原来的工作区已经彻底被我删干净了。我不会一次存两份。」
   *
   * 也就是：先建了引用卡，事后才决定"我要的是副本，不是引用"。
   * 没有这个入口的话只能删掉重建，还会丢掉图标 / 角标 / 收藏这些手工设置。
   *
   * 转换后的变化：
   *   path         → library 里的副本（相对路径）
   *   copied       → true
   *   originalPath → 记住原位置（仅追溯用，不参与打开）
   *   icon/名字/收藏/角标/参数 → **全部原样保留**
   *
   * ⚠️ 转换完这张卡就彻底脱离源目录了。如果它原本是某个 source 的自动卡，
   *    还要把它记进 source.ignored —— 否则下次刷新会拿源目录来比，
   *    发现"这个路径的卡片不见了"（path 变了）就补一张新的，变成两张。
   */
  const handleCopyIntoLibrary = async (arg0) => handleCopyIntoLibraryImpl({ data, dataRef, menuState, persist, setCopying, setData, setMenuState, toast }, arg0);

  /* ---- 批量勾选 ---- */

  const toggleSelect = (item: LauncherItem) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  };

  const selectedItems = (activeTab?.items ?? []).filter((it) => selectedIds.has(it.id));

  /* ------------------------------------------------------------------ */
  /*                       拖拽排序 / 拖拽搬家                            */
  /* ------------------------------------------------------------------ */

  const beginDrag = (item: LauncherItem) => {
    if(item.locked||options.locked)return;
    if (!data) return;
    const owner = findItemOwner(data, item.id);
    if (owner) setDragging({ item, owner });
  };

  /**
   * 把拖着的卡片放到「当前小分页的某个位置」。
   *
   * ⚠️ 参数是**目标卡片的 id**，不是数组下标。
   * 因为界面上的顺序可能是「按名字/大小排过序」的视图顺序，
   * 和数据里真实的添加顺序（activeTab.items）不一样 ——
   * 直接拿下标去 splice 会插到完全无关的位置。这里按 id 反查真实下标。
   *
   * 三种情况要分开处理：
   *   1. 同一个标签内拖动 → 纯排序
   *   2. 拖到别的标签 / 别的分页 → 搬家（从原位置删掉，插到目标位置）
   *   3. 拖到自己身上 → 什么都不做
   */
  const dropOnCardById = (targetItemId: string) => {
    if (!data || !dragging || !activePage || !activeTab) return;
    const targetIndex = activeTab.items.findIndex((it) => it.id === targetItemId);
    if (targetIndex < 0) {
      setDragging(null);
      return;
    }
    dropOnCard(targetIndex);
  };

  const dropOnCard = (arg0) => DropOnCardLogicImpl({ activePage, activeTab, data, dragging, persist, rememberSourceAfterMove, setDragging, toast }, arg0);

  /** 拖到某个小分页标签上 = 追加到那个标签末尾 */
  /**
   * 把「从某个标签移走的卡片」记进那个标签的删除记忆。
   *
   * ⚠️ 搬家（移动到其它分页 / 拖到别的标签）时必须调用，否则：
   * 原标签下次刷新发现「目录里还有这文件、卡片里没有」→ 重新建一张加回来
   * → 同一文件出现两张卡（原标签一张 + 目标标签一张），每次刷新继续积累。
   *
   * 三个搬家入口都要用：handleMoveItem、dropOnTab、dropOnCard(跨标签分支)。
   */
  const rememberSourceAfterMove = (
    d: LauncherData,
    from: { pageId: string; tabId: string },
    item: LauncherItem
  ): LauncherData => {
    const page = d.pages.find((p) => p.id === from.pageId);
    const tab = page?.tabs.find((t) => t.id === from.tabId);
    const remembered = rememberDeletions(tab?.source, [item]);
    if (!remembered || remembered === tab?.source) return d;
    return {
      ...d,
      pages: d.pages.map((p) =>
        p.id !== from.pageId
          ? p
          : {
              ...p,
              tabs: p.tabs.map((t) =>
                t.id !== from.tabId ? t : { ...t, source: remembered }
              ),
            }
      ),
    };
  };

  const dropOnTab = (arg0, arg1) => DropOnTabLogicImpl({ data, dragging, persist, rememberSourceAfterMove, setDragging, toast }, arg0, arg1);

  /* ---- 小分页（标签）拖拽排序 ---- */

  /** 正在拖的标签 id（和卡片的 dragging 是两个独立的东西） */
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);

  /** 把 tabId 移到 targetIndex 位置 */
  const reorderTabs = (tabId: string, targetIndex: number) => {
    if (!data || !activePage) return;
    const fromIndex = activePage.tabs.findIndex((t) => t.id === tabId);
    if (fromIndex < 0 || fromIndex === targetIndex) return;

    const nextTabs = [...activePage.tabs];
    const [moved] = nextTabs.splice(fromIndex, 1);
    // splice 之后再插：往后拖时目标下标要减 1（否则会差一位）
    const insertAt = Math.max(0, Math.min(nextTabs.length, fromIndex < targetIndex ? targetIndex - 1 : targetIndex));
    nextTabs.splice(insertAt, 0, moved);

    const next = patchPage(activePage.id, (page) => ({ ...page, tabs: nextTabs }));
    if (next) void persist(next);
  };

  /** 批量收藏 / 取消收藏（勾一堆再一次性操作，比一张张点快） */
  const bulkFavorite = (arg0) => BulkFavoriteLogicImpl({ activePage, activeTab, data, persist, selectedIds, setSelectedIds, toast }, arg0);

  const handleDeleteSelected = () => handleDeleteSelectedImpl({ activeTab, data, dataRef, patchTab, persist, prefs, selectedIds, selectedItems, setBulkConfirm, setData, setPendingDelete, setRecent, setSelectedIds, toast });

  /* ---- 复制程序 / 复制目录 ---- */

  /**
   * 「+ 添加」面板选了「添什么」+「怎么存」之后的分发。
   *
   * 两个维度：
   *   添什么 (AddChoice)   file | folder | contents
   *   怎么存 (AddStorage)  link = 引用原位置（能跟目录同步）
   *                        copy = 拷一份进 library（彻底独立，跟原位置再无关系）
   *
   * 组合后的行为：
   *
   *   file + link      → ProgramModal（选一个文件，记录它的原路径）
   *   file + copy      → handleCopyProgram（选一个文件，拷进 library）
   *   folder + link    → 建 1 张「指向原目录」的文件夹卡
   *   folder + copy    → handleCopyFolder（整个目录拷进 library，再问指向整个还是某个 exe）
   *   contents + link  → 导入向导（引用模式，能自动同步）
   *   contents + copy  → 导入向导（复制模式，先把每个文件拷进 library 再建卡）
   *   game + link      → 选目录 → 挑启动脚本 → 建引用卡（工作目录 = 脚本所在文件夹）
   *   game + copy      → handleCopyFolder（整个目录拷进 library，卡片指向挑中的脚本）
   *
   * ⚠️ 用户对「复制」的语义要求非常明确：
   *   「复制完了之后，内部和复制的原路径已经没有任何关系了。
   *    原工作区已经彻底被我删干净了，我不会一次存两份。」
   *   → 复制出来的卡片 `copied: true` + `path` 指向 library 副本，
   *     并且**不绑 source**（刷新永远不碰它）。
   */
  /**
   * 「+ 添加」面板的同步闸门。
   *
   * ⚠️ 以前面板的 busy 绑的是 `copying`，而各分支一弹出系统对话框就把它置回
   *    false（`handleCopyFolder` 在 setEntryPicker 之后立刻 finally）。
   *    真正需要防连点的窗口里 busy 恒为 null，AddMenu 里的 `if (busy) return`
   *    形同虚设 —— 连点两次会并发拉起两个系统文件对话框，
   *    后一次的 setEntryPicker 覆盖前一次，前一次的扫描结果被丢弃。
   *    用 ref 是因为它**同步**生效：setCopying 是异步的，拦不住同一批渲染内的第二次点击。
   */
  const addBusyRef = useRef(false);

  const handleAddChoice = (arg0, arg1) => HandleAddChoiceLogicImpl({ addBusyRef, handleAddFolderLink, handleCopyFolder, handleCopyProgram, handleGameLink, handleImportFolder, setProgramModal }, arg0, arg1);

  /**
   * 「一整个文件夹 + 引用」：建一张指向原目录的文件夹卡。
   *
   * 和「复制目录」的区别只有一个：**不拷贝**，卡片 path 就是原目录。
   * 引用模式下这个分页不绑 source —— 它就是一张"打开这个目录"的快捷方式，
   * 目录内容变了卡片本身也不会变（要同步请用「文件夹里的东西」那个选项）。
   */
  const handleAddFolderLink = async () => HandleAddFolderLinkLogicImpl({ addBusyRef, addItem, addProgress, copying, data, toast });

  /**
   * 「游戏或项目 + 引用」：选目录 → 挑里面的启动脚本 → 建一张**引用卡**。
   *
   * 和「复制目录」（handleCopyFolder）用的是同一个扫描/挑入口弹窗
   * （EntryPickerModal），但 mode="link"：不复制任何东西，
   * 卡片直接指向原脚本，**工作目录 = 脚本所在文件夹** ——
   * 游戏/项目的启动脚本几乎都靠相对路径找资源，cwd 不对一启动就崩。
   */
  const [gameLink, setGameLink] = useState<{
    dir: string;
    name: string;
    scanning: boolean;
    candidates: EntryCandidate[];
    total: number;
    hidden: number;
    error: string;
  } | null>(null);

  const handleGameLink = async () => HandleGameLinkLogicImpl({ addBusyRef, data, setGameLink });

  /** 给启动脚本建引用卡的公共尾部：手动选文件和列表挑入口最后都汇到这里 */
  const addGameLinkCard = async (scriptPath: string, fallbackName: string) => {
    if (!addProgress.start()) {
      toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
      return;
    }
    // 工作目录 = 脚本所在文件夹（不是程序根，也不是用户选的目录根 ——
    // 有些入口在子目录里，比如 bin\launch.bat，cwd 必须跟着脚本走）
    const scriptDir = scriptPath.replace(/[\\/][^\\/]+$/, "") || scriptPath;
    const isProgram = isExecutablePath(scriptPath);
    const ic = isProgram ? await extractProgramIcon(scriptPath) : null;
    addItem(
      {
        id: createId("item"),
        name: fallbackName,
        path: scriptPath,
        kind: isProgram ? "program" : "file",
        workDir: scriptDir,
        icon: ic && ic.ok ? ic.url : undefined,
      },
      `「${fallbackName}」已添加（引用原位置，不占空间；工作目录 = ${scriptDir}）`
    );
    addProgress.update(100, fallbackName);
    addProgress.finish(true);
  };

  const handleGameLinkPicked = async (arg0) => HandleGameLinkPickedLogicImpl({ addGameLinkCard, addItem, addProgress, gameLink, setGameLink, toast }, arg0);

  /**
   * 「复制程序」：其实不只能复制程序，也可以复制资源文件
   * （图片、视频、psd、zip、模型…），统一复制进 library/。
   *
   * 关键区别在「点开时怎么处理」：
   *   - 可执行文件（exe/lnk/bat…） → kind="program"，点一下直接启动
   *   - 其它资源文件               → kind="file"，点开走设置里选的打开方式
   *     （系统默认程序 / 程序内置查看器），并在提示里说清楚当前用的是哪种。
   */
  const handleCopyProgram = async () => HandleCopyProgramLogicImpl({ addBusyRef, addItem, addProgress, copying, data, prefs, setCopying, toast });

  /**
   * 「导入目录」第一步：选目录 → 打开向导。
   *
   * 和「复制目录」的区别（两个按钮并存，因为解决的是不同问题）：
   *   - 复制目录：把整个目录**拷进 library**，然后建 1 张卡（随拷随用）
   *   - 导入目录：**引用原目录**，按用户选的粒度拆成 N 张卡，并且能自动刷新同步
   */
  const handleImportFolder = async (copyIntoLibrary = false) => {
    if (!data || copying || addBusyRef.current) return;
    addBusyRef.current = true;
    try {
      const picked = await pickFolder();
      if (!picked.ok) return;
      setImportFolder({ path: picked.path, copyIntoLibrary });
    } finally {
      // 向导已经打开，后续由向导自己管；这里放开闸门让用户还能取消重选
      addBusyRef.current = false;
    }
  };

  /**
   * 「导入目录」第二步：用户选好方式，真正生成卡片。
   *
   * 顺序很重要：
   *   1) 先造卡片（纯内存，可能花几秒，带进度）
   *   2) 一次性写进数据并落盘
   *   3) 落盘成功才给成功提示
   * 不能先提示成功再写盘 —— 写盘失败时用户会以为加上了。
   */
  const handleImportConfirm = async (arg0) => handleImportConfirmImpl({ activePage, activeTab, addProgress, data, importCancelRef, importFolder, patchTab, persist, setImportFolder, toast }, arg0);

  /**
   * 「复制目录」第一步：选目录 → **扫源目录列出入口候选** → 弹窗让用户挑。
   *
   * ⚠️ 这一步**不复制**。复制是最后一步（用户明确要求：
   *    「先全部选完之后再开始复制，不然太慢了」）。
   *
   * 为什么扫源目录而不是等复制完扫副本：
   *   1. 不用先等十几分钟才能选入口；
   *   2. 源目录还在，能列出全部文件类型（不只是 exe）。
   * 扫一层是纯读操作，几百毫秒。
   */
  const handleCopyFolder = async () => HandleCopyFolderLogicImpl({ addBusyRef, copying, data, setCopying, setEntryPicker });

  /**
   * 用户在入口弹窗里选完了。
   *
   * 三种结果 × 两种模式（上面的类型已经把这个组合穷举了）：
   *   entry + now    → 立刻复制这个目录，卡片指向选中的入口
   *   entry + queue  → 只入队，不复制
   *   folder + now   → 立刻复制，卡片指向整个目录
   *   folder + queue → 只入队，整目录卡
   *   manual         → 走「手动选其它文件」，不复制目录
   *   null           → 取消
   *
   * 还要处理一个分支：如果这次是**重定向**流程（pendingRedirectRef 有值），
   * 那复制完不是新建卡片，而是把结果交给 finishRedirect 收尾。
   */
  const handleEntryPicked = async (arg0) => handleEntryPickedImpl({ addItem, addProgress, entryPicker, finishRedirect, pendingRedirectRef, setCopying, setEntryPicker, setRedirectBusy, toast }, arg0);

  const confirmDelete = () => {
    if (!data || !pendingDelete) return;
    // 走带备份的删除：复制型卡片会把 library 里的副本移到 backups/，可回滚
    const owner = findItemOwner(data, pendingDelete.item.id);
    if (!owner) {
      setPendingDelete(null);
      return;
    }
    void deleteItemWithBackup(pendingDelete.item, owner);
  };

  /* ------------------------------------------------------------------ */
  /*                    卡片 ⋮ 菜单：收藏 / 移动 / 删除                    */
  /* ------------------------------------------------------------------ */

  /** 打开菜单：owner 必须当场算好（收藏区里点的卡片，家可能在别的分页） */
  const openCardMenu = (
    item: LauncherItem,
    anchor: { x: number; y: number },
    favoriteMode?: boolean
  ) => {
    if (!data) return;
    const owner = findItemOwner(data, item.id);
    if (!owner) return;
    // ⚠️ 把 item.id 一起存进 owner：菜单开着的时候如果自动刷新把前面的卡删了，
    //    下标会错位，patchItemAt 靠这个 id 发现「下标已经不对应这张卡」而不误改别人的卡。
    setMenuState({ item, owner: { ...owner, itemId: item.id }, anchor, favoriteMode });
  };

  /** 收藏 / 取消收藏：只改标记，卡片留在原地（用户明确要求"原来的位置不会变"） */
  const toggleFavoriteAt = (owner: ItemOwner) => {
    if (!data) return;
    // 菜单开着时自动刷新可能删掉/移动前面的卡，owner 的下标会过期；
    // 有 itemId 就按 id 重新定位，别把收藏标记打到相邻的卡上。
    const freshOwner = owner.itemId ? findItemOwner(data, owner.itemId) : owner;
    if (!freshOwner) return;
    const cur = getItemAtSafe(data, freshOwner);
    if (!cur) return;
    const willFav = !cur.favorite;
    const next = patchItemAt(data, freshOwner, (it) => ({
      ...it,
      favorite: willFav ? true : undefined,
    }));
    void persist(next);
    toast({
      title: willFav ? "已收藏到主页" : "已取消收藏",
      description: willFav
        ? `「${cur.name}」会显示在主页收藏区，原来的分页里那张卡还在`
        : `「${cur.name}」已从主页收藏区移除，原分页不受影响`,
      status: willFav ? "success" : "info",
      duration: 2200,
      isClosable: true,
    });
  };

  /** 移动卡片到别的小分页（保留 id / 收藏 / 图标 / 参数） */
  const moveTargets = useMemo<MoveTarget[]>(() => {
    if (!data || !moveTarget) return [];
    const out: MoveTarget[] = [];
    for (const p of data.pages) {
      for (const t of p.tabs) {
        if (p.id === moveTarget.owner.pageId && t.id === moveTarget.owner.tabId) continue;
        out.push({ pageId: p.id, tabId: t.id, pageName: p.name, tabName: t.name });
      }
    }
    return out;
  }, [data, moveTarget]);

  const handleMoveItem = (arg0) => handleMoveItemImpl({ data, dataRef, moveTarget, persist, rememberSourceAfterMove, setMoveTarget, toast }, arg0);

  /** 删除单张卡（带备份：复制型卡片先把 library 里的东西移进 backups） */
  const deleteItemWithBackup = async (arg0, arg1) => deleteItemWithBackupImpl({ data, dataRef, persist, prefs, setData, setPendingDelete, setRecent, toast }, arg0, arg1);

  /* ------------------------------------------------------------------ */
  /*                            重定向                                   */
  /* ------------------------------------------------------------------ */

  /** 第一步：用户在弹窗里选完新路径、点「下一步」 */
  const handleRedirectNext = (value: RedirectValue) => {
    if (!redirectTarget) return;
    const { item } = redirectTarget;
    // 复制型卡片要二次确认（用户明确要求：要告诉用户会删旧副本）
    if (isCopiedItem(item)) {
      setRedirectConfirm({ item, owner: redirectTarget.owner, value });
      return;
    }
    // 快捷方式 / 外部路径：不啰嗦，直接换（用户原话："快捷方式不值钱"）
    void applyRedirect(redirectTarget.item, redirectTarget.owner, value);
  };
  /**
   * 真正执行重定向。
   *
   * 顺序（**不能反**）：
   *   1. 新内容先复制进 library（失败 → 提示错误，原卡片一点不动）
   *   2. 落盘更新卡片指向新副本
   *   3. 最后才把旧副本移进 backups/（失败只提示，卡片已经指对了）
   *
   * 为什么这个顺序：中途失败时最坏的结果是"多了一份没用的副本"，
   * 而不是"旧副本删了、新副本还没复制、卡片指向空气"。
   *
   * 注：以前这里还有一个 `needConfirm` 形参，但函数体从头到尾不读它 ——
   * 是否弹二次确认完全由调用方决定（handleRedirectNext / RedirectConfirmDialog）。
   * 留着会让人误以为这个函数自己拦了一道，已删除。
   */
  const applyRedirect = async (arg0, arg1, arg2) => applyRedirectImpl({ data, dataRef, finishRedirect, pendingRedirectRef, persist, setCopying, setData, setEntryPicker, setRedirectBusy, setRedirectConfirm, setRedirectError, setRedirectTarget, toast }, arg0, arg1, arg2);

  /**
   * 重定向的收尾（复制已经做完了）：写盘 + 处理旧副本。
   *
   * 抽成独立函数是因为「目录里挑主程序」那条支路要走两次：
   * 第一次复制完发现多个 exe → 弹窗让用户挑 → 挑完带着 finalPath 再进来一次。
   */
  const finishRedirect = async (arg0, arg1, arg2, arg3, arg4, arg5) => finishRedirectImpl({ activeTab, data, dataRef, persist, prefs, setData, setRedirectConfirm, setRedirectTarget, toast }, arg0, arg1, arg2, arg3, arg4, arg5);

  /* ------------------------------------------------------------------ */
  /*                     失效检查 / 全量体检                              */
  /* ------------------------------------------------------------------ */

  /**
   * 检查失效路径。
   *
   * 为什么不在每次渲染时算：卡片上百张时每张都要 stat 一次磁盘，
   * 会让首屏明显卡顿。改成「数据变化后 + 进页时」各跑一次，
   * 用户新加的失效卡片在下次进页时就会描红，够用。
   */
  const refreshMissing = useCallback(async (src: LauncherData) => {
    const paths: string[] = [];
    for (const p of src.pages) {
      for (const t of p.tabs) {
        for (const it of t.items) if (!virtual(it)) paths.push(it.path);
      }
    }
    if (!paths.length) {
      setMissingPaths(new Set());
      return;
    }
    const r = await checkPathsExist(paths);
    // 后端不可用（浏览器调试）时不要把所有卡片都描红，直接跳过
    if (!r.ok) {
      setMissingPaths(new Set());
      return;
    }
    // ⚠️ 必须兜住 missing 不是数组的情况：真实后端一定会给数组，但
    //    「后端版本不一致 / 桥接层返回了异常形状」时 r.missing 可能是 undefined，
    //    直接 .map 会让整个首页白屏（实测能复现）。宁可当作"没有失效卡片"，
    //    也不能因为一个辅助功能把主界面搞崩。
    const missing = Array.isArray(r.missing) ? r.missing : [];
    setMissingPaths(new Set(missing.map((p) => normalizeStoredPath(p))));
  }, []);

  // 数据变化后重算失效集合（防抖：连续操作时只算最后一次）
  useEffect(() => {
    if (!data) return;
    const timer = window.setTimeout(() => void refreshMissing(data), 400);
    return () => window.clearTimeout(timer);
  }, [data, refreshMissing]);

  // 备份还原 / 窗口重新获得焦点时也重算失效集合：文件恢复不一定伴随卡片数据变化
  useEffect(() => {
    const run = () => {
      const src = dataRef.current;
      if (src) void refreshMissing(src);
    };
    const onVisibility = () => {
      if (!document.hidden) run();
    };
    window.addEventListener(LAUNCHER_PATHS_CHANGED, run);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener(LAUNCHER_PATHS_CHANGED, run);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refreshMissing]);

  /* ------------------------------------------------------------------ */
  /*                     刷新同步（手动 + 自动）                          */
  /* ------------------------------------------------------------------ */

  /** 正在刷新的分页 id（按钮转圈用；空串 = 没在刷） */
  const [refreshingTabId, setRefreshingTabId] = useState("");
  /**
   * 刷新重入锁（**同步**）。
   *
   * 为什么不靠上面的 state：`setRefreshingTabId` 是异步的，用户快速双击刷新时
   * 两次点击都落在同一批渲染之前，第二次读到的还是旧值 ""，守卫等于没有 ——
   * 两路扫描同时跑，各自算出 items 并先后写盘，慢的覆盖快的。
   * 文件里对「启动去重」早就用了 lastLaunchRef 这个同步锁，刷新这里漏了。
   */
  const refreshingRef = useRef<Set<string>>(new Set());
  /** 上次刷新结果（给用户一个明确反馈，不要静默） */
  const [lastSync, setLastSync] = useState<{ tabId: string; text: string; at: number } | null>(
    null
  );

  /**
   * 刷新某一个分页。
   *
   * 有 source 的分页：跟目录做差异同步（新增/移除/更新）
   * 没 source 的分页：只做基础刷新（校验存在性、补图标、更新体积）
   */
  const handleRefreshTab = useCallback(
    async (arg0, arg1 = {}) => handleRefreshTabImpl({ activePage, data, dataRef, persist, prefs, refreshingRef, setLastSync, setRefreshingTabId, toast }, arg0, arg1),
    [data, prefs.iconRules, activePage?.id, patchTab, persist, toast]
  );

  /**
   * 自动刷新定时器。
   *
   * 用户要求：默认 5 分钟刷新一次，设置里可以改成「从不刷新」（纯手动）。
   *
   * 只刷**当前大分页下、绑定了源目录、且没被单独关掉**的小分页：
   *   - 刷别的分页用户根本看不见，白耗 IO
   *   - 用户可能手动把某个分页的自动刷新关了（source.autoRefresh === false）
   */
  /**
   * 自动刷新定时器。
   *
   * 用户要求：默认 5 分钟刷新一次，设置里可以改成「从不刷新」（纯手动）。
   *
   * ⚠️ 两个曾经踩过的坑（都已修）：
   *   1. 循环体内无条件 `break` → 永远只刷「第一个」绑定源目录的分页，
   *      后面几个分页的自动同步形同虚设。现在改成**轮转游标**：
   *      每次 tick 刷下一个，一轮下来所有源分页都会被刷到。
   *   2. effect 依赖里含 `handleRefreshTab`，而它的依赖里含 `data` ——
   *      用户任何一次操作（收藏/切标签/改卡片）都会 persist → data 变 →
   *      handleRefreshTab 换新引用 → 定时器被 clearInterval + 重新注册，
   *      倒计时归零。表现是"一直在操作启动器时，自动刷新永远等不到触发"。
   *      现在把真正要做的事放进 ref、effect 只依赖间隔分钟数，
   *      定时器不会被数据变化打断。
   */
  const autoRefreshCursorRef = useRef(0);
  /** 定时器里要用最新的状态，但不能成为 effect 依赖 —— 用 ref 中转 */
  const autoRefreshTickRef = useRef<() => void>(() => {});

  // 每次渲染把「最新的一版 tick」塞进 ref（不触发 effect 重跑）
  useEffect(() => {
    autoRefreshTickRef.current = () => {
      // 页面切到后台时不刷（省电、也避免和用户操作抢资源）
      if (typeof document !== "undefined" && document.hidden) return;
      if (!activePage) return;

      // 候选：绑了源目录 + 没被单独关掉自动刷新
      const candidates = activePage.tabs.filter(
        (tab) => tab.source?.dir && tab.source.autoRefresh !== false
      );
      if (!candidates.length) return;

      // 轮转：每次刷一个，避免同时发起多个目录扫描把磁盘打满
      const idx = autoRefreshCursorRef.current % candidates.length;
      autoRefreshCursorRef.current += 1;
      void handleRefreshTab(candidates[idx], { silent: true });
    };
  });

  useEffect(() => {
    const intervalMin = prefs.refreshIntervalMin;
    if (!intervalMin || intervalMin <= 0) return; // 0 = 从不自动刷新

    const timer = window.setInterval(
      () => {if(!document.body.classList.contains("studio-quiet"))autoRefreshTickRef.current()},
      intervalMin * 60 * 1000
    );
    return () => window.clearInterval(timer);
    // 只依赖「间隔分钟数」：改这个才需要重建定时器；
    // 数据变化不重建，倒计时不会被用户操作清零。
  }, [prefs.refreshIntervalMin]);

  const watchRef=useRef({activePage,handleRefreshTab})
  watchRef.current={activePage,handleRefreshTab}
  useEffect(()=>{
    let last:Record<string,string>={},running=false,stop=false
    const tick=async()=>{
      if(stop || running || !options.watch || !active || document.hidden || document.querySelector("dialog[open]") || document.body.classList.contains("studio-quiet"))return
      const page=watchRef.current.activePage
      const tabs=page?.tabs.filter(t=>t.source?.dir&&t.source.autoRefresh!==false)||[]
      if(!tabs.length)return
      running=true
      try{
        const result=await studioCall("modified",tabs.map(t=>t.source.dir))
        if(stop||!result?.ok||watchRef.current.activePage!==page)return
        for(const t of tabs){
          const k=t.source.dir,id=t.id+"|"+k
          if(!result.items[k])continue
          const changed=last[id]&&last[id]!==result.items[k]
          last[id]=result.items[k]
          if(changed){await watchRef.current.handleRefreshTab(t,{silent:true});break}
        }
      }finally{running=false}
    }
    const timer=window.setInterval(tick,6000)
    return ()=>{stop=true;window.clearInterval(timer)}
  },[active,activePage?.id])
  /** 全量体检：失效 + 重复 + 已没人用的 library 副本 */
  const runHealthCheck = async () => runHealthCheckImpl({ data, setHealthChecked, setHealthIssues, setHealthOpen, setHealthRunning, setMissingPaths, toast });

  /** 体检里「删除选中」：只删记录，不动磁盘文件 */
  const applyHealthCleanup = (arg0) => ApplyHealthCleanupLogicImpl({ data, dataRef, persist, setData, setHealthOpen, setRecent, toast }, arg0);

  /* ------------------------------------------------------------------ */
  /*                         Ctrl+K 全局搜索                             */
  /* ------------------------------------------------------------------ */

  const searchHits = useMemo<SearchHit[]>(() => {
    if (!data) return [];
    const out: SearchHit[] = [];
    for (const p of data.pages) {
      for (const t of p.tabs) {
        for (const it of t.items) {
          out.push({
            item: it,
            pageName: p.name,
            tabName: t.name,
            pageId: p.id,
            tabId: t.id,
          });
        }
      }
    }
    return out;
  }, [data]);

  // Ctrl+K：任何地方按都能开（输入框聚焦时除外，否则打不了字）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isK = e.key === "k" || e.key === "K";
      if ((e.ctrlKey || e.metaKey) && isK && !document.querySelector("dialog[open]")) {
        const el = e.target as HTMLElement | null;
        const typing =
          !!el &&
          (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
        if (typing) return;
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** 从搜索结果跳到原分页并切换到对应小分页（想管理而不是启动时用） */
  const gotoSearchHit = (hit: SearchHit) => {
    setSearchOpen(false);
    setActiveTabId(hit.tabId);
    if (!active || hit.pageId !== activePage?.id) {
      navigate(hit.pageId === HOME_PAGE_ID ? "/" : `/p/${hit.pageId}`);
    }
    if (data) {
      void persist({
        ...data,
        lastPageId: hit.pageId,
        lastTabId: hit.tabId,
      });
    }
  };

  /* ------------------------------------------------------------------ */
  /*                            最近使用                                */
  /* ------------------------------------------------------------------ */

  /**
   * 最近使用里真正还能用的条目。
   * 卡片可能已经被删了 —— 那就顺便从记录里剔掉，别留一堆死链。
   */
  const recentItems = useMemo<LauncherItem[]>(() => {
    if (!data) return [];
    const byId = new Map<string, LauncherItem>();
    for (const p of data.pages) {
      for (const t of p.tabs) {
        for (const it of t.items) byId.set(it.id, it);
      }
    }
    return recent
      .map((e) => byId.get(e.id))
      .filter((x): x is LauncherItem => !!x);
  }, [data, recent]);

  /* ---- 分页：增 / 改 ---- */

  const submitPage = (arg0) => submitPageImpl({ activePage, data, navigate, pageModal, patchPage, patchTab, persist, setActiveTabId, setPageModal, toast }, arg0);

  /* ---- 删除分页（连带清掉 library 副本） ---- */

  /** 删某个小分页时会连带删掉的副本数（别的分页还在用的不算） */
  const libraryCountOfTab = useCallback(
    (page: LauncherPage, tab: LauncherTab): number => {
      if (!data) return 0;
      const usedElsewhere = libraryPathsUsedElsewhere(data, { pageId: page.id, tabId: tab.id });
      return libraryPathsOfTabs([tab]).filter((p) => !usedElsewhere.has(normalizeStoredPath(p)))
        .length;
    },
    [data]
  );

  const libraryCountOfPage = useCallback(
    (page: LauncherPage): number => {
      if (!data) return 0;
      const usedElsewhere = libraryPathsUsedElsewhere(data, { pageId: page.id });
      return libraryPathsOfTabs(page.tabs).filter(
        (p) => !usedElsewhere.has(normalizeStoredPath(p))
      ).length;
    },
    [data]
  );

  const deleteNodes = useMemo<DeletePageNode[]>(() => DeleteNodesLogicImpl({ data, libraryCountOfPage, libraryCountOfTab }), [data, libraryCountOfPage, libraryCountOfTab]);

  const handleDeletePage = async (arg0) => handleDeletePageImpl({ activePage, activeTab, activeTabId, data, navigate, persist, prefs, setActiveTabId, setData, setDeletePageOpen, setRecent, toast }, arg0);

  /**
   * 当前分页的卡片，**按用户选的排序方式排好**。
   *
   * ⚠️ 这是「视图」：sortItems 返回的是新数组，`activeTab.items` 本身的
   * 顺序（= 添加顺序）一点没动。所以「一键回到默认」永远能回到原位。
   * 注意所有依赖「原始索引」的地方（拖拽落点、owner.index）仍要用
   * `activeTab.items`，不能用这个排过序的数组。
   */
  const items = useMemo(
    () => sortItems(activeTab?.items ?? [], activeTab?.sort),
    [activeTab?.items, activeTab?.sort]
  );
  /** 是不是「主页」这个大分页（只有主页显示签名 + 一键提权） */
  const isHome = pageId === HOME_PAGE_ID;

  /** 当前大分页的卡片密度：张数超过阈值就切紧凑（**按大分页各自判断**） */
  const density: CardDensity =
    activePage && isCompactPage(activePage, prefs) ? "compact" : "cozy";
  const gridStyle = cardGridStyle(density);
  /**
   * 极简模式是否对当前分页生效：开关打开 **且不是首页**。
   * 首页永远保持原样（签名 + 九宫格 + 大卡片都不受影响）。
   */
  const minimalActive = prefs.minimalMode === true && !isHome;

  /** 收藏区（只在主页显示）：引用别处的卡片，不是复制 */
  const favorites = useMemo<FavoriteEntry[]>(() => (data ? collectFavorites(data) : []), [data]);

  /**
   * 九宫格最多 9 格。收藏超过 9 个时，右下角那格让给「+N」箭头，
   * 所以实际显示 **8 张卡 + 1 个箭头**。
   *
   * ⚠️ 箭头数字必须是「被藏起来的张数」= 总数 - 8，不是总数 - 9。
   *    原来按 -9 算，10 个收藏显示「8 张 + 箭头 +1」，可实际藏了 2 张，
   *    同一屏上「收藏 10」和「+1」自相矛盾，用户以为漏了。
   */
  const commitStudio = async (next:LauncherData) => {
    if(!dataHealthyRef.current || copying || importFolder)return {ok:false,message:"数据保护中或正在复制，请稍后再试"}
    const previous=dataRef.current
    const saved=await persist(next)
    if(!saved.ok && dataRef.current===next){
      dataRef.current=previous; setData(previous)
    }
    return saved
  }
  const virtualBusy=useRef(new Set<string>()),runningPlan=useRef(false)
  const [progressName,setProgressName]=useState("")
  const studio=useStudio({data,page:activePage,tab:activeTab,selected:selectedItems,save:commitStudio,launch:handleOpen,reveal:handleReveal,goto:gotoSearchHit,clear:()=>setSelectedIds(new Set()),missing:missingPaths,active,toast})
  const rangeStart=useRef("")
  useEffect(()=>{
    const clear=()=>setRecent([])
    window.addEventListener("studio-cleared",clear)
    return ()=>window.removeEventListener("studio-cleared",clear)
  },[])
  const FAV_GRID_MAX = 9;
  const hasFavOverflow = favorites.length > FAV_GRID_MAX;
  const favVisibleCount = hasFavOverflow ? FAV_GRID_MAX - 1 : FAV_GRID_MAX;
  const favRestCount = Math.max(0, favorites.length - favVisibleCount);
  const favGrid = favorites.slice(0, favVisibleCount);

  return (
    <Box
      style={{background:studio.style.image?'center / cover url("'+studio.style.image+'")':undefined,borderRadius:18,...studio.theme.vars} as any}
      pt={8}
      pr={4}
      pb={4}
      pl={4}
      h="calc(100vh - 116px)"
      display="flex"
      flexDirection="column"
      overflow="hidden"
    >
      <Studio s={studio}/>
      {progressName&&<div className="ds-play">正在启动 · {progressName}<button onClick={cancelPlan}>停止后续步骤</button></div>}
      {active && data && activeTab && activePage && (
        <DesktopOrganizer
          tab={activeTab}
          blocked={!dataHealthy || copying || !!importFolder}
          save={async (items) => {
            if (!dataHealthyRef.current) throw new Error("数据保护中，未写入程序列表");
            const next = patchTab(
              activeTab.id,
              (tab) => {
                const existing = new Set(tab.items.map((it) => it.id));
                return {
                  ...tab,
                  items: [...tab.items, ...items.filter((it) => !existing.has(it.id))],
                };
              },
              activePage.id
            );
            if (!next) throw new Error("目标分页已不存在，请检查文件库");
            const saved = await persist(next);
            if (!saved.ok) throw new Error(saved.message || "程序列表保存失败");
          }}
        />
      )}

      {/* ===== 数据保护模式横幅 =====
          磁盘上的 程序列表.json 存在但读不出来（空文件 / 编码坏 / JSON 坏）。
          此时界面显示的是兜底数据，**任何改动都不会写盘** —— 否则会用
          「一个空主页」覆盖掉用户唯一的数据源。必须让人一眼看见并知道去哪找备份。 */}
      <HomeDataHealthBanner
  dataHealthy={dataHealthy}
  dataProblem={dataProblem}
/>

      {/* ================= 顶部：签名 / 提权 + 右上两个按钮 ================= */}
      <HomeTopBarSection
  activePage={activePage}
  adaptiveTextColor={adaptiveTextColor}
  adminLoading={adminLoading}
  audioIsPlaying={audioIsPlaying}
  audioSourceMode={audioSourceMode}
  audioTracks={audioTracks}
  draft={draft}
  elevating={elevating}
  greeting={greeting}
  greetingDisplayColor={greetingDisplayColor}
  greetingDisplayShadow={greetingDisplayShadow}
  greetingEmoji={greetingEmoji}
  greetingIndex={greetingIndex}
  greetingList={greetingList}
  greetingMain={greetingMain}
  handleAudioNext={handleAudioNext}
  handleAudioPlayClick={handleAudioPlayClick}
  handleAudioPrev={handleAudioPrev}
  handleCancel={handleCancel}
  handleElevate={handleElevate}
  handleReset={handleReset}
  handleSave={handleSave}
  inputRef={inputRef}
  isAdminUser={isAdminUser}
  isEditing={isEditing}
  isHome={isHome}
  prefs={prefs}
  runHealthCheck={runHealthCheck}
  setAddMenuOpen={setAddMenuOpen}
  setDeletePageOpen={setDeletePageOpen}
  setDraft={setDraft}
  setIsEditing={setIsEditing}
  setPageModal={setPageModal}
  setSearchOpen={setSearchOpen}
  studio={studio}
  subColor={subColor}
  t={t}
  toggleMinimalMode={toggleMinimalMode}
/>

      {/* ================= 小分页标签（当前大分页下的标签条） ================= */}
      <HomeTabsBarSection
  activePage={activePage}
  activeTab={activeTab}
  dragging={dragging}
  draggingTabId={draggingTabId}
  dropOnTab={dropOnTab}
  handleRefreshTab={handleRefreshTab}
  handleSwitchTab={handleSwitchTab}
  items={items}
  lastSync={lastSync}
  patchTab={patchTab}
  persist={persist}
  refreshingTabId={refreshingTabId}
  reorderTabs={reorderTabs}
  setDraggingTabId={setDraggingTabId}
  setPageModal={setPageModal}
  setSortMenuOpen={setSortMenuOpen}
  sortMenuOpen={sortMenuOpen}
  studio={studio}
  t={t}
  tabs={tabs}
/>

      {/* ================= 批量操作条（勾选后才出现） ================= */}
      <HomeBulkBarSection
  bulkFavorite={bulkFavorite}
  items={items}
  selectedIds={selectedIds}
  selectedItems={selectedItems}
  setBulkConfirm={setBulkConfirm}
  setSelectedIds={setSelectedIds}
  studio={studio}
  t={t}
/>

      {/* ==================================================================
          主页：左右两栏（只有主页这样排，其它大分页保持原来的整屏网格）
            ┌──────────────────────────────┬──────────────┐
            │  左：本页应用卡片（一大半）   │ 右：九宫格   │
            │                              │（收藏/最近） │
            └──────────────────────────────┴──────────────┘
          用户要求：「右下角那一大片改成九宫格区域，左边的一大半就是你在主页
          添加的应用」。其它分页一律不受影响。
         ================================================================== */}
      <HomeCardGridSection
  activePage={activePage}
  activeTab={activeTab}
  beginDrag={beginDrag}
  data={data}
  density={density}
  dragging={dragging}
  dropOnCardById={dropOnCardById}
  favCollapsed={favCollapsed}
  favGrid={favGrid}
  favRestCount={favRestCount}
  favorites={favorites}
  gridStyle={gridStyle}
  handleOpen={handleOpen}
  handleReveal={handleReveal}
  isHome={isHome}
  items={items}
  launchingId={launchingId}
  minimalActive={minimalActive}
  missingPaths={missingPaths}
  openCardMenu={openCardMenu}
  prefs={prefs}
  rangeStart={rangeStart}
  recentItems={recentItems}
  selectedIds={selectedIds}
  setDragging={setDragging}
  setFavAllOpen={setFavAllOpen}
  setFavCollapsed={setFavCollapsed}
  setSelectedIds={setSelectedIds}
  studio={studio}
  t={t}
  toggleSelect={toggleSelect}
/>

      {/* ================= 弹窗 ================= */}
      <HomeBasicModalsSection
  activePage={activePage}
  activeTab={activeTab}
  addMenuOpen={addMenuOpen}
  bulkConfirm={bulkConfirm}
  confirmDelete={confirmDelete}
  copying={copying}
  data={data}
  deleteNodes={deleteNodes}
  deletePageOpen={deletePageOpen}
  entryPicker={entryPicker}
  gameLink={gameLink}
  handleAddChoice={handleAddChoice}
  handleDeletePage={handleDeletePage}
  handleDeleteSelected={handleDeleteSelected}
  handleEntryPicked={handleEntryPicked}
  handleGameLinkPicked={handleGameLinkPicked}
  handleImportConfirm={handleImportConfirm}
  handleOpen={handleOpen}
  importFolder={importFolder}
  openFailure={openFailure}
  pageModal={pageModal}
  pendingDelete={pendingDelete}
  pendingRedirectRef={pendingRedirectRef}
  prefs={prefs}
  programModal={programModal}
  selectedItems={selectedItems}
  setAddMenuOpen={setAddMenuOpen}
  setBulkConfirm={setBulkConfirm}
  setDeletePageOpen={setDeletePageOpen}
  setEntryPicker={setEntryPicker}
  setGameLink={setGameLink}
  setImportFolder={setImportFolder}
  setOpenFailure={setOpenFailure}
  setPageModal={setPageModal}
  setPendingDelete={setPendingDelete}
  setProgramModal={setProgramModal}
  setViewerItem={setViewerItem}
  submitPage={submitPage}
  submitProgram={submitProgram}
  viewerItem={viewerItem}
/>

      {/* ============ 卡片 ⋮ 菜单 / 右键菜单 ============ */}
      <HomeActionModalsSection
  applyHealthCleanup={applyHealthCleanup}
  applyRedirect={applyRedirect}
  data={data}
  gotoSearchHit={gotoSearchHit}
  handleCopyIntoLibrary={handleCopyIntoLibrary}
  handleMoveItem={handleMoveItem}
  handleOpen={handleOpen}
  handleRedirectNext={handleRedirectNext}
  handleReveal={handleReveal}
  healthChecked={healthChecked}
  healthIssues={healthIssues}
  healthOpen={healthOpen}
  healthRunning={healthRunning}
  menuState={menuState}
  moveTarget={moveTarget}
  moveTargets={moveTargets}
  redirectBusy={redirectBusy}
  redirectConfirm={redirectConfirm}
  redirectError={redirectError}
  redirectTarget={redirectTarget}
  searchHits={searchHits}
  searchOpen={searchOpen}
  setHealthOpen={setHealthOpen}
  setMenuState={setMenuState}
  setMoveTarget={setMoveTarget}
  setPendingDelete={setPendingDelete}
  setProgramModal={setProgramModal}
  setRedirectConfirm={setRedirectConfirm}
  setRedirectError={setRedirectError}
  setRedirectTarget={setRedirectTarget}
  setSearchOpen={setSearchOpen}
  studio={studio}
  toggleFavoriteAt={toggleFavoriteAt}
/>

      {/* ============ 全部收藏（点九宫格右下小箭头打开） ============ */}
      <HomeFavAllModalSection
  favAllOpen={favAllOpen}
  favorites={favorites}
  gotoSearchHit={gotoSearchHit}
  handleOpen={handleOpen}
  setFavAllOpen={setFavAllOpen}
  t={t}
  toggleFavoriteAt={toggleFavoriteAt}
/>
    </Box>
  );
}
