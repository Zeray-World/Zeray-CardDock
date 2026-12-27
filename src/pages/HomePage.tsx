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

/**
 * 首页
 * ====
 * 左上：签名（问候语）+ 一键提权
 * 下方：程序启动器（分页标签 + 蓝色卡片网格 + 右上两个紫色按钮）
 *
 * 数据层在 `@/lib/launchers`，后端接口在 `@/lib/native-bridge`。
 * 本文件只负责「状态 + 交互 + 布局」，不直接碰文件。
 */

/**
 * 将问候语末尾的颜文字/表情块拆出来，用于整体换行（nowrap），
 * 避免颜文字被折行拆成上下两行。找不到颜文字起始括号时原样返回。
 */
function splitEmojiBlock(text: string): { main: string; emoji: string } {
  const startChars = ["(", "（", "[", "【", "｟", "〘", "「", "『", "［"];
  let pos = -1;
  for (const c of startChars) {
    const idx = text.lastIndexOf(c);
    if (idx > pos) pos = idx;
  }
  if (pos <= 0) return { main: text, emoji: "" };
  return { main: text.slice(0, pos).trimEnd(), emoji: text.slice(pos) };
}

/** 自定义问候语在 store 中的键名（单条，兼容旧数据） */
const GREETING_STORE_KEY = "zerayui_custom_greeting";

/* ------------------------------------------------------------------ */
/*                      纯函数小工具（无状态）                          */
/* ------------------------------------------------------------------ */

/**
 * 双击去重窗口（毫秒）。
 *
 * 用户明确要求：「一秒内不管点击多少下都只启动一遍」。
 * 为什么要这么长：Windows 的双击默认阈值是 500ms，但用户手速慢、
 * 或者触摸板连点，间隔经常到 700~900ms。定 1 秒能盖住绝大多数误触，
 * 同时不会明显影响「关掉程序想再开一次」的正常操作（那通常要好几秒）。
 */
const LAUNCH_DEDUPE_MS = 1000;

/** 「复制目录 → 整个目录」建出来的卡片带 isDir 标记，点一下 = 在资源管理器里打开 */
function isDirectoryItem(item: LauncherItem): boolean {
  return item.kind === "file" && item.isDir === true;
}

/** 按 owner 取卡片（owner 过期返回 null） */
function getItemAtSafe(data: LauncherData, owner: ItemOwner): LauncherItem | null {
  const page = data.pages.find((p) => p.id === owner.pageId);
  const tab = page?.tabs.find((t) => t.id === owner.tabId);
  return tab?.items[owner.index] ?? null;
}

/** 取某个小分页里的卡片数组（找不到给空数组） */
function getTabItemsSafe(
  data: LauncherData,
  ref: { pageId: string; tabId: string; index?: number }
): LauncherItem[] {
  const page = data.pages.find((p) => p.id === ref.pageId);
  const tab = page?.tabs.find((t) => t.id === ref.tabId);
  return tab?.items ?? [];
}

/** 整体替换某个小分页里的卡片数组，返回新数据 */
function replaceTabItems(
  data: LauncherData,
  pageId: string,
  tabId: string,
  items: LauncherItem[]
): LauncherData {
  return {
    ...data,
    pages: data.pages.map((p) =>
      p.id !== pageId
        ? p
        : { ...p, tabs: p.tabs.map((t) => (t.id === tabId ? { ...t, items } : t)) }
    ),
  };
}

/** 「复制目录」带进来的条目 path 形如 library/<目录>/xxx.exe：收敛成顶层目录 */
function topLibraryDirOf(path: string): string | null {
  const segs = normalizeStoredPath(path).split("/").filter(Boolean);
  if (segs.length >= 3 && segs[0] === "library") {
    return path.split(/[\\/]/).slice(0, 2).join("\\");
  }
  return null;
}

/**
 * 卡片在 library 里对应的「一整份副本」。
 *
 * ⚠️ 为什么不能直接用 item.path：
 *   「复制目录 / 游戏」进来的卡片，path 只是**入口**（library\游戏A\bin\game.exe），
 *   真正的副本是 containerPath（library\游戏A）。以前删除时只把入口 exe 移进备份，
 *   游戏的 dll / 素材 / 配置全留在 library，还原回去游戏照样缺文件 ——
 *   用户实测反馈「备份有致命缺陷，只备份卡片主体，相当于没有恢复」。
 */
function libraryUnitOf(item: LauncherItem): string | null {
  if (!isLibraryPath(item.path)) return null;
  if (item.containerPath && isLibraryPath(item.containerPath)) return item.containerPath;
  return topLibraryDirOf(item.path) ?? item.path;
}

/**
 * unit 是否还被**别的**卡片引用。
 *
 * 三种都要认（和重定向那边的口径保持一致）：
 *   ① 别的卡片指向 unit 里面的文件（path 以 unit/ 开头）
 *   ② 别的卡片指向 unit 本身（整目录卡）
 *   ③ unit 位于别的卡片的容器里（不能把别人的容器搬走）
 */
function isLibraryUnitUsedByOthers(
  data: LauncherData,
  unit: string,
  selfId: string
): boolean {
  const key = normalizeStoredPath(unit);
  for (const p of data.pages) {
    for (const t of p.tabs) {
      for (const it of t.items) {
        if (it.id === selfId) continue;
        const pathKey = normalizeStoredPath(it.path);
        if (pathKey === key || pathKey.startsWith(`${key}/`)) return true;
        if (it.containerPath) {
          const c = normalizeStoredPath(it.containerPath);
          if (c === key || c.startsWith(`${key}/`)) return true;
          if (key.startsWith(`${c}/`)) return true;
        }
      }
    }
  }
  return false;
}

/**
 * 删掉这张卡时，library 里应该一起处理（备份或删除）的那一份。
 *
 * 先尝试整份副本；整份还被别的卡片用着就退回只处理这张卡自己的入口文件；
 * 连入口文件都被共用时返回 null —— 什么都不动，由调用方提示「已保留」。
 */
function planLibraryRemoval(data: LauncherData, item: LauncherItem): string | null {
  if (!isLibraryPath(item.path)) return null;
  const unit = libraryUnitOf(item);
  if (unit && !isLibraryUnitUsedByOthers(data, unit, item.id)) return unit;
  if (!isLibraryUnitUsedByOthers(data, item.path, item.id)) return item.path;
  return null;
}

/** 当前设置下备份该用的压缩格式（没开压缩 = none，直接移动） */
function backupArchiveOf(prefs: LauncherPrefs): "none" | "zip" | "7z" {
  return prefs.backupCompress ? prefs.backupFormat : "none";
}

/**
 * 删除卡片时顺手记「删除记忆」，返回新数据（不改原对象）。
 *
 * 为什么必须有这一步：分页绑定了源目录之后，刷新会拿目录现状来对齐。
 * 如果用户删掉一张自动生成的卡（比如一张他不想要的图），但不记下这个删除，
 * 下次刷新就会把它从目录里重新加回来 —— 用户会以为删除功能坏了。
 *
 * ⚠️ 只对**自动生成**的卡片记（origin = import / refresh）。
 * 手动加的卡本来就不在刷新的管理范围内，记了只会让以后更难恢复。
 */
function rememberTabDeletion(
  data: LauncherData,
  owner: ItemOwner,
  deleted: LauncherItem[]
): LauncherData {
  const page = data.pages.find((p) => p.id === owner.pageId);
  const tab = page?.tabs.find((t) => t.id === owner.tabId);
  if (!tab?.source?.dir) return data; // 没绑源目录，不需要记
  const nextSource = rememberDeletions(tab.source, deleted);
  if (!nextSource || nextSource === tab.source) return data;
  return {
    ...data,
    pages: data.pages.map((p) =>
      p.id !== owner.pageId
        ? p
        : {
            ...p,
            tabs: p.tabs.map((t) =>
              t.id !== owner.tabId ? t : { ...t, source: nextSource }
            ),
          }
    ),
  };
}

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

  const handleAudioPlayClick = () => {
    const r = toggleAudioPlay();
    if (r === "stopped") {
      toast({
        title: "已停止播放音乐",
        description: "请先到 设置 → 音频 取消「停止播放音乐」",
        status: "warning",
        duration: 3000,
        isClosable: true,
      });
      return;
    }
    if (r === "no_music") {
      toast({
        title: "播放失败，没有音乐",
        status: "warning",
        duration: 2500,
        isClosable: true,
      });
      return;
    }
    if (r === "no_video") {
      toast({
        title: "播放失败，没有音乐",
        description: "当前背景不是视频，没有可播放的自带音乐",
        status: "warning",
        duration: 3000,
        isClosable: true,
      });
      return;
    }
    if (r === "error") {
      toast({
        title: "播放失败",
        description: "音频文件可能已损坏或被移除",
        status: "error",
        duration: 3200,
        isClosable: true,
      });
    }
  };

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
        if (!legacy) legacy = localStorage.getItem(GREETING_STORE_KEY) || "";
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
    if (greetingList.length < 2) return;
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
  }, [greetingList]);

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
  // ⚠️ 只能在「进入编辑态」这一次初始化：轮播定时器在编辑期间仍会切换
  //    greetingIndex / greetingText，若把它们放进依赖，每次轮播都会把用户
  //    正在输入的内容覆盖成下一条问候语。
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
  const handleSave = async () => {
    const value = normalizeGreeting(draft) ?? "";
    const nextList = [...greetingList];

    if (!nextList.length) {
      if (value) nextList.push(value);
    } else if (value) {
      nextList[greetingIndex] = value;
    } else {
      nextList.splice(greetingIndex, 1);
    }

    const nextSettings: GreetingSettings = {
      list: normalizeGreetingList(nextList),
      interval: greetingSettingsRef.current.interval,
      mode: greetingSettingsRef.current.mode,
      color: greetingSettingsRef.current.color,
    };
    await saveGreetingSettings(nextSettings);
    // 同时清掉旧版单条键，避免两套数据打架
    await persistGreeting("");

    greetingSettingsRef.current = nextSettings;
    setGreetingList(nextSettings.list);
    const idx = Math.min(greetingIndex, Math.max(0, nextSettings.list.length - 1));
    setGreetingIndex(idx);
    setGreetingText(nextSettings.list[idx] ?? computeDefaultGreeting());
    setIsEditing(false);
    window.dispatchEvent(new CustomEvent("home-greetings-changed"));
  };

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
    (next: LauncherData): Promise<{ ok: boolean; message: string }> => {
      // 内存立刻更新：界面必须马上响应，不能等磁盘
      const previous=dataRef.current;
      dataRef.current=next;
      setData(next);

      if (!dataHealthyRef.current) {
        return Promise.resolve({
          ok: false,
          message: "程序列表.json 当前处于保护模式（文件损坏），本次改动只在内存里",
        });
      }

      // 排进写盘链：保证落盘顺序 == 调用顺序，后一次永远基于更完整的数据
      const task = writeChainRef.current
        .catch(() => undefined) // 前一次失败不能阻断后面所有写盘
        .then(async () => {
          const r = await saveLaunchers(next);
          if(r.ok && previous && previous.pages!==next.pages)window.dispatchEvent(new CustomEvent("studio-saved",{detail:{previous,next}}));
          if (!r.ok) {
            toast({
              title: "没能保存到文件",
              description:
                r.message || "程序列表.json 写入失败，改动只在本次运行有效",
              status: "warning",
              duration: 5000,
              isClosable: true,
            });
          }
          return r;
        });
      writeChainRef.current = task;
      return task;
    },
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

  const consumePendingCards = useCallback(async () => {
    if (!data || !activePage || !activeTab) return;
    if (consumingRef.current) return;
    consumingRef.current = true;
    try {
      const targetTabId = activeTab.id;
      const targetPageId = activePage.id;
      // 已处理过的 key：防止「移除写回失败」等场景把同一批无限重试；
      // 消费期间新 push 进来的其它批次 key 不在其中，会在后续轮次继续消费、绝不丢批次。
      const handledKeys = new Set<string>();
      const builtNames: string[] = [];
      let totalBuilt = 0;

      for (let round = 0; round < 20; round++) {
        const pending = (await loadPendingCards()).filter(
          (p) => !handledKeys.has(pendingCardKey(p))
        );
        if (!pending.length) break;

        flog("card:consume-pending", { count: pending.length });

        // 用最新的 data 做去重判断（不能用闭包里那份，可能是旧的）
        const latest = dataRef.current ?? data;

        // 逐张准备（抽图标是异步的，不能放 map 里）
        const built: LauncherItem[] = [];
        for (const p of pending) {
          handledKeys.add(pendingCardKey(p));
          // 去重：同一个副本路径已经有卡了就不再建（重复执行 / 用户手动加过）
          const exists = latest.pages.some((pg) =>
            pg.tabs.some((tb) =>
              tb.items.some(
                (it) =>
                  normalizeStoredPath(it.path) === normalizeStoredPath(p.path) &&
                  normalizeStoredPath(it.originalPath ?? "") ===
                    normalizeStoredPath(p.originalPath)
              )
            )
          );
          if (exists) continue;

          let icon: string | undefined;
          if (p.isDir) {
            icon = "preset:folder";
          } else if (p.entryAbsPath) {
            const ic = await extractProgramIcon(p.entryAbsPath);
            icon = ic.ok ? ic.url : undefined;
          }

          built.push({
            id: createId("item"),
            name: p.name,
            path: p.path,
            icon,
            kind: p.isDir ? "file" : isExecutablePath(p.path) ? "program" : "file",
            isDir: p.isDir ? true : undefined,
            copied: true,
            originalPath: p.originalPath,
            containerPath: p.containerRel,
          });
        }

        if (built.length) {
          const next = patchTab(
            targetTabId,
            (tab) => ({
              ...tab,
              items: [...tab.items, ...built],
            }),
            targetPageId
          );
          if (!next) {
            toast({
              title: "卡片没能建出来",
              description:
                "批量复制期间的当前分页已经变了，找不到该往哪个分页放卡片。" +
                "待建清单已保留，回首页后再试一次就会补上。",
              status: "warning",
              duration: 6000,
              isClosable: true,
            });
            break; // ← 失败保留本批待建清单，不执行按批移除
          }
          const saved = await persist(next);
          if (!saved.ok) {
            // 写盘失败：**绝不能**移除待建清单，否则副本已经在 library 里、卡片却没了
            toast({
              title: "卡片没能存进程序列表",
              description:
                `批量复制的 ${built.length} 张卡没写入成功（${saved.message || "原因未知"}）。` +
                "待建清单已保留，下次启动或再次复制时会重试。",
              status: "error",
              duration: 6000,
              isClosable: true,
            });
            break;
          }
          totalBuilt += built.length;
          builtNames.push(...built.map((b) => `「${b.name}」`));
        }
        // 只按 key 移除本批已消费的项（含原本已存在而跳过的项），绝不清空整库抹掉新批次
        await removePendingCards(pending);
      }

      if (totalBuilt > 0) {
        toast({
          title: `批量添加了 ${totalBuilt} 张卡片`,
          description: builtNames.join("、").slice(0, 80),
          status: "success",
          duration: 4600,
          isClosable: true,
        });
      }
    } catch (e) {
      flog("card:consume-pending-error", { error: String(e) });
    } finally {
      consumingRef.current = false;
    }
  }, [data, activePage?.id, activeTab?.id]);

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
  const addItem = (item: LauncherItem, note?: string) => {
    if (!data || !activePage || !activeTab) return;
    flog("card:create", {
      name: item.name,
      path: item.path,
      kind: item.kind,
      isDir: !!item.isDir,
      copied: !!item.copied,
      containerPath: item.containerPath ?? null,
      icon: item.icon ?? null,
      originalPath: item.originalPath ?? null,
    });
    const next = patchTab(activeTab.id, (tab) => ({
      ...tab,
      items: [...tab.items, item],
    }));
    if (!next) {
      toast({
        title: "卡片没能添加",
        description: "当前分页已经不存在了（可能被删除或切换过），请重新选择分页后再试。",
        status: "warning",
        duration: 4200,
        isClosable: true,
      });
      return;
    }
    void persist(next);
    toast({
      title: "已添加",
      description: note ?? `「${item.name}」已放进「${activeTab.name}」`,
      status: "success",
      duration: 2200,
      isClosable: true,
    });
  };

  const submitProgram = async (value: ProgramFormValue) => {
    if (!data || !activePage || !activeTab) return;

    if (programModal?.mode === "edit") {
      const target = programModal.item;
      // ⚠️ 弹窗开着期间自动刷新可能删掉/移走这张卡，或切了分页。
      //    以前按 activeTab + map(id) 改：找不到时 patchTab 仍然返回一份
      //    「没改任何东西」的新对象，`if (next)` 为真 → 弹「已保存」，
      //    实际卡片没变。改用最新数据按 id 重新定位，找不到就明确提示。
      const latest = dataRef.current ?? data;
      const freshOwner = findItemOwner(latest, target.id);
      if (!freshOwner) {
        setProgramModal(null);
        toast({
          title: "卡片已经不在了",
          description: "这张卡片在编辑期间被删除或移动了，本次修改没有保存。",
          status: "warning",
          duration: 4200,
          isClosable: true,
        });
        return;
      }
      // ⚠️ 「编辑」也可能把路径改到另一个文件/目录。改了路径就必须同步重算派生字段，
      //    以前只覆盖 path/name/kind，留下三处不一致（实测路径）：
      //      · 文件夹卡（isDir:true + preset:folder）改指向 exe → isDir 还是 true，
      //        isDirectoryItem() 判真，点一下走 openFolder 打开所在文件夹而不是启动程序；
      //      · 已复制卡（copied:true，path 在 library\）改指向库外文件 → copied 还是 true，
      //        菜单里「复制进程序目录」被隐藏、删卡时也不再清理旧副本（旧副本变孤儿）；
      //      · containerPath 还指着旧副本根目录，点路径行会打开无关目录。
      //    所以路径变化时按探测结果重算 isDir/kind/icon，并清掉 copied/originalPath/containerPath。
      const curSnapshot = getItemAtSafe(latest, freshOwner);
      const pathChanged =
        !!curSnapshot &&
        normalizeStoredPath(value.path) !== normalizeStoredPath(curSnapshot.path);
      const iconChangedBeforeProbe =
        !!curSnapshot && !!value.icon && value.icon !== curSnapshot.icon;
      let probedIsDir = false;
      let probedIcon: string | undefined;
      if (pathChanged) {
        try {
          const info = await getPathInfo(value.path);
          if (info.ok && info.exists) probedIsDir = info.isDir === true;
        } catch {
          probedIsDir = false;
        }
        // 换成另一个程序：没被用户自定义/锁定的旧图标不能留在新路径上，
        // 尝试从新 exe / lnk 抽图标；抽不到就清空，交给缩略图 / 首字母兜底。
        if (
          !probedIsDir &&
          !iconChangedBeforeProbe &&
          !curSnapshot?.iconLocked &&
          /\.(exe|lnk)$/i.test(value.path)
        ) {
          try {
            const ic = await extractProgramIcon(value.path);
            if (ic.ok && ic.url) probedIcon = ic.url;
          } catch {
            probedIcon = undefined;
          }
        }
      }
      // ⚠️ 上面有 await（目录探测最长 2 秒），期间自动刷新 / 其它写盘可能已更新数据；
      //    必须重新读最新快照再打补丁，不能拿 await 之前的旧对象整体覆盖。
      const latestNow = dataRef.current ?? data;
      const freshNow = findItemOwner(latestNow, target.id);
      if (!freshNow) {
        setProgramModal(null);
        toast({
          title: "卡片已经不在了",
          description: "这张卡片在编辑期间被删除或移动了，本次修改没有保存。",
          status: "warning",
          duration: 4200,
          isClosable: true,
        });
        return;
      }
      let next = patchItemAt(latestNow, freshNow, (it) => {
        const iconChangedByUser = !!value.icon && value.icon !== it.icon;
        if (!pathChanged) {
          return {
            ...it,
            name: value.name,
            path: value.path,
            icon: value.icon || undefined,
            badge: value.badge || undefined,
            kind: value.kind,
            // 编辑时只允许"从没复制 → 复制"，不回退：已经指向副本的卡片
            // 如果改回 copied=false，展示的 originalPath 就和实际 path 对不上了
            copied: it.copied || value.copied,
            originalPath: value.originalPath ?? it.originalPath,
            args: value.args,
            workDir: value.workDir,
            admin: value.admin,
            /**
             * 用户在这个弹窗里改了图标 → 打「图标锁定」标记。
             *
             * 用户原话：「假设用户把一个 Dll 文件的图标改成了一个他喜欢的，
             * 那么后面刷新的时候不要把这个刷掉了」「用户一般改的时候就只改一个文件」。
             *
             * 所以：只有**用户显式换过图**才锁。没换过（还是原图标）就不锁，
             * 这样刷新还能继续帮他在系统图标变化时更新。
             * 注意要和「设置→图标管理」区分开：那是按后缀管一类，
             * 这里的 iconLocked 只管这一张。
             */
            iconLocked: iconChangedByUser ? true : it.iconLocked,
          };
        }

        // 路径已变：按新路径的形态重算图标 / 类型 / 是否目录
        let nextIcon: string | undefined;
        if (probedIsDir) {
          // 指向目录：必须是文件夹卡（kind=file + isDir=true），默认用内置文件夹图标
          nextIcon =
            iconChangedByUser && value.icon && value.icon !== "preset:folder"
              ? value.icon
              : "preset:folder";
        } else if (iconChangedByUser) {
          // 用户在这个弹窗里亲手换的图标：保留
          nextIcon = value.icon || undefined;
        } else if (it.iconLocked && it.icon && it.icon !== "preset:folder") {
          // 以前用户锁定过的自定义图标：保留
          nextIcon = it.icon;
        } else {
          // 普通程序换路径 / 文件夹改成文件：旧图标（旧 exe 抽的、文件夹图标）
          // 不能留着，换成新 exe 抽到的图标；抽不到就清空交给缩略图接管。
          nextIcon = probedIcon;
        }
        return {
          ...it,
          name: value.name,
          path: value.path,
          icon: nextIcon,
          badge: value.badge || undefined,
          kind: probedIsDir ? "file" : value.kind,
          // 换了路径就不再是"程序目录里的副本"：清掉旧的副本标记与旧路径信息
          copied: undefined,
          originalPath: undefined,
          isDir: probedIsDir ? true : undefined,
          containerPath: undefined,
          args: value.args,
          workDir: value.workDir,
          admin: value.admin,
          iconLocked: iconChangedByUser
            ? true
            : nextIcon === undefined && it.isDir
              ? undefined
              : it.iconLocked,
        };
      });
      const oldPath = curSnapshot?.path ?? "";
      if (pathChanged && oldPath && normalizeStoredPath(oldPath) !== normalizeStoredPath(value.path)) {
        // ⚠️ 旧路径必须记进分页的删除记忆（和重定向分支同一口径）：
        //    否则绑定了源目录的分页下次刷新会把旧文件当成「目录里有、卡片里没有」
        //    再补一张重复卡。
        const pageOfNext = next.pages.find((p) => p.id === freshNow.pageId);
        const tabOfNext = pageOfNext?.tabs.find((t) => t.id === freshNow.tabId);
        const sourceToForget = tabOfNext?.source;
        if (sourceToForget?.dir) {
          const forgotten = addIgnored(sourceToForget, [oldPath]);
          next = {
            ...next,
            pages: next.pages.map((p) =>
              p.id !== freshNow.pageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id !== freshNow.tabId ? t : { ...t, source: forgotten }
                    ),
                  }
            ),
          };
        }
      }
      const saved = await persist(next);
      if (!saved.ok) {
        // persist 已经先 setData(next) 做了乐观更新；写盘失败必须回滚内存，
        // 否则界面上的卡片与提示「仍是修改前的内容」不一致，下次成功写盘还会把它带上去。
        setData(latestNow);
        dataRef.current = latestNow;
        toast({
          title: "修改没有保存",
          description: `程序列表.json 写入失败（${saved.message || "原因未知"}），卡片仍是修改前的内容。`,
          status: "error",
          duration: 5200,
          isClosable: true,
        });
        return;
      }
      if (pathChanged && curSnapshot?.copied) {
        // 原卡是复制卡、现在改走别的路径：旧 library 副本不再被这张卡引用，
        // 按「删除 / 重定向」同一套口径处理（整份副本或入口文件，仍被别的卡用就保留），
        // 移到备份区（可还原），不留孤儿文件。
        const removalTarget = planLibraryRemoval(next, curSnapshot);
        if (removalTarget) {
          void backupPath(removalTarget, "redirect", curSnapshot.name || target.name, {
            cards:collectMeta(latestNow,removalTarget),
          archive: backupArchiveOf(prefs),
          });
        }
      }
      setProgramModal(null);
      toast({ title: "已保存", status: "success", duration: 1800, isClosable: true });
      return;
    }

    addItem({
      id: createId("item"),
      name: value.name,
      path: value.path,
      icon: value.icon || undefined,
      badge: value.badge || undefined,
      kind: value.kind,
      copied: value.copied || undefined,
      originalPath: value.originalPath,
      args: value.args,
      workDir: value.workDir,
      admin: value.admin,
    });
    setProgramModal(null);
  };

  /**
   * 点卡片打开：
   *   - 程序 → 直接启动
   *   - 图片/视频/文档 → 看设置里选的是「系统默认」还是「程序内置查看器」
   *
   * @param opts.skipDedupe 跳过一次「1 秒双击去重」。
   *   只有「内置查看器 → 用系统程序打开」这一个入口需要它，原因见下面那段说明。
   */
  const handleOpen = async (item: LauncherItem, opts: { skipDedupe?: boolean } = {}) => {
    if(item.stack&&item.plan){studio.show("stack",item);return}
    if(virtual(item)){
      if(virtualBusy.current.has(item.id))return
      virtualBusy.current.add(item.id)
      try{
        if(item.plan){
          if(runningPlan.current)return
          runningPlan.current=true
          setProgressName(item.name)
          try{
            const details=await runPlan(item,()=>dataRef.current!,setProgressName)
            if(details.some(x=>x.startsWith("失败")))studio.show("result",item,details.join("\n"))
            else toast({title:item.name,description:details.join(" · ").slice(0,220),status:"info",duration:4200})
            if(!details.some(x=>x.startsWith("已启动")))return
          }finally{runningPlan.current=false;setProgressName("")}
        }else await openOne(item)
        if(!options.private)setRecent(pushRecent(item))
      }catch(e){toast({title:"启动失败",description:String(e),status:"error"})}
      finally{virtualBusy.current.delete(item.id)}
      return
    }
    /**
     * 双击去重（用户明确要求：「一秒内不管点击多少下只启动一遍」）。
     *
     * 用 ref 而不是 state：state 更新是异步的，两次点击落在同一批渲染之前时
     * 第二次读到的还是旧值，守卫等于没有（用户双击实测确实启动了两遍）。
     *
     * key 用「路径」而不是卡片 id：同一张卡双击要去重；
     * 但用户如果真去点另一张不同的卡，不该被误拦（那是两件不同的事）。
     * 目录卡和内置查看器也走这段 —— 双击打开两个资源管理器窗口同样是用户不想要的。
     *
     * ⚠️ 但有一个例外必须跳过（踩过的真 Bug）：
     *    「内置查看器 → 用系统程序打开」这条路，点图片卡时**已经记过一次时间戳**
     *    （打开查看器那一下），而查看器几乎瞬间弹出，用户紧接着点「用系统程序打开」
     *    间隔远小于 1 秒 → 被判定成双击重复 → 直接 return。
     *    界面上表现为：点了完全没反应（查看器还先被关掉了），
     *    只在调试日志里留一条 card:open-deduped。用户会判定"外部打开坏了"。
     */
    const now = Date.now();
    const dedupeKey = launchKey(item);
    if (!opts.skipDedupe) {
      if (
        lastLaunchRef.current.key === dedupeKey &&
        now - lastLaunchRef.current.at < LAUNCH_DEDUPE_MS
      ) {
        flog("card:open-deduped", {
          name: item.name,
          path: item.path,
          sinceMs: now - lastLaunchRef.current.at,
        });
        return;
      }
      lastLaunchRef.current = { key: dedupeKey, at: now };
    } else {
      // 跳过时也刷新时间戳，避免紧接着的第三次点击又被旧戳拦住
      lastLaunchRef.current = { key: dedupeKey, at: now };
    }

    // 同一个程序正在启动中（跨 1 秒窗口的慢启动）也不要重复发起
    if (launchingId === item.id) return;

    flog("card:open", {
      name: item.name,
      path: item.path,
      kind: item.kind,
      isDir: !!item.isDir,
      containerPath: item.containerPath ?? null,
      args: item.args ?? null,
      workDir: item.workDir ?? null,
      admin: !!item.admin,
    });

    // 路径失效：给一次明确的提示 + 直接的修复入口，不要点了没反应
    const pathKey = normalizeStoredPath(item.path);
    if (missingPaths.has(pathKey)) {
      // 失效集合是缓存：文件可能已被还原/放回原处（如从备份还原）。
      // 点击时再实测一次，确实恢复了就继续打开并同步消失描红。
      const recheck = await checkPathsExist([item.path]);
      const stillMissing =
        !recheck.ok ||
        !Array.isArray(recheck.missing) ||
        recheck.missing.some((p) => normalizeStoredPath(p) === pathKey);
      if (stillMissing) {
        toast({
          title: "这个路径已经失效了",
          description: `「${item.name}」指向的文件被移动或删除了。点卡片右上角 ⋮ →「重定向到新路径」重新指一下就行。`,
          status: "error",
          duration: 5200,
          isClosable: true,
        });
        return;
      }
      setMissingPaths((prev) => {
        if (!prev.has(pathKey)) return prev;
        const next = new Set(prev);
        next.delete(pathKey);
        return next;
      });
    }

    // 「整个目录」类型的卡片（path 没有扩展名、指向 library 里的目录）：
    // 目录不是文件，走启动/查看器都只会报"打不开"，正确行为是在资源管理器里打开它。
    //
    // ⚠️ 必须用 openFolder 而不是 revealInFolder：
    //   openFolder     → explorer <目录>       直接进入这个目录（这里要的）
    //   revealInFolder → explorer /select,     停在**父目录**并选中该目录（不是这里要的）
    // 用错的话会表现为「点 B 文件夹卡，打开的是 B 的父目录 A」——用户报过这个 bug。
    if (isDirectoryItem(item)) {
      setLaunchingId(item.id);
      try {
        const r = await openFolder(item.path);
        if (!r.ok) {
          toast({
            title: "打不开这个目录",
            description: r.message,
            status: "error",
            duration: 4000,
            isClosable: true,
          });
          return;
        }
        if (r.degraded) {
          // 目录已经不存在了，后端退化成了打开父目录。必须明确告诉用户，
          // 否则他只看到一个不相关的目录，完全不知道是卡片失效了。
          toast({
            title: "这个目录已经不存在了",
            description: r.message,
            status: "warning",
            duration: 4800,
            isClosable: true,
          });
          return;
        }
        record(item);if(!options.private)setRecent(pushRecent(item));
      } finally {
        setLaunchingId(null);
      }
      return;
    }

    if (item.kind === "file" && prefs.fileOpenMode === "internal") {
      // 只有 library 里的文件能被本地 HTTP 服务发出来；不在库里由查看器给出提示
      setViewerItem(item);
      record(item);if(!options.private)setRecent(pushRecent(item));
      return;
    }

    setLaunchingId(item.id);
    try {
      const r = await launchProgram(item.path, {
        args: item.args,
        workDir: item.workDir,
        admin: item.admin,
      });
      if (!r.ok) {
        // ⚠️ 打开失败**必须弹详情对话框**，不能只弹 toast。
        //
        // 真实场景（用户实测）：系统里 .jpg 的默认关联指向了一个已经不存在的
        // AppX 应用 → os.startfile 抛 `WinError 575 应用程序无法正常启动`。
        // 这种错误用户看不懂，需要**完整原文**发出去问人；toast 几秒就没、还截断。
        //
        // 所以这里弹 OpenFailureDialog：完整错误 + 复制按钮 + 「用内置查看器打开」补救。
        setOpenFailure({
          item,
          via:
            item.kind === "file"
              ? fileOpenModeLabel(prefs.fileOpenMode)
              : item.admin
                ? "管理员身份启动"
                : "系统默认方式",
          message: r.message || "（后端没有返回具体原因）",
        });
        return;
      }
      // 启动成功才记「最近使用」：失败了记进去，下次点还是失败，没有意义
      record(item);if(!options.private)setRecent(pushRecent(item));
    } finally {
      setLaunchingId(null);
    }
  };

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
  const handleReveal = async (item: LauncherItem) => {
    if(virtual(item)){studio.show("edit",item);return}
    // 双击去重：和卡片主体同一个道理 —— 双击路径行会开两个资源管理器窗口。
    // 用独立的 ref，避免「点卡片启动」和「点路径定位」互相误拦（两个不同动作）。
    const now = Date.now();
    const revealKey = normalizeStoredPath(item.containerPath || item.path);
    if (
      lastRevealRef.current.key === revealKey &&
      now - lastRevealRef.current.at < LAUNCH_DEDUPE_MS
    ) {
      flog("card:reveal-deduped", {
        name: item.name,
        target: revealKey,
        sinceMs: now - lastRevealRef.current.at,
      });
      return;
    }
    lastRevealRef.current = { key: revealKey, at: now };

    // ⭐ 复制目录 + 选了入口的卡片：点路径行要打开**副本根目录**，不是入口所在子目录。
    //    用户原话：「下面的路径点击之后就会打开，副本复制的那一整个目录里面的根目录」。
    //    例：path=library\游戏A\bin\game.exe，containerPath=library\游戏A
    if (item.containerPath && isLibraryPath(item.containerPath)) {
      flog("card:reveal", {
        name: item.name,
        target: item.containerPath,
        reason: "containerPath（副本根目录）",
      });
      const r = await openFolder(item.containerPath);
      if (!r.ok) {
        toast({
          title: "打不开这个目录",
          description: r.message,
          status: "error",
          duration: 3500,
          isClosable: true,
        });
      } else if (r.degraded) {
        toast({
          title: "这个目录已经不存在了",
          description: r.message,
          status: "warning",
          duration: 4800,
          isClosable: true,
        });
      }
      return;
    }

    flog("card:reveal", {
      name: item.name,
      target: item.path,
      reason: isDirectoryItem(item) ? "目录卡 → openFolder" : "文件卡 → revealInFolder",
    });

    // 目录卡：用户要的是"进去"，不是"在父目录里选中它"
    if (isDirectoryItem(item)) {
      const r = await openFolder(item.path);
      if (!r.ok) {
        toast({
          title: "打不开这个目录",
          description: r.message,
          status: "error",
          duration: 3500,
          isClosable: true,
        });
      } else if (r.degraded) {
        toast({
          title: "这个目录已经不存在了",
          description: r.message,
          status: "warning",
          duration: 4800,
          isClosable: true,
        });
      }
      return;
    }

    // 文件 / 程序卡：停在所在目录并选中它（这才是 reveal 的正确语义）
    const r = await revealInFolder(item.path);
    if (!r.ok) {
      toast({
        title: "打不开文件夹",
        description: r.message,
        status: "error",
        duration: 3500,
        isClosable: true,
      });
    } else if (r.degraded) {
      toast({
        title: "这个文件已经不存在了",
        description: r.message,
        status: "warning",
        duration: 4800,
        isClosable: true,
      });
    }
  };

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
  const handleCopyIntoLibrary = async (item: LauncherItem) => {
    if (!data || !menuState) return;
    setMenuState(null);

    if (item.copied) {
      toast({
        title: "已经在程序目录里了",
        description: `「${item.name}」指向的就是副本，不用再复制`,
        status: "info",
        duration: 2600,
        isClosable: true,
      });
      return;
    }

    const srcPath = item.path;
    if (!srcPath) {
      toast({ title: "这张卡没有路径", status: "error", duration: 3000, isClosable: true });
      return;
    }

    setCopying(true);
    try {
      // 目录卡整目录拷，文件卡拷单文件
      let newRel = "";
      if (item.isDir) {
        const r = await copyFolderToLibrary(srcPath);
        if (!r.ok || !r.rel) {
          toast({
            title: "复制失败",
            description: r.message || "没能把这个文件夹复制进程序目录",
            status: "error",
            duration: 4600,
            isClosable: true,
          });
          return;
        }
        newRel = r.rel;
      } else {
        const r = await copyProgramToLibrary(srcPath);
        if (!r.ok || !r.rel) {
          toast({
            title: "复制失败",
            description: r.message || "没能把这个文件复制进程序目录",
            status: "error",
            duration: 4600,
            isClosable: true,
          });
          return;
        }
        newRel = r.rel;
      }

      // 改卡片：path 指向副本，保留其它所有字段
      //
      // ⚠️ 必须**一次性**改完「卡片 path + source.ignored」，不能分两步
      //    （踩过的真 Bug，弹了成功提示但实际什么都没改）：
      //      const next = patchItemAt(data, owner, ...)      // 带着新 path
      //      const withIgnored = patchTab(owner.tabId, ...)  // ← 从 data 重新展开！
      //      finalData = withIgnored                          // ← 把 next 整个丢掉
      //    因为 patchTab 内部是 `{...data, pages: data.pages.map(...)}`，
      //    起点永远是**调用方闭包里的旧 data**，不可组合。第二步会把第一步
      //    改的 path 覆盖回去 —— 用户按提示删掉原文件，卡片立刻失效，
      //    而副本白拷一份躺在 library 里没人引用。
      //
      //    现在改成在 patchTab 内部同时做两件事，保证改的是同一份新对象。
      // ⚠️ 复制可能等几十秒，期间自动刷新可能删掉/移走这张卡。
      //    必须用最新数据按 item.id 重新定位：owner 是打开菜单时算的下标，
      //    过期后 patchTab 仍然会返回一份「看似成功」的新数据（它找不到目标
      //    只是原样返回，并不返回 null），以前这里 `if (!patched) return` 拦不住，
      //    结果弹「已复制进程序目录」但卡片实际没改，副本变成没人引用的孤儿。
      const latest = dataRef.current ?? data;
      const freshOwner = findItemOwner(latest, item.id);
      if (!freshOwner) {
        toast({
          title: "卡片已经不在了",
          description:
            `「${item.name}」在复制期间被删除或移动了，副本已复制进程序目录但没有卡片引用它。` +
            "可以重新添加一次，或到 library 里手动清理。",
          status: "warning",
          duration: 5200,
          isClosable: true,
        });
        return;
      }
      const patched = patchItemAt(latest, freshOwner, (it) => ({
        ...it,
        path: newRel,
        copied: true,
        originalPath: it.originalPath || srcPath,
      }));
      // 若这个分页绑了源目录，把原路径记进 ignored（否则下次刷新按旧路径再补一张）
      const pageOfPatched = patched.pages.find((p) => p.id === freshOwner.pageId);
      const tabOfPatched = pageOfPatched?.tabs.find((t) => t.id === freshOwner.tabId);
      const sourceForTab = tabOfPatched?.source;
      const finalData: LauncherData = sourceForTab?.dir
        ? {
            ...patched,
            pages: patched.pages.map((p) =>
              p.id !== freshOwner.pageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id !== freshOwner.tabId
                        ? t
                        : { ...t, source: addIgnored(sourceForTab, [srcPath]) }
                    ),
                  }
            ),
          }
        : patched;

      const saved = await persist(finalData);
      if (!saved.ok) {
        // 写盘失败回滚内存，卡片保持原样指向原位置
        setData(latest);
        dataRef.current = latest;
        toast({
          title: "复制结果没能保存",
          description:
            `「${item.name}」的副本已经复制进程序目录，但程序列表.json 写入失败` +
            `（${saved.message || "原因未知"}），卡片还指着原位置。请处理后再试。`,
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }
      toast({
        title: "已复制进程序目录",
        description:
          `「${item.name}」现在指向副本，原文件可以删了。` +
          `（刷新不会再改它 —— 它已经和原位置没关系了）`,
        status: "success",
        duration: 4200,
        isClosable: true,
      });
    } finally {
      setCopying(false);
    }
  };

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

  const dropOnCard = (targetIndex: number) => {
    if (!data || !dragging || !activePage || !activeTab) return;
    if (activeTab.sort && activeTab.sort.mode !== "default") {
      // 排序模式下画面由 sortItems 决定，拖拽原数组只会改写底层顺序而画面不动
      setDragging(null);
      toast({
        title: "当前排序下不能拖拽调序",
        description: "已开启按名字 / 大小 / 类型排序；切回「默认」排序后可手动拖拽调整顺序",
        status: "info",
        duration: 3200,
        isClosable: true,
      });
      return;
    }
    const from = dragging.owner;
    const sameTab = from.pageId === activePage.id && from.tabId === activeTab.id;

    if (sameTab && from.index === targetIndex) {
      setDragging(null);
      return;
    }

    const item = getItemAtSafe(data, from);
    if (!item) {
      setDragging(null);
      return;
    }

    // 先算出「去掉原卡片之后」的数组，再按目标下标插入
    // （否则同标签内向后拖动时下标会差一位）
    const sourceItems = getTabItemsSafe(data, from);
    const withoutSource = sourceItems.filter((_, i) => i !== from.index);

    let nextData: LauncherData;
    if (sameTab) {
      // ⚠️ 同标签内拖动时，目标下标要按「去掉自己之后」的数组修正：
      //   原数组 [A,B,C,D]，把 A(index 0) 拖到 C(index 2) 上
      //   去掉 A 后是 [B,C,D]，用户说的"C 的位置"在这个新数组里是 index 1
      //   （因为 C 从 2 变成了 1）。
      //   漏了这个 -1 就会「拖到 C 上却落在 C 后面」，手感明显不对。
      //   向后拖（from.index < targetIndex）时才需要减 1；向前拖不用。
      //   —— 本文件 reorderTabs() 里就是这么写的，卡片拖拽这条路径曾漏改。
      const corrected = from.index < targetIndex ? targetIndex - 1 : targetIndex;
      const insertAt = Math.max(0, Math.min(withoutSource.length, corrected));
      const reordered = [...withoutSource];
      reordered.splice(insertAt, 0, item);
      nextData = replaceTabItems(data, activePage.id, activeTab.id, reordered);
    } else {
      // 跨标签：原标签删掉一张，目标标签插入一张
      nextData = replaceTabItems(data, from.pageId, from.tabId, withoutSource);
      const destItems = getTabItemsSafe(nextData, {
        pageId: activePage.id,
        tabId: activeTab.id,
        index: 0,
      });
      const insertAt = Math.max(0, Math.min(destItems.length, targetIndex));
      const inserted = [...destItems];
      inserted.splice(insertAt, 0, item);
      nextData = replaceTabItems(nextData, activePage.id, activeTab.id, inserted);
      // 跨标签搬家：给原标签记删除记忆，否则刷新会把它加回原标签造成重复卡
      nextData = rememberSourceAfterMove(nextData, from, item);
    }

    void persist(nextData);
    setDragging(null);
  };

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

  const dropOnTab = (pageId: string, tabId: string) => {
    if (!data || !dragging) return;
    const from = dragging.owner;
    if (from.pageId === pageId && from.tabId === tabId) {
      // 拖回自己原来的标签：不做事（避免误把卡片挪到末尾）
      setDragging(null);
      return;
    }
    const item = getItemAtSafe(data, from);
    if (!item) {
      setDragging(null);
      return;
    }
    const sourceItems = getTabItemsSafe(data, from);
    let nextData = replaceTabItems(
      data,
      from.pageId,
      from.tabId,
      sourceItems.filter((_, i) => i !== from.index)
    );
    const destItems = getTabItemsSafe(nextData, { pageId, tabId, index: 0 });
    nextData = replaceTabItems(nextData, pageId, tabId, [...destItems, item]);
    // 从原标签移走了自动卡片 → 记删除记忆，否则刷新会把它加回原标签造成重复
    nextData = rememberSourceAfterMove(nextData, from, item);
    void persist(nextData);
    setDragging(null);
    const page = data.pages.find((p) => p.id === pageId);
    const tab = page?.tabs.find((t) => t.id === tabId);
    toast({
      title: "已移动",
      description: `「${item.name}」→「${page?.name ?? ""} / ${tab?.name ?? ""}」`,
      status: "success",
      duration: 2200,
      isClosable: true,
    });
  };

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
  const bulkFavorite = (next: boolean) => {
    if (!data || !activePage || !activeTab || !selectedIds.size) return;
    const ids = selectedIds;
    const nextData: LauncherData = {
      ...data,
      pages: data.pages.map((p) =>
        p.id !== activePage.id
          ? p
          : {
              ...p,
              tabs: p.tabs.map((t) =>
                t.id !== activeTab.id
                  ? t
                  : {
                      ...t,
                      items: t.items.map((it) =>
                        ids.has(it.id) ? { ...it, favorite: next ? true : undefined } : it
                      ),
                    }
              ),
            }
      ),
    };
    void persist(nextData);
    toast({
      title: next ? `已收藏 ${ids.size} 个` : `已取消收藏 ${ids.size} 个`,
      description: next ? "它们会出现在主页收藏区，原分页的卡片位置不变" : undefined,
      status: next ? "success" : "info",
      duration: 2400,
      isClosable: true,
    });
    setSelectedIds(new Set());
  };

  const handleDeleteSelected = () => {
    if(selectedItems.some(i=>i.locked)){setBulkConfirm(false);toast({title:"包含锁定卡片，请先解锁",status:"warning"});return}
    // ⚠️ 早退也要关弹窗：切分页会清空 selectedIds（见上面那个 useEffect），
    //    此时用户再点确认框里的「删除选中」，以前会直接 return 而不关弹窗 ——
    //    标题变成「删除选中的 0 个？」，点确认毫无反应，看起来像程序卡死。
    if (!data || !activeTab || !selectedIds.size) {
      setBulkConfirm(false);
      setPendingDelete(null);
      toast({
        title: "选择已失效",
        description: "切换过页面或标签，之前勾选的卡片已取消。请重新勾选后再删除。",
        status: "info",
        duration: 3200,
        isClosable: true,
      });
      return;
    }
    const count = selectedItems.length;
    const removed = selectedItems;
    const beforeBulkDelete = dataRef.current ?? data;
    const next = patchTab(activeTab.id, (tab) => ({
      ...tab,
      items: tab.items.filter((it) => !selectedIds.has(it.id)),
      // 批量删的「删除记忆」：否则下次刷新它们会从源目录里被加回来
      source: rememberDeletions(
        tab.source,
        tab.items.filter((it) => selectedIds.has(it.id))
      ),
    }));
    setSelectedIds(new Set());
    // ⚠️ 必须关的是 `bulkConfirm`（批量确认框的状态），不是 `pendingDelete`。
    //    这里曾经写成 `setPendingDelete(null)`（单张删除对话框的状态）——
    //    批量删完数据是对的，但确认框**不关闭**，标题从「删除选中的 2 个？」
    //    变成「删除选中的 0 个？」继续盖在界面上；它是一层模态遮罩，
    //    用户点不到下面任何卡片，看起来像「程序卡死」。
    setBulkConfirm(false);
    setPendingDelete(null);

    // 批量删也要处理 library 副本：以前只删记录，副本永远留在 library 里当孤儿
    // （既没人引用，界面也看不到，只能手动翻目录找）—— 和单张删除的行为对不上。
    void (async () => {
      if (!next) return;
      // 先确认列表真的写进去了，再动磁盘。写盘失败时删副本会造成
      // 「卡片还在、文件没了」，是最坏的一种不一致。
      const saved = await persist(next);
      if (!saved.ok) {
        // 写盘失败回滚内存：不能界面卡片已经消失、提示却说「删除没有完成」
        setData(beforeBulkDelete);
        dataRef.current = beforeBulkDelete;
        toast({
          title: "删除没有完成",
          description:
            `程序列表.json 写入失败（${saved.message || "原因未知"}），` +
            "为避免「卡片还在、文件已删」，本次没有动 library 里的副本。",
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }

      // 删掉的卡片也要从「最近使用」缓存里清掉，别留死链
      setRecent(removeRecentByIds(removed.map((it) => it.id)));

      let backedUp = 0;
      let removedCopies = 0;
      let kept = 0;
      // 同一份副本（整个项目目录）只处理一次：同批删了项目里的多张卡时，
      // 第一次已经把它整体备份/删掉了，后面的卡不能再报"备份失败"。
      const handled: string[] = [];
      // ⚠️ 判断「还有没有别的卡在用」必须基于**删除之后**的数据。
      //    以前用删除前的 `data`：同批被删的另一张卡仍被算作"还在使用"，
      //    于是副本既不备份也不删，还提示用户"仍被别的卡片使用，已保留"——
      //    而那张"别的卡片"刚刚也被删了，用户回头找不到任何引用者。
      for (const it of removed) {
        if (!isLibraryPath(it.path)) continue;
        // 删除后还找得到 → 说明这张卡其实没被删掉，跳过
        if (findItemOwner(next, it.id)) continue;
        // 处理整份副本（复制目录进来的卡片只删入口会留下半套文件）
        const target = planLibraryRemoval(next, it);
        if (!target) {
          kept += 1;
          continue;
        }
        const key = normalizeStoredPath(target);
        if (
          handled.some(
            (h) => key === h || key.startsWith(`${h}/`) || h.startsWith(`${key}/`)
          )
        ) {
          continue;
        }
        if (prefs.autoBackup) {
          const b = await backupPath(target, "delete", it.name, {
            cards:collectMeta(beforeBulkDelete,target),
          archive: backupArchiveOf(prefs),
          });
          if (b.ok) {
            backedUp += 1;
            handled.push(key);
          }
        } else {
          const r = await deleteLibraryPaths([target]);
          if (r.ok) {
            removedCopies += 1;
            handled.push(key);
          }
        }
      }
      const bits: string[] = [];
      if (backedUp > 0) bits.push(`${backedUp} 个副本已移到备份（可还原）`);
      if (removedCopies > 0) bits.push(`${removedCopies} 个副本已永久删除`);
      if (kept > 0) bits.push(`${kept} 个副本仍被别的卡片使用，已保留`);
      toast({
        title: `已删除 ${count} 个`,
        description: `列表记录已移除${bits.length ? "，" + bits.join("，") : ""}`,
        duration: bits.length ? 4200 : 3200,
        isClosable: true,
      });
    })();
  };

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

  const handleAddChoice = (choice: AddChoice, storage: AddStorage) => {
    flog("add:pick", { choice, storage });
    if (addBusyRef.current) {
      flog("add:blocked", { choice, storage, reason: "上一次添加还没走完" });
      return;
    }
    if (choice === "file") {
      if (storage === "copy") {
        void handleCopyProgram();
      } else {
        setProgramModal({ mode: "create", item: null });
      }
      return;
    }

    if (choice === "folder") {
      if (storage === "copy") {
        void handleCopyFolder();
      } else {
        void handleAddFolderLink();
      }
      return;
    }

    if (choice === "game") {
      // 游戏或项目：选目录 → 挑里面的启动脚本 → 给脚本建一张卡。
      // 复制 = 整个目录搬进 library（handleCopyFolder 正好就是这个流程）；
      // 引用 = 不复制，卡片指向原脚本，工作目录 = 脚本所在文件夹。
      if (storage === "copy") {
        void handleCopyFolder();
      } else {
        void handleGameLink();
      }
      return;
    }

    // contents：两种都进导入向导，由向导里的开关决定
    void handleImportFolder(storage === "copy");
  };

  /**
   * 「一整个文件夹 + 引用」：建一张指向原目录的文件夹卡。
   *
   * 和「复制目录」的区别只有一个：**不拷贝**，卡片 path 就是原目录。
   * 引用模式下这个分页不绑 source —— 它就是一张"打开这个目录"的快捷方式，
   * 目录内容变了卡片本身也不会变（要同步请用「文件夹里的东西」那个选项）。
   */
  const handleAddFolderLink = async () => {
    if (!data || copying || addBusyRef.current) return;
    addBusyRef.current = true;
    try {
      const picked = await pickFolder();
      if (!picked.ok) return;
      if (!addProgress.start()) {
        toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
        return;
      }
      addItem(
        {
          id: createId("item"),
          name: picked.name || "文件夹",
          path: picked.path,
          kind: "file",
          isDir: true,
          icon: "preset:folder",
        },
        `「${picked.name}」已添加（引用原位置，不占空间；原文件夹挪走就失效了）`
      );
      addProgress.update(100, picked.name || "文件夹");
      addProgress.finish(true);
    } finally {
      addBusyRef.current = false;
    }
  };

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

  const handleGameLink = async () => {
    if (!data || addBusyRef.current) return;
    addBusyRef.current = true;
    try {
      const picked = await pickFolder();
      if (!picked.ok) return;
      setGameLink({
        dir: picked.path,
        name: picked.name || picked.path.split(/[\\/]/).filter(Boolean).pop() || "目录",
        scanning: true,
        candidates: [],
        total: 0,
        hidden: 0,
        error: "",
      });
      const r = await listEntryCandidates(picked.path);
      setGameLink((cur) =>
        cur && cur.dir === picked.path
          ? {
              ...cur,
              scanning: false,
              candidates: r.items,
              total: r.total,
              hidden: r.hidden,
              error: r.ok ? "" : r.message || "读不到这个目录",
            }
          : cur
      );
    } finally {
      // 入口弹窗已经打开、扫描也完成了，这条链路结束，放开闸门
      addBusyRef.current = false;
    }
  };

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

  const handleGameLinkPicked = async (result: EntryPickResult) => {
    const g = gameLink;
    setGameLink(null);
    if (!result || !g) return;

    if (result.kind === "folder") {
      // 「整个目录」：和「一整个文件夹 + 引用」一样，建文件夹卡
      if (!addProgress.start()) {
        toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
        return;
      }
      addItem(
        {
          id: createId("item"),
          name: g.name || "文件夹",
          path: g.dir,
          kind: "file",
          isDir: true,
          icon: "preset:folder",
        },
        `「${g.name}」已添加（引用原位置，不占空间；原文件夹挪走就失效了）`
      );
      addProgress.update(100, g.name || "文件夹");
      addProgress.finish(true);
      return;
    }

    if (result.kind === "manual") {
      const picked = await pickProgramFile("any");
      if (!picked.ok) return;
      await addGameLinkCard(picked.path, picked.name);
      return;
    }

    // 列表里挑中的入口脚本
    await addGameLinkCard(result.entry.path, result.entry.name);
  };

  /**
   * 「复制程序」：其实不只能复制程序，也可以复制资源文件
   * （图片、视频、psd、zip、模型…），统一复制进 library/。
   *
   * 关键区别在「点开时怎么处理」：
   *   - 可执行文件（exe/lnk/bat…） → kind="program"，点一下直接启动
   *   - 其它资源文件               → kind="file"，点开走设置里选的打开方式
   *     （系统默认程序 / 程序内置查看器），并在提示里说清楚当前用的是哪种。
   */
  const handleCopyProgram = async () => {
    if (!data || copying || addBusyRef.current) return;
    addBusyRef.current = true;
    setCopying(true);
    try {
      const picked = await pickProgramFile("program");
      if (!picked.ok) return;
      if (!addProgress.start()) {
        toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
        return;
      }
      const copied = await copyProgramToLibrary(picked.path);
      if (!copied.ok) {
        addProgress.finish(false, copied.message || "复制失败");
        toast({
          title: "复制失败",
          description: copied.message,
          status: "error",
          duration: 4200,
          isClosable: true,
        });
        return;
      }

      const isProgram = isExecutablePath(picked.path);
      const relPath = copied.rel || copied.path;

      // 大图标：程序从 exe 里抽；图片可以直接拿副本自己当图标
      let icon: string | undefined;
      if (isProgram) {
        const ic = await extractProgramIcon(copied.path);
        icon = ic.ok ? ic.url : undefined;
      } else if (viewerKindOf(picked.path) === "image") {
        const u = await libraryUrl(relPath);
        if (u.ok) icon = u.url;
      }

      // 复制进来的本来是快捷方式时，后端已经把它展开成真身再复制了 ——
      // 必须在提示里说清楚，否则用户会以为"我复制的是一张快捷方式，怎么变成 exe 了"。
      const expandedNote = copied.expandedFrom
        ? `（原「${copied.expandedFrom.split(/[\\/]/).pop()}」是快捷方式，已展开成真正指向的程序「${copied.name}」）`
        : "";

      addItem(
        {
          id: createId("item"),
          name: picked.name,
          // 相对路径：整个文件夹拷到别的电脑也还能打开
          path: relPath,
          icon,
          kind: isProgram ? "program" : "file",
          copied: true,
          originalPath: picked.path,
        },
        isProgram
          ? `「${picked.name}」已复制进程序目录${expandedNote}，原文件可以删了`
          : `「${picked.name}」是${describeResourceKind(picked.path)}，已复制进程序目录${expandedNote}。` +
            `点开时用「${fileOpenModeLabel(prefs.fileOpenMode)}」打开` +
            `（可在 设置 → 高级 → 程序启动器 里切换成系统默认 / 内置查看器）`
      );
      addProgress.finish(true);
    } finally {
      setCopying(false);
      addBusyRef.current = false;
    }
  };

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
  const handleImportConfirm = async (choice: ImportChoice) => {
    const target = importFolder;
    if (!data || !activePage || !activeTab || !target) return;

    setImportFolder(null);
    importCancelRef.current = false;
    /** 复制阶段已开始：此时引擎不再响应取消，不能再伪造「已取消」 */
    let copyStageStarted = false;
    // 灵动岛立即显示进度（不再用全屏遮罩挡界面）；取消入口放在岛右侧
    if (
      !addProgress.start({
        onCancel: () => {
          importCancelRef.current = true;
        },
      })
    ) {
      toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
      return;
    }

    try {
      const result = await importFolderToCards({
        folderPath: target.path,
        mode: choice.mode,
        // 复制模式：把文件拷进 library，卡片指向副本（彻底独立）
        copyIntoLibrary: target.copyIntoLibrary === true,
        onProgress: (p) => {
          const stage = p.stage || "";
          // 进入复制阶段：归零进度（上一阶段建卡已到 100%，不归零会把它钳死），
          // 并隐藏取消按钮（文件已经在真拷了，中途停会留下孤儿副本）。
          if (!copyStageStarted && stage.startsWith("正在复制")) {
            copyStageStarted = true;
            addProgress.reset(stage);
            addProgress.disableCancel();
            return;
          }
          // 扫描/建卡阶段：用 done/total 算百分比，右侧显示当前阶段
          const total = p.total > 0 ? p.total : 0;
          if (total > 0) addProgress.update((p.done / total) * 100, stage);
          else addProgress.update(0, stage);
        },
        shouldCancel: () => importCancelRef.current,
      });

      if (!result.ok) {
        // 用户主动取消不是错误：给一句"已取消"就够了，别吓唬他
        if (result.cancelled) {
          addProgress.finish(false, "", true);
          toast({
            title: "已取消",
            description: "没有添加任何卡片",
            status: "info",
            duration: 2400,
            isClosable: true,
          });
          return;
        }
        addProgress.finish(false, result.message || "导入失败");
        toast({
          title: "没能导入这个目录",
          description: result.message || "目录里没有可添加的内容",
          status: "error",
          duration: 4600,
          isClosable: true,
        });
        return;
      }

      if (!result.items.length) {
        addProgress.finish(false, result.message || "目录是空的");
        toast({
          title: "没有可添加的内容",
          description: result.message || "这个目录是空的",
          status: "info",
          duration: 3200,
          isClosable: true,
        });
        return;
      }

      // 记住源目录 = 这个分页以后能刷新同步
      //
      // ⚠️ 一个分页只能绑一个源目录（source 是单个对象，不是数组）。
      //    所以这里必须防「二次导入覆盖」：
      //    分页已经绑了目录 A，用户又导入目录 B（不管勾没勾"记住"），
      //    如果直接把 source 换成 B，下次刷新就会拿 B 的内容去比 A 的卡片 →
      //    A 的卡片全被判「目录里没了」→ 整批删除并落盘（实测丢数据）。
      //
      //    处理方式：
      //      · 用户在 B 这次勾了「记住」→ 明确想换源：允许覆盖，但要提示
      //      · 用户在 B 这次没勾「记住」→ 保留原来的 A（否则 B 的卡会被 A 的刷新删掉）
      //    两种情况下，B 的这批卡片都记进 `ignored`（用 B 的路径形式存），
      //    防止旧 source 的刷新把它们当"目录里没了"删掉。
      // 用于结果提示文案；真正落盘用的 source 在 patchTab 里从最新 tab.source 计算
      const oldSource = activeTab.source;

      // ⚠️ 用户中途点了「取消」时**不能**绑源目录。
      //    取消的语义是「后面的不要再加了」，但那张目录里还有几千个没加的条目 —
      //    一旦绑上 source，下次刷新就会把它们全部当成「新增」补回来，
      //    等于取消按钮失效（实测：取消掉的 38400 张会在下一次刷新时瞬间灌满）。
      //    所以取消时：不绑源；如果本来就有源，把这次已加的部分记进 ignored。
      const cancelled = result.cancelled;

      // ⚠️⚠️ 复制模式（target.copyIntoLibrary）**绝不绑 source**。
      //
      //    用户的原话：
      //      「复制完了之后，内部和复制的原路径已经没有任何关系了。
      //       我为了方便把工作区复制到程序内部，然后把几个框架引用的工作区路径改成内部，
      //       原来的工作区已经彻底被我删干净了。我不会一次存两份。」
      //
      //    所以复制出来的卡片是**快照**：源目录后来新增/删除/改名都不该影响它。
      //    如果这里绑上 source，下次刷新会拿源目录去比 library 里的副本路径
      //    —— 两套路径根本对不上，会把所有副本卡判成「目录里没了」然后整批删掉。
      const copiedMode = target.copyIntoLibrary === true;

      // 如果换源了（或原本就有别的源），把这次导入的卡片路径记进新 source 的
      // ignored 里吗？不需要 —— 换源后它们**属于**新源目录，刷新时会正常匹配。
      // 但如果**没换源**而原有 source 是另一个目录，这批卡片对旧源来说就是
      // "目录里不该有的东西"，必须记进 ignored，否则旧源的刷新会删掉它们。
      const replacingSource =
        !copiedMode && !!choice.remember && !!oldSource?.dir && oldSource.dir !== target.path;

      let skippedDupCount = 0;
      let freshCount = 0;
      const next = patchTab(activeTab.id, (tab) => {
        // 按规范化 path 过滤本分页已有项（同时去本批内部重复）：
        // 以前直接 [...tab.items, ...result.items] 追加，重复引用同一目录会让卡片成倍堆积，
        // 且源文件仍在 diff_dir 不会报 removed，刷新同步永远清不掉。
        const existingPaths = new Set(tab.items.map((it) => normalizeStoredPath(it.path)));
        const freshItems: LauncherItem[] = [];
        for (const it of result.items) {
          const key = normalizeStoredPath(it.path);
          if (existingPaths.has(key)) continue;
          existingPaths.add(key);
          freshItems.push(it);
        }
        skippedDupCount = result.items.length - freshItems.length;
        freshCount = freshItems.length;

        // source 必须在 patchTab 回调里以**最新的 tab.source** 为基底算：
        // 导入可能持续很久，期间用户删卡/移动卡写入的 ignored 不能用导入开始时的
        // activeTab.source 旧快照覆盖（否则下次刷新被删卡片会复活 / 源绑定被回滚）。
        const latestSource = tab.source;
        let nextSource: TabSource | undefined;
        if (cancelled || copiedMode) {
          // 取消 / 复制模式：不动 source；如果旧源存在，把这次加的卡记进它的 ignored
          // （防止旧源的刷新把这批"不属于它"的卡当垃圾删掉）
          nextSource = latestSource?.dir
            ? addIgnored(latestSource, result.items.map((it) => it.path))
            : undefined;
        } else if (choice.remember) {
          nextSource = {
            dir: target.path,
            mode: choice.mode,
            autoRefresh: true,
            lastSyncAt: Date.now(),
          };
        } else {
          // 不勾「记住」：保留原有 source（可能是上一个目录，也可能没有）
          nextSource = latestSource;
        }
        if (!cancelled && !copiedMode && !choice.remember && latestSource?.dir && latestSource.dir !== target.path) {
          // 保留旧源 + 这批卡不属于旧源 → 全部记进删除记忆（= 刷新别管它们）
          nextSource = addIgnored(latestSource, result.items.map((it) => it.path));
        }
        return {
          ...tab,
          items: [...tab.items, ...freshItems],
          source: nextSource ?? tab.source,
        };
      });

      if (!next) {
        addProgress.finish(false, "目标分页已不存在");
        toast({
          title: "导入的内容没能加进列表",
          description:
            "导入期间目标分页已经不存在了（可能被删除），卡片没有建出来。" +
            (copiedMode ? "复制进程序目录的副本可能已经成为无主文件，可在 library 里手动清理。" : ""),
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }

      // ⚠️ 必须看写盘结果：写盘失败（磁盘满 / 文件被占用 / 保护模式）时
      //    卡片只在内存里，重启就没了。以前这里照样弹「已导入」，
      //    用户以为已经加好，关掉程序再开发现全没了。
      const saved = await persist(next);
      if (!saved.ok) {
        addProgress.finish(false, saved.message || "没能保存到程序列表");
        toast({
          title: "导入的内容没能保存",
          description:
            `程序列表.json 写入失败（${saved.message ?? "原因未知"}）。` +
            `这次导入的 ${result.items.length} 张卡片只在本次运行有效，重启后会消失。`,
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }

      const bits: string[] = [];
      if (result.fileCards) bits.push(`${result.fileCards} 个文件`);
      if (result.dirCards) bits.push(`${result.dirCards} 个目录`);
      // 有截断/部分复制失败说明（result.message）时绝不提示「原目录可以删了」，并把原因亮出来
      const msgNote = (result.message || "").trim();
      const hasIssues = !result.cancelled && msgNote.length > 0;
      const tail = copiedMode
        ? (hasIssues ? " · 部分已复制进程序目录" : " · 已复制进程序目录（原目录可以删了）")
        : replacingSource
          ? " · 已切换到这个目录（原来的同步已解除）"
          : choice.remember
            ? " · 已开启自动刷新"
            : "";
      if (freshCount === 0 && skippedDupCount > 0) {
        toast({
          title: "没有新内容可添加",
          description: `目录里的 ${skippedDupCount} 项在当前分页都已存在，已全部跳过重复。`,
          status: "info",
          duration: 3400,
          isClosable: true,
        });
      } else {
        toast({
          title: result.cancelled
            ? "已取消（已加的先留着）"
            : hasIssues
              ? copiedMode
                ? "部分复制完成（未全部导入）"
                : "部分导入完成（目录未全部读取）"
              : "已导入",
          description:
            `「${target.path.split(/[\\/]/).pop() || "目录"}」：` +
            (bits.length ? bits.join(" + ") : `${freshCount} 张卡片`) +
            tail +
            (skippedDupCount > 0 ? ` · 已跳过 ${skippedDupCount} 个重复项` : "") +
            (hasIssues ? ` · ${msgNote}（未导入的源文件请保留）` : ""),
          status: hasIssues ? "warning" : "success",
          duration: hasIssues ? 6500 : 3400,
          isClosable: true,
        });
      }
      if (result.cancelled) addProgress.finish(false, "", true);
      else addProgress.finish(true);
    } catch (e) {
      addProgress.finish(false, String(e));
      toast({
        title: "导入出错",
        description: String(e),
        status: "error",
        duration: 5000,
        isClosable: true,
      });
    } finally {
      importCancelRef.current = false;
    }
  };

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
  const handleCopyFolder = async () => {
    if (!data || copying || addBusyRef.current) return;
    addBusyRef.current = true;
    setCopying(true);
    try {
      const picked = await pickFolder();
      if (!picked.ok) return;
      flog("entry:pick-dir", { dir: picked.path, name: picked.name });

      const dirName = picked.name || picked.path.split(/[\\/]/).filter(Boolean).pop() || "目录";
      // 先把弹窗打开（显示「正在读目录…」），避免点了没反应
      setEntryPicker({
        dir: picked.path,
        name: dirName,
        scanning: true,
        candidates: [],
        total: 0,
        hidden: 0,
        error: "",
        bytes: 0,
      });

      const r = await listEntryCandidates(picked.path);
      // 体积估算：整目录任务要显示「这一坨多大」，用户才好判断要不要现在拷。
      // 单个文件的体积候选里已经有了，目录总量单独问后端（只算一层 + 递归元数据）。
      let dirBytes = 0;
      let bytesPartial = false;
      try {
        const info = await getPathInfo(picked.path);
        if (info.ok && info.isDir) {
          dirBytes = info.bytes;
          // 后端数大目录有 2 秒上限，超时给的是下限值 —— 一路带到界面显示「≥」
          bytesPartial = info.partial === true;
        }
      } catch {
        /* 算不出来就显示「体积未知」，不影响流程 */
      }
      flog("entry:scan", {
        dir: picked.path,
        ok: r.ok,
        total: r.total,
        candidates: r.items.length,
        hidden: r.hidden,
        bytes: dirBytes,
        bytesPartial,
        message: r.message,
      });

      setEntryPicker((cur) =>
        cur && cur.dir === picked.path
          ? {
              ...cur,
              scanning: false,
              candidates: r.items,
              total: r.total,
              hidden: r.hidden,
              bytes: dirBytes,
              bytesPartial,
              error: r.ok ? "" : r.message || "读不到这个目录",
            }
          : cur
      );
    } finally {
      setCopying(false);
      // 入口弹窗已经打开、扫描也完成了，这条链路结束，放开闸门
      addBusyRef.current = false;
    }
  };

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
  const handleEntryPicked = async (result: EntryPickResult) => {
    const picker = entryPicker;
    setEntryPicker(null);
    if (!result) return;

    const pending = pendingRedirectRef.current;

    /* ---------- ① 手动选其它文件 ----------
     *
     * ⚠️ 这里以前是「选完直接建卡、**不复制**」，是个严重的半成品：
     *    列表只扫一层，游戏主程序在 `bin\win64\Game.exe` 时列表里根本没有，
     *    用户只能点「手动选其它文件」→ 选完得到一张 `copied: false` 的引用卡
     *    （path 是源文件绝对路径），但界面提示「已添加」。
     *    用户以为"已经拷进程序里了"，实际一个字节都没复制；
     *    源目录一删改，这张卡立刻失效，而"拷走就能换机器用"这个卖点
     *    在这条路径上完全不成立（用户报的真问题）。
     *
     * 现在的规则：
     *   1. 选中的文件**落在源目录内** → 转成正常的 entry 流程（复制 + containerPath），
     *      等于替用户把「入口在子目录」这个场景补上了；
     *   2. 选中的文件**在源目录外** → 老实按引用卡处理，并且提示文案说清楚
     *      「这是引用，没复制」，不能再说"已添加"。
     */
    if (result.kind === "manual") {
      const picked = await pickProgramFile("any");
      if (!picked.ok) {
        // 重定向场景下要把 pending 清掉，否则下次会误进收尾分支
        pendingRedirectRef.current = null;
        return;
      }
      flog("entry:manual", { path: picked.path, sourceDir: picker?.dir });

      // 判断选中的文件是否在源目录里面（同目录 / 子目录都算）
      const srcDir = picker?.dir ?? "";
      const normSrc = normalizeStoredPath(srcDir).replace(/\/+$/, "");
      const normPicked = normalizeStoredPath(picked.path);
      const insideSource = !!normSrc && normPicked.startsWith(`${normSrc}/`);

      if (insideSource) {
        // 算它相对源目录的路径，转成正式入口流程
        const rel = picked.path.slice(srcDir.length).replace(/^[\\/]+/, "");
        flog("entry:manual-inside", { rel, sourceDir: srcDir });
        // 复用「entry + now/queue」逻辑：构造一个假候选走同一条路
        const fakeEntry: EntryCandidate = {
          name: picked.name,
          path: picked.path,
          rel,
          kind: isExecutablePath(picked.path) ? "program" : "other",
          ext: (picked.path.match(/\.[A-Za-z0-9]+$/)?.[0] ?? "").toLowerCase(),
          bytes: 0,
        };
        // 直接内联复制逻辑（不能递归调 handleEntryPicked，因为 entryPicker 已清空）
        setCopying(true);
        try {
          const copied = await flogAsync(
            "copy:folder",
            { dir: srcDir, entry: rel },
            () => copyFolderToLibrary(srcDir, rel)
          );
          if (!copied.ok) {
            if (pending) {
              pendingRedirectRef.current = null;
              // ⚠️ 不能只写 setRedirectError：进入「挑入口」分支时
              //    applyRedirect 已经 setRedirectTarget(null)，承载 redirectError
              //    的 RedirectModal 早已关闭 —— 写进去没有任何组件在渲染，
              //    用户点完「立即复制」界面就停在首页，连个提示都没有。
              //    这类收尾错误必须走 toast。
              toast({
                title: "重定向失败",
                description:
                  (copied.message || "没能把这个目录复制进程序目录") +
                  "。原来那张卡片没有被改动。",
                status: "error",
                duration: 6000,
                isClosable: true,
              });
              return;
            }
            toast({
              title: "复制目录失败",
              description: copied.message || "没能把这个目录复制进程序目录",
              status: "error",
              duration: 5200,
              isClosable: true,
            });
            return;
          }
          const containerRel = copied.containerRel || copied.rel;
          const entry = copied.entry;
          const finalRel = entry?.rel || containerRel;
          const finalName = entry?.name || fakeEntry.name || copied.name || "入口";
          const ic = await extractProgramIcon(entry?.path || finalRel);
          if (pending) {
            pendingRedirectRef.current = null;
            setRedirectBusy(true);
            try {
              await finishRedirect(
                pending.item,
                pending.owner,
                { ...pending.value, isDir: false },
                finalRel,
                pending.oldPath,
                containerRel
              );
            } finally {
              setRedirectBusy(false);
            }
            return;
          }
          addItem(
            {
              id: createId("item"),
              name: finalName,
              path: finalRel,
              icon: ic.ok ? ic.url : undefined,
              kind: isExecutablePath(finalRel) ? "program" : "file",
              copied: true,
              originalPath: srcDir,
              containerPath: containerRel,
            },
            `「${finalName}」已复制进程序目录，点一下启动；点路径行打开副本目录`
          );
        } finally {
          setCopying(false);
        }
        return;
      }

      // 源目录之外：只能当引用卡（不复制），文案必须诚实
      const ic = await extractProgramIcon(picked.path);
      if (pending) {
        await finishRedirect(
          pending.item,
          pending.owner,
          { ...pending.value, sourcePath: picked.path, isDir: false, name: picked.name },
          picked.path,
          pending.oldPath
        );
        pendingRedirectRef.current = null;
        return;
      }
      addItem(
        {
          id: createId("item"),
          name: picked.name,
          path: picked.path,
          icon: ic.ok ? ic.url : undefined,
          kind: isExecutablePath(picked.path) ? "program" : "file",
          copied: false,
        },
        // ⚠️ 不能说「已添加」就算了 —— 用户以为拷进来了，其实没有。
        //    必须明确写「引用，没复制」，否则源文件一删卡就废。
        `「${picked.name}」在源目录外面，只能当引用卡（**没有复制**）。要拷进来请改用「一整个文件夹 → 复制」`
      );
      return;
    }

    const sourceDir = picker?.dir ?? "";
    if (!sourceDir) return;

    /* ---------- ② 加入队列：不复制，只入队 ---------- */
    if (result.mode === "queue") {
      // 重定向不能进队列：它要改已有卡片，批量复制是建新卡片，语义不同
      if (pending) {
        pendingRedirectRef.current = null;
        toast({
          title: "重定向不能用批量",
          description: "重定向会改这张已有的卡，请点「立即复制」",
          status: "warning",
          duration: 3800,
          isClosable: true,
        });
        return;
      }
      const entry = result.kind === "entry" ? result.entry : null;
      const task = makeBatchTask(sourceDir, entry, picker?.bytes ?? 0);
      // ⚠️ 必须**当场从 store 读最新队列**，不能用首页挂载时缓存的那份。
      //    首页是常驻挂载的（切到设置只是 display:none），而队列会在
      //    「设置 → 批量」里被移除/清空/跑完一批后删项；用旧快照拼 `[...旧, task]`
      //    再整份 saveBatchQueue，会把已经删掉、甚至已经复制完成的任务全部写回来
      //    （再点开始复制就重复拷一遍大目录）。读-改-写走 loadBatchQueue → saveBatchQueue。
      const current = await loadBatchQueue();
      const next = [...current, task];
      if (next.length > MAX_QUEUE_SIZE) {
        toast({
          title: "队列满了",
          description: `最多攒 ${MAX_QUEUE_SIZE} 个，先去 设置 → 批量 开始复制吧（一次拷 ${MAX_BATCH_TASKS} 个）`,
          status: "warning",
          duration: 4200,
          isClosable: true,
        });
        return;
      }
      const saved = await saveBatchQueue(next);
      flog("batch:enqueue", {
        sourceDir,
        entry: entry?.rel ?? "(整个目录)",
        queueSize: saved.length,
      });
      toast({
        title: "已加入队列",
        description: `「${task.entryName}」排在第 ${saved.length} 个。攒齐了去 设置 → 批量 点开始复制`,
        status: "success",
        duration: 4200,
        isClosable: true,
      });
      return;
    }

    /* ---------- ③ 立即复制 ---------- */
    const entryRel = result.kind === "entry" ? result.entry.rel : "";
    const entryName = result.kind === "entry" ? result.entry.name : "";
    flog("entry:pick", {
      dir: sourceDir,
      entry: entryRel || "(整个目录)",
      name: entryName,
      redirect: !!pending,
    });

    if (!addProgress.start()) {
      toast({ title: "已有添加 / 导入任务正在进行", description: "请等当前任务完成或在灵动岛取消后再试", status: "info", duration: 3000, isClosable: true });
      return;
    }
    setCopying(true);
    try {
      const copied = await flogAsync("copy:folder", { dir: sourceDir, entry: entryRel }, () =>
        copyFolderToLibrary(sourceDir, entryRel)
      );

      if (!copied.ok) {
        addProgress.finish(false, copied.message || "复制目录失败");
        if (pending) {
          pendingRedirectRef.current = null;
          // 同上：弹窗已经关了，必须走 toast 才看得见
          toast({
            title: "重定向失败",
            description:
              (copied.message || "没能把这个目录复制进程序目录") +
              "。原来那张卡片没有被改动。",
            status: "error",
            duration: 6000,
            isClosable: true,
          });
          return;
        }
        toast({
          title: "复制目录失败",
          description: copied.message || "没能把这个目录复制进程序目录",
          status: "error",
          duration: 5200,
          isClosable: true,
        });
        return;
      }

      const containerRel = copied.containerRel || copied.rel;
      addProgress.finish(true);

      /* ---- 重定向收尾 ---- */
      if (pending) {
        pendingRedirectRef.current = null;
        setRedirectBusy(true);
        try {
          const targetRel =
            result.kind === "folder"
              ? containerRel
              : (copied.entry?.rel ?? containerRel);
          const finalIsDir = result.kind === "folder" && !copied.entry;
          await finishRedirect(
            pending.item,
            pending.owner,
            { ...pending.value, isDir: finalIsDir },
            targetRel,
            pending.oldPath,
            // 入口卡要带上新副本根目录（否则 containerPath 还指着旧副本）
            result.kind === "folder" ? undefined : containerRel
          );
        } finally {
          setRedirectBusy(false);
        }
        return;
      }

      /* ---- 新建卡片 ---- */
      if (result.kind === "folder") {
        // 整目录：点一下在资源管理器里打开
        addItem(
          {
            id: createId("item"),
            name: copied.name || picker?.name || "目录",
            path: containerRel,
            kind: "file",
            isDir: true,
            icon: "preset:folder",
            copied: true,
            originalPath: sourceDir,
            containerPath: containerRel,
          },
          `「${copied.name || picker?.name}」整个目录已添加，点一下在资源管理器里打开`
        );
        return;
      }

      // 选了入口：名字/图标取入口文件，**路径行打开副本根目录**（containerPath）
      const entry = copied.entry;

      // ⚠️ entry 为 null = 后端没认下这个入口（文件在扫描后被删/改名，或
      //    路径越界被拒）。这时候 `finalRel` 会退化成 containerRel（**一个目录**），
      //    但如果不打 isDir，卡片会被当成文件卡：
      //      点一下 → launchProgram(目录) → 系统默认方式打开资源管理器；
      //      切成「内置查看器」→ 查看器报「文件不存在」，而目录明明就在。
      //      toast 还写着「点一下启动」—— 用户唯一的线索是"点了不开"，
      //      报错文案还是误导的（实测的 Bug）。
      //    所以入口降级时必须和「整个目录」分支保持一致：kind=file + isDir=true。
      if (!entry) {
        const containerName = copied.name || picker?.name || "目录";
        addItem(
          {
            id: createId("item"),
            name: containerName,
            path: containerRel,
            kind: "file",
            isDir: true,
            icon: "preset:folder",
            copied: true,
            originalPath: sourceDir,
            containerPath: containerRel,
          },
          // 诚实告诉用户入口没找到，已经按整个目录加进来了
          `没找到「${entryName || "你说的入口"}」（可能刚被移走或改名），已按「整个目录」添加`
        );
        return;
      }

      const finalRel = entry.rel || containerRel;
      const finalName = entry.name || entryName || copied.name || "入口";
      // 从副本里的入口抽图标（原文件可能已经被用户删了）
      const ic = await extractProgramIcon(entry.path || finalRel);
      addItem(
        {
          id: createId("item"),
          name: finalName,
          path: finalRel,
          icon: ic.ok ? ic.url : undefined,
          kind: isExecutablePath(finalRel) ? "program" : "file",
          copied: true,
          originalPath: sourceDir,
          // ⭐ 这个字段让「点路径行」打开副本的**根目录**而不是入口所在子目录
          containerPath: containerRel,
        },
        `「${finalName}」已复制进程序目录，点一下启动；点路径行打开副本目录`
      );
    } finally {
      setCopying(false);
    }
  };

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

  const handleMoveItem = (target: MoveTarget) => {
    if (!data || !moveTarget) return;
    // 移动弹窗开着期间自动刷新可能删卡/移位；按 itemId 重新定位，
    // 否则会把相邻的卡搬走（原卡不动）→ 出现重复/错位。
    const latest = dataRef.current ?? data;
    const freshOwner = findItemOwner(latest, moveTarget.item.id);
    if (!freshOwner) {
      setMoveTarget(null);
      toast({
        title: "卡片已经不在了",
        description: "这张卡片在移动前被删除或移动了，本次没有改动。",
        status: "warning",
        duration: 3600,
        isClosable: true,
      });
      return;
    }
    const item = getItemAtSafe(latest, freshOwner);
    if (!item) {
      setMoveTarget(null);
      return;
    }

    // 先在目标小分页里加一份，再把原位置那份删掉（同一个 patch 里做完，避免中途落盘出两张卡）
    const moved: LauncherItem = { ...item };
    const withoutItem = patchItemAt(latest, freshOwner, () => null);
    const withItem: LauncherData = {
      ...withoutItem,
      pages: withoutItem.pages.map((p) =>
        p.id !== target.pageId
          ? p
          : {
              ...p,
              tabs: p.tabs.map((t) =>
                t.id !== target.tabId ? t : { ...t, items: [...t.items, moved] }
              ),
            }
      ),
    };

    // ⚠️ 搬走的是自动卡片时，要给**原分页**记「删除记忆」。
    // 不记的话，原分页下次刷新会发现「目录里还有这个文件、但卡片里没有」
    // → 重新建一张加回来 → 同一文件出现两张卡，每次刷新继续积累。
    const finalData = rememberSourceAfterMove(withItem, freshOwner, item);

    void persist(finalData);
    setMoveTarget(null);
    toast({
      title: "已移动",
      description: `「${item.name}」已移到「${target.pageName} / ${target.tabName}」`,
      status: "success",
      duration: 2400,
      isClosable: true,
    });
  };

  /** 删除单张卡（带备份：复制型卡片先把 library 里的东西移进 backups） */
  const deleteItemWithBackup = async (item: LauncherItem, owner: ItemOwner) => {
    if(item.locked)return;
    if (!data) return;

    // ── 1) 先落盘，确认列表真的改成了，再动磁盘 ──
    //
    // ⚠️⚠️ 顺序不能反（这是本文件第 4 处踩同一个坑）：
    //    以前是「先 backupPath 把副本移走 → 再 persist，且不看 ok」。
    //    于是两种情况下都会留下不可恢复的错位：
    //      · 写盘失败（磁盘满 / 文件被占用）：卡片还在 JSON 里，副本已经进 backups，
    //        重启后这张卡指向一个空路径；而且只读保护模式下 persist 是**必定失败**的，
    //        等于「承诺了不保存，却把用户文件搬走了」。
    //      · 保护模式（程序列表.json 损坏）：横幅明写「本次改动不会保存」，
    //        结果用户的副本还是被移走 —— 直接违反只读语义。
    //    删分页（handleDeletePage）、批量删（handleDeleteSelected）、体检清理
    //    三处都已经是「先落盘再动磁盘」，只有这里漏了。
    //
    // 两步都不能少，别为了省事合并掉：
    //   a) patchItemAt(..., () => null) —— **真的把这张卡从 items 里删掉**
    //   b) rememberTabDeletion —— 把路径记进 source.ignored，否则刷新会加回来
    //
    // 曾经在加「删除记忆」时把 a) 换成只做 b)，结果：点删除后提示「已删除」、
    // 卡片却还在列表里，而且因为记了 ignored，刷新也不会再清理它 ——
    // 用户表现为"删除功能坏了，卡永远删不掉"（两个独立测试都复现到）。
    // 用最新数据做基底：等待落盘的间隙里自动刷新可能已改过数据，闭包里的 data 是旧快照
    const beforeDelete = dataRef.current ?? data;
    const withoutItem = patchItemAt(beforeDelete, owner, () => null);
    const nextWithMemory = rememberTabDeletion(withoutItem, owner, [item]);
    const saved = await persist(nextWithMemory);
    if (!saved.ok) {
      // persist 已先更新内存；写盘失败要回滚，否则卡片从界面消失但提示「没有删除」
      setData(beforeDelete);
      dataRef.current = beforeDelete;
      setPendingDelete(null);
      toast({
        title: "卡片没有删除",
        description:
          `程序列表.json 写入失败（${saved.message || "原因未知"}）。` +
          "为避免「卡片还在、文件已被移走」，本次没有动 library 里的副本。",
        status: "error",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    // 保留自定义图标，供回收站和备份恢复。
    // 删掉的卡片也要从「最近使用」缓存里清掉，别留死链
    setRecent(removeRecentByIds([item.id]));

    // ── 2) 列表已经落盘，这才处理磁盘上的副本 ──
    let backupNote = "";
    if (isLibraryPath(item.path)) {
      // ⚠️ 用**删除后**的数据判断引用，并且处理「整份副本」而不是入口文件：
      //    「复制目录」的卡片 path 是 library\游戏\bin\game.exe，
      //    只备份这个 exe 会把 dll / 素材留在 library，还原等于没还原。
      const target = planLibraryRemoval(nextWithMemory, item);
      if (!target) {
        backupNote = "，副本仍被别的卡片使用，已保留";
      } else if (prefs.autoBackup) {
        const b = await backupPath(target, "delete", item.name, {
          cards:collectMeta(beforeDelete,target),
          archive: backupArchiveOf(prefs),
        });
        const packed = b.archive ? `压缩为 ${b.archiveFormat} 后` : "";
        if (b.ok) backupNote = `，副本已${packed}移到备份（${b.name}，可在 设置 → 高级 → 备份 还原）`;
        else if (b.message) backupNote = `，副本没备份成功：${b.message}`;
      } else {
        // 关掉自动备份 = 用户明确要求直接删，不能又把副本静默留在 library
        // （以前这里只提示"需要手动清理"，实际上没有任何界面能清，等于攒垃圾）
        const r = await deleteLibraryPaths([target]);
        backupNote = r.ok ? "，副本已永久删除" : `，副本没删掉：${r.message}`;
      }
    }

    setPendingDelete(null);
    toast({
      title: "已删除",
      description: `「${item.name}」${backupNote}`,
      duration: 3200,
      isClosable: true,
    });
  };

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
  const applyRedirect = async (
    item: LauncherItem,
    owner: ItemOwner,
    value: RedirectValue
  ) => {
    if (!data) return;
    setRedirectBusy(true);
    setRedirectError("");

    const copied = isCopiedItem(item);
    const oldPath = item.path;
    const wantNew = value.sourcePath.trim();

    try {
      // ── 快捷方式 / 外部路径：默认直接换指向，不复制 ──
      //    但**目标是目录时必须复制**：不复制的话卡片存的是原始目录的绝对路径，
      //    换台电脑就废了，而且带不上 isDir 标记（点一下会去启动/预览）——确认过的 Bug。
      if (!copied && !value.isDir) {
        // ⚠️ 基底用 dataRef 的最新数据（不是闭包 data）：弹窗打开期间自动刷新
        //    或其它操作可能已经落盘，用旧快照展开会把它们整体回滚。
        // ⚠️ 目标形态必须按新路径重算：
        //    「一整个文件夹 → 引用」建的文件夹卡（isDir:true, copied 未设）也会走到
        //    这条分支。以前只改了 path/name，isDir 仍是 true、kind 仍是 file、图标还是
        //    文件夹图标 → 卡片指向一个 exe，点一下却走「打开所在文件夹」而不是启动程序。
        const nextKind: LauncherItem["kind"] = isExecutablePath(wantNew) ? "program" : "file";
        // 文件夹图标只对目录有意义，换成文件后清掉；目标是 exe 时顺手抽个图标
        let newIcon: string | undefined = item.isDir ? undefined : item.icon;
        if (/\.exe$/i.test(wantNew)) {
          const ic = await extractProgramIcon(wantNew);
          if (ic.ok && ic.url) newIcon = ic.url;
        }
        const latest = dataRef.current ?? data;
        const freshOwner = findItemOwner(latest, item.id);
        if (!freshOwner) {
          setRedirectTarget(null);
          setRedirectConfirm(null);
          toast({
            title: "卡片已经不在了",
            description: "这张卡片在重定向期间被删除或移动了，本次修改没有保存。",
            status: "warning",
            duration: 4200,
            isClosable: true,
          });
          return;
        }
        const next = patchItemAt(latest, freshOwner, (it) => ({
          ...it,
          path: wantNew,
          name: value.name || it.name,
          icon: newIcon,
          kind: nextKind,
          // 换了路径就不再是"程序目录里的副本"/目录卡
          copied: undefined,
          originalPath: undefined,
          isDir: undefined,
          containerPath: undefined,
        }));
        // ⚠️ 旧路径必须记进这个分页的删除记忆（和 finishRedirect 同一个道理）：
        //    分页绑了源目录时，被重定向掉的很可能是一张自动导入卡（引用卡就是
        //    copied 未置位的，正好走这条分支）。卡片 path 改走了，旧文件还在源目录里
        //    → 下次刷新发现「目录里有旧文件、卡片里没有」→ 又补一张旧文件的卡，
        //    用户看到改好的卡旁边凭空多出一张重复卡。这条短路分支以前漏了这步。
        const pageOfNext = next.pages.find((p) => p.id === freshOwner.pageId);
        const tabOfNext = pageOfNext?.tabs.find((t) => t.id === freshOwner.tabId);
        const sourceToForget = tabOfNext?.source;
        let finalData = next;
        if (
          sourceToForget?.dir &&
          normalizeStoredPath(oldPath) !== normalizeStoredPath(wantNew)
        ) {
          const forgotten = addIgnored(sourceToForget, [oldPath]);
          finalData = {
            ...next,
            pages: next.pages.map((p) =>
              p.id !== freshOwner.pageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id !== freshOwner.tabId ? t : { ...t, source: forgotten }
                    ),
                  }
            ),
          };
        }
        const saved = await persist(finalData);
        if (!saved.ok) {
          // 写盘失败绝不能提示「已重定向」：回滚内存并保留弹窗显示错误，卡片按原样保留
          setData(latest);
          dataRef.current = latest;
          setRedirectError(
            saved.message || "程序列表.json 写入失败，卡片没有被改动"
          );
          return;
        }
        setRedirectTarget(null);
        setRedirectConfirm(null);
        toast({
          title: "已重定向",
          description: `「${value.name || item.name}」现在指向新的路径`,
          status: "success",
          duration: 2600,
          isClosable: true,
        });
        return;
      }

      // ── 复制型：先把新内容复制进来 ──
      let newPath = "";

      if (value.isDir) {
        // 目录型重定向：先扫源目录列入口，让用户挑（和「+ 添加」走同一套弹窗），
        // 挑完在 handleEntryPicked 里带着 entryRel 再复制 + 收尾。
        pendingRedirectRef.current = {
          item,
          owner,
          value,
          copiedDirRel: "",
          oldPath,
        };
        setRedirectConfirm(null);
        setRedirectTarget(null);
        setCopying(true);
        try {
          const dirName = wantNew.split(/[\\/]/).filter(Boolean).pop() || "目录";
          setEntryPicker({
            dir: wantNew,
            name: dirName,
            scanning: true,
            candidates: [],
            total: 0,
            hidden: 0,
            error: "",
            bytes: 0,
          });
          const r = await listEntryCandidates(wantNew);
          let dirBytes = 0;
          let bytesPartial = false;
          try {
            const info = await getPathInfo(wantNew);
            if (info.ok && info.isDir) {
              dirBytes = info.bytes;
              bytesPartial = info.partial === true;
            }
          } catch {
            /* 体积算不出来不影响 */
          }
          setEntryPicker((cur) =>
            cur && cur.dir === wantNew
              ? {
                  ...cur,
                  scanning: false,
                  candidates: r.items,
                  total: r.total,
                  hidden: r.hidden,
                  bytes: dirBytes,
                  bytesPartial,
                  error: r.ok ? "" : r.message || "读不到这个目录",
                }
              : cur
          );
        } finally {
          setCopying(false);
        }
        setRedirectBusy(false);
        return;
      } else {
        const r = await copyProgramToLibrary(wantNew);
        if (!r.ok) {
          setRedirectError(r.message || "复制失败");
          return;
        }
        newPath = r.rel || r.path;
      }

      await finishRedirect(item, owner, value, newPath, oldPath);
    } catch (e) {
      setRedirectError(String(e));
    } finally {
      setRedirectBusy(false);
    }
  };

  /**
   * 重定向的收尾（复制已经做完了）：写盘 + 处理旧副本。
   *
   * 抽成独立函数是因为「目录里挑主程序」那条支路要走两次：
   * 第一次复制完发现多个 exe → 弹窗让用户挑 → 挑完带着 finalPath 再进来一次。
   */
  const finishRedirect = async (
    item: LauncherItem,
    owner: ItemOwner,
    value: RedirectValue,
    newPath: string,
    oldPath: string,
    /** 新副本的根目录（`library\新目录`）。选了入口时传 containerRel，整目录时同 newPath */
    newContainerPath?: string
  ) => {
    if (!data) return;

    // 大图标：新路径是 exe 就重新抽一次（旧图标是旧程序的，留着会误导）
    let newIcon = item.icon;
    if (/\.exe$/i.test(newPath) || /\.exe$/i.test(value.sourcePath)) {
      const target = isLibraryPath(newPath) ? newPath : value.sourcePath;
      const ic = await extractProgramIcon(target);
      if (ic.ok && ic.url) newIcon = ic.url;
    }

    // ── 落盘：卡片指向新副本 ──
    //
    // ⚠️ 还要把**旧路径记进 source.ignored**（踩过的真 Bug）：
    //    分页绑了源目录时，重定向掉的是一张自动卡 —— 卡片 path 换成了新东西，
    //    但原文件还在磁盘上、而且不在任何卡片里了。下次刷新发现
    //    「目录里有 a.exe、卡片里没有」→ 补一张全新的 a.exe 卡 → 用户看到
    //    自己刚改好的卡旁边多出一张重复的旧卡（同一动作在 handleCopyIntoLibrary
    //    里是特意记了 ignored 的，重定向这条支路漏了对称处理）。
    //
    //    注意：如果旧路径本来就不在源目录里（手动卡/引用卡），记进去也无害 ——
    //    ignored 只影响「自动补卡」这一个判断。
    // isDir / kind 要跟着**最终指向的 newPath** 走（不是 value.sourcePath）：
    //   指向整个目录 → kind=file + isDir=true（点一下打开文件夹）
    //   指向目录里的某个 exe → kind=program，isDir 必须清掉
    // 以前用 value.sourcePath（可能是目录）判断，选目录里的 exe 会被错标成 file，
    // 点一下跑去找开文件夹而不是启动程序 —— 确认过的 Bug。
    //
    // value.isDir 只表示「用户选的是目录」，不表示「卡片最终指向目录」：
    // 选目录 → 再选里面的 exe 时，isDir 必须按 newPath 重新算。
    const nextIsDir = value.isDir === true && !isExecutablePath(newPath);
    const nextKind: LauncherItem["kind"] = nextIsDir
      ? "file"
      : isExecutablePath(newPath)
        ? "program"
        : "file";

    // ⚠️ containerPath 必须跟着一起更新（踩过的真 Bug）：
    //    复制目录 + 选了入口的卡片有 containerPath（点路径行打开副本根目录）。
    //    重定向换了新副本之后如果不同步，containerPath 还指着**旧**副本，
    //    而旧副本刚被移进 backups/ → 用户点路径行时 open_folder 发现目录不存在，
    //    退化成「打开父目录（library 根）」且返回 ok=True → **连报错都没有**，
    //    用户看到的是"点开了一个不相关的目录"，完全查不到原因。
    //
    //    重定向后如果是整目录 → containerPath = newPath 本身；
    //    如果是入口文件 → 用调用方给的新根目录；都没给就清空（退回老逻辑：
    //    打开入口文件所在目录，比指向一个不存在的旧副本强）。
    const nextContainerPath = nextIsDir ? newPath : newContainerPath;

    // ⚠️ 基底必须用 `dataRef.current`，不能用闭包里的 `data`。
    //    重定向链路里前面有 `await copyProgramToLibrary(...)` / `copyFolderToLibrary(...)`
    //    + `await extractProgramIcon(...)`，大目录复制几十秒很正常。
    //    这段时间用户在别处收藏/改名/删卡/拖拽都已经正常落盘了；
    //    这里若从发起时的旧 `data` 展开，会把那几十秒的改动全部回滚。
    //    这与 handleRefreshTab、consumePendingCards 用的是同一套写法 ——
    //    之前只改了那两处，把这条最长的异步链路漏掉了。
    const latest = dataRef.current ?? data;
    const freshOwner = findItemOwner(latest, item.id);
    if (!freshOwner) {
      setRedirectTarget(null);
      setRedirectConfirm(null);
      toast({
        title: "卡片已经不在了",
        description:
          `「${item.name}」在重定向期间被删除或移动了，卡片没有改动。` +
          "新复制进程序目录的副本已保留，可以在 library 里手动清理。",
        status: "warning",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    const next = patchItemAt(latest, freshOwner, (it) => ({
      ...it,
      path: newPath,
      name: value.name || it.name,
      icon: newIcon,
      kind: nextKind,
      copied: true,
      originalPath: value.sourcePath,
      isDir: nextIsDir ? true : undefined,
      // 整目录 → 新路径本身；入口卡 → 调用方给的新根目录
      containerPath: nextContainerPath,
    }));

    // 把「原来那个源路径」记进这个分页的删除记忆，防止刷新给它重新长出一张卡。
    // 注意要用 patchTab 而不是再 patchItemAt —— 卡片改动已经在上面的 next 里了，
    // 所以这里在 next 基础上改 source（patchTab 内部从**闭包 data** 展开，
    // 不能拿它改 items，只能用它改 source 之外的字段会有覆盖风险 →
    // 所以这里手写一次浅合并，避免踩 patchTab 不可组合的坑）。
    const pageOfNext = next.pages.find((p) => p.id === freshOwner.pageId);
    const tabOfNext = pageOfNext?.tabs.find((t) => t.id === freshOwner.tabId);
    const sourceToForget = tabOfNext?.source ?? activeTab?.source;
    let finalData = next;
    if (sourceToForget?.dir) {
      // 旧路径（重定向前的 path）要记住；value.sourcePath 是用户新选的原路径
      const forgotten = addIgnored(sourceToForget, [oldPath]);
      finalData = {
        ...next,
        pages: next.pages.map((p) =>
          p.id !== freshOwner.pageId
            ? p
            : {
                ...p,
                tabs: p.tabs.map((t) =>
                  t.id !== freshOwner.tabId ? t : { ...t, source: forgotten }
                ),
              }
        ),
      };
    }
    const savedRedirect = await persist(finalData);
    setRedirectTarget(null);
    setRedirectConfirm(null);

    // ⚠️ 写盘失败就**不能**再动旧副本：否则会变成「卡片还指着旧副本、
    //    旧副本已经被移进 backups」—— 点开就是失效卡，而用户只看到一句
    //    "已重定向"（以前这里完全不看 persist 的返回值）。
    if (!savedRedirect.ok) {
      // 写盘失败回滚内存，卡片继续指向旧路径
      setData(latest);
      dataRef.current = latest;
      toast({
        title: "重定向没有保存",
        description:
          `程序列表.json 写入失败（${savedRedirect.message || "原因未知"}）。` +
          "为避免「卡片还指着旧副本、旧副本已被移走」，本次没有动 library 里的文件。",
        status: "error",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    // ── 最后：旧副本移进备份 ──
    let note = "";
    if (isLibraryPath(oldPath) && normalizeStoredPath(oldPath) !== normalizeStoredPath(newPath)) {
      // 引用判断用**刚落盘的那份**（finalData），并复用和删除 / 体检一致的
      // planLibraryRemoval：它同时认「别的卡指向本路径」「别的卡指向目录里的
      // 文件」「别的卡把这个目录当 containerPath」。
      //
      // ⚠️ 以前这里只按路径全等判断，再自己拼 dirInUse；当 oldPath 本身就是
      //    整份副本目录（如整目录卡 library\\游戏A）且别的卡指向目录里的文件时：
      //      inUse 漏判 → 进入 else → dirInUse 为 true 却仍取 finalTarget=oldPath
      //      → backupPath(library\\游戏A) 把整个目录移走 → 那张卡直接失效。
      const removalTarget = planLibraryRemoval(finalData, item);
      if (!removalTarget) {
        note = "；旧副本仍被别的卡片使用，已保留";
      } else if (prefs.autoBackup) {
        const b = await backupPath(removalTarget, "redirect", item.name, {
          cards:collectMeta(latest,removalTarget),
          archive: backupArchiveOf(prefs),
        });
        if (b.ok) note = `；旧副本已移到备份（${b.name}）`;
        else if (b.message) note = `；旧副本没备份成功：${b.message}`;
      } else {
        const r = await deleteLibraryPaths([removalTarget]);
        note = r.ok ? "；旧副本已删除" : `；旧副本没删掉：${r.message}`;
      }
    }

    toast({
      title: "已重定向",
      description: `「${value.name || item.name}」已指向新内容${note}`,
      status: "success",
      duration: 3600,
      isClosable: true,
    });
  };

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
    async (tab: LauncherTab, opts: { silent?: boolean } = {}) => {
      if (!data || refreshingRef.current.has(tab.id)) return;

      refreshingRef.current.add(tab.id);
      setRefreshingTabId(tab.id);
      /**
       * 刷新发起时所在的分页 id。
       *
       * ⚠️ 必须在这里锁一份，不能在 await 之后读 `activePage?.id`：
       *    刷新要扫几千个文件，几秒到几十秒；这期间用户完全可能用侧边栏切到
       *    别的分页。之后再读 activePage 拿到的就是**另一个分页**的 id，
       *    写盘时会把 A 的 items 搬到 B 上去。
       */
      const ownerPageId = activePage?.id ?? HOME_PAGE_ID;
      try {
        const stats: SyncStats = await refreshTab(tab, {
          iconRules: prefs.iconRules,
          // 不传 thumbSize：让 sync-engine 按当前 DPI 自动决定（高缩放下更清晰）
        });

        // 出错（源目录没了）要明确告诉用户，别装作刷新成功
        if (stats.error) {
          if (!opts.silent) {
            toast({
              title: "刷新失败",
              description: stats.error,
              status: "warning",
              duration: 4600,
              isClosable: true,
            });
          }
          setLastSync({ tabId: tab.id, text: stats.error, at: Date.now() });
          return;
        }

        // 没有变化就不写盘（减少磁盘写入，也避免无意义的数据变更事件）
        //
        // ⚠️ 以前这里还要求 `stats.source.lastSyncAt === tab.source.lastSyncAt`，
        //    但 syncTabWithSource 每次返回的 lastSyncAt 都是**当前时间**，
        //    这个条件恒为假 → 短路永远失效 → 绑定源目录的分页每 5 分钟
        //    （默认间隔）就把整份 程序列表.json 重写一遍，同时还 dispatch 事件
        //    让侧边栏整体重画。几千张卡时是持续的磁盘写 + 无谓重渲染，
        //    并且正好放大了「写到一半掉电」的窗口。
        //    只按「有没有实际变化」判断才是对的。
        //
        // ⚠️ 但**不能连时间戳一起不写**（这是上一版矫枉过正引入的回归）：
        //    「上次刷新：x 分钟前」这个显示读的就是 source.lastSyncAt，
        //    如果内容没变化就整段 return，磁盘上的时间戳会永远停在导入那一刻，
        //    界面长期显示「很久没刷新 / 从未刷新」，而自动同步其实一直在跑 ——
        //    用户会误判同步坏了，去关掉重开自动刷新。
        //    所以这里仍然写盘，但只更新 source.lastSyncAt，items 一个字节不动。
        if (!hasSyncChanges(stats)) {
          const latest = dataRef.current ?? data;
          const stamp = Date.now();
          const touched: LauncherData = {
            ...latest,
            pages: latest.pages.map((p) =>
              p.id !== ownerPageId
                ? p
                : {
                    ...p,
                    tabs: p.tabs.map((t) =>
                      t.id === tab.id && t.source
                        ? { ...t, source: { ...t.source, lastSyncAt: stamp } }
                        : t
                    ),
                  }
            ),
          };
          await persist(touched);
          setLastSync({ tabId: tab.id, text: "没有变化", at: stamp });
          return;
        }

        // 写盘
        //
        // ⚠️ 必须基于**最新**的 data 重建，不能用闭包里那份（踩过的真 Bug）：
        //    refreshTab 是个慢操作（扫几千个文件 + 补几百张缩略图，实测几秒到几十秒）。
        //    await 期间用户在别的分页收藏/改名/删卡，persist 已经把 data 换成新对象；
        //    但在飞的这次调用手里还是**发起刷新那一刻**的旧快照，
        //    这里如果用 patchTab（内部从闭包 data 展开）→ 把用户这几秒的改动作废，
        //    界面和 程序列表.json 一起回到刷新前，还没有任何提示。
        //
        //    修法：用 dataRef.current（实时镜像）当基底。
        //    但注意 stats.items 是**按刷新开始时的快照**算出来的，
        //    如果这期间同一个小分页被用户改过，还是要以用户的新改动为准 ——
        //    所以再加一层：只在「这个小分页的 items 引用没变过」时才套用 stats.items。
        //
        //    分页 id 必须用上面锁下来的 ownerPageId，不能重新读 activePage?.id ——
        //    用户可能已经切走了，那样会把 A 的 items 写到 B 上去。
        const latest = dataRef.current ?? data;
        const latestTab = latest.pages
          .find((p) => p.id === ownerPageId)
          ?.tabs.find((t) => t.id === tab.id);
        const tabChangedDuringRefresh = latestTab ? latestTab !== tab : false;

        const next: LauncherData = {
          ...latest,
          pages: latest.pages.map((p) =>
            p.id !== ownerPageId
              ? p
              : {
                  ...p,
                  tabs: p.tabs.map((t) => {
                    if (t.id !== tab.id) return t;
                    if (tabChangedDuringRefresh) {
                      // 刷新期间这个分页被改过：items 保留用户改后的版本，source 也不能用
                      // 刷新开始时的旧快照覆盖（否则期间写进 ignored 的删除记忆 / 换源会被回滚）；
                      // 只把 lastSyncAt 更新成这次刷新时间。
                      if (!stats.source) return t;
                      if (!t.source) return { ...t, source: stats.source };
                      return {
                        ...t,
                        source: {
                          ...t.source,
                          lastSyncAt: stats.source.lastSyncAt ?? t.source.lastSyncAt,
                        },
                      };
                    }
                    return {
                      ...t,
                      items: stats.items,
                      source: stats.source ?? t.source,
                    };
                  }),
                }
          ),
        };
        if (tabChangedDuringRefresh) {
          flog("refresh:skipped-items", {
            tab: tab.id,
            reason: "刷新期间用户改过这个分页，保留用户改动",
          });
        }
        await persist(next);

        const text = describeSync(stats);
        setLastSync({ tabId: tab.id, text, at: Date.now() });

        // 自动刷新（silent）时只有真的加了/删了东西才提示，否则太吵
        const worthTelling =
          !opts.silent ||
          (!tabChangedDuringRefresh &&
            (stats.added > 0 || stats.removed > 0 || stats.updated > 0));
        if (worthTelling) {
          // ⚠️ 刷新期间用户改过这个分页时，stats.items 被丢弃了（这是对的），
          //    但描述文案仍按 stats 说「新增 3 · 移除 1」—— 用户看着界面
          //    一张新卡都没有，会直接判定「刷新坏了」。这里换成诚实的话术。
          toast({
            title: opts.silent ? "已自动刷新" : "已刷新",
            description: tabChangedDuringRefresh
              ? `「${tab.name}」刚被你改过，本次刷新没有套用扫描结果（只更新了同步时间）`
              : `「${tab.name}」${text}`,
            status: "success",
            duration: tabChangedDuringRefresh ? 3200 : 2400,
            isClosable: true,
          });
        }
      } catch (e) {
        if (!opts.silent) {
          toast({
            title: "刷新出错",
            description: String(e),
            status: "error",
            duration: 4600,
            isClosable: true,
          });
        }
      } finally {
        refreshingRef.current.delete(tab.id);
        setRefreshingTabId("");
      }
    },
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
  const runHealthCheck = async () => {
    if (!data) return;
    setHealthOpen(true);
    setHealthRunning(true);
    setHealthIssues([]);
    try {
      const issues: HealthIssue[] = [];
      const all: Array<{ item: LauncherItem; pageName: string; tabName: string }> = [];
      for (const p of data.pages) {
        for (const t of p.tabs) {
          for (const it of t.items) {
            if (!virtual(it)) all.push({ item: it, pageName: p.name, tabName: t.name });
          }
        }
      }
      setHealthChecked(all.length);

      // 1) 失效路径
      const r = await checkPathsExist(all.map((x) => x.item.path));
      // 后端不可用（浏览器调试 / 老版本后端）时**不能报"一切正常"** ——
      // 那是在骗用户。明确告诉用户"这次没查成"，路径失效这类结论一个字都不能给。
      if (!r.ok) {
        setHealthIssues([]);
        toast({
          title: "体检没做成",
          description:
            "读不到磁盘（当前不在桌面环境，或后端没起来）。请用「启动.py」打开程序后再体检。",
          status: "warning",
          duration: 5200,
          isClosable: true,
        });
        setHealthChecked(-1);
        return;
      }

      // 同 refreshMissing：missing 不是数组时也不能崩（体检是辅助功能）
      const missingList = Array.isArray(r.missing) ? r.missing : [];
      const missingSet = new Set(missingList.map((p) => normalizeStoredPath(p)));
      for (const x of all) {
        if (missingSet.has(normalizeStoredPath(x.item.path))) {
          issues.push({
            kind: "missing",
            name: x.item.name,
            detail: x.item.path,
            itemId: x.item.id,
            pageName: x.pageName,
            tabName: x.tabName,
          });
        }
      }

      // 2) 路径和启动配置一致时，才建议移除多余记录。
      const seen = new Map<string, string>();
      const offline=new Set((r.offline||[]).map(normalizeStoredPath))
      for (const x of all) {
        if(offline.has(normalizeStoredPath(x.item.path)))continue
        const key = launchKey(x.item);
        const first = seen.get(key);
        if (first) {
          issues.push({
            kind: "duplicate",
            name: x.item.name,
            detail: `和「${first}」是同一个文件`,
            itemId: x.item.id,
            pageName: x.pageName,
            tabName: x.tabName,
          });
        } else {
          seen.set(key, x.item.name);
        }
      }

      for(const path of new Set(r.offline||[]))issues.push({kind:"outside",itemId:"disk:"+path,name:"设备离线",pageName:"已跳过",tabName:"重新连接后复查",detail:path})
      const orphan=await studioCall("orphans",all.flatMap(({item:i})=>[i.path,i.containerPath].filter(Boolean)))
      for(const name of orphan?.items||[])issues.push({kind:"outside",itemId:"file:"+name,name,pageName:"文件库",tabName:"未引用",detail:"仅供检查，文件已保留"})
      setHealthIssues(issues);
      setMissingPaths(missingSet);
    } finally {
      setHealthRunning(false);
    }
  };

  /** 体检里「删除选中」：只删记录，不动磁盘文件 */
  const applyHealthCleanup = (itemIds: string[]) => {
    // ⚠️ 必须用最新数据（dataRef）而不是闭包里的 data：体检是慢操作（全量跑
    //    paths_exist），期间自动刷新可能已经把新卡片 / 删除记忆写进数据；
    //    拿旧快照展开会把那次刷新结果整体覆盖掉（和 refresh / patchTab 同一个坑）。
    const live = dataRef.current ?? data;
    if (!live || !itemIds.length) return;
    const idSet = new Set(itemIds);
    if(!window.confirm("仅移除 "+idSet.size+" 张卡片记录？文件、目录和图标都会保留，可从工作台的操作历史恢复。"))return;
    if(allCards(live).some(i=>idSet.has(i.id)&&i.locked)){toast({title:"包含锁定卡片，请先解锁",status:"warning"});return}
    const beforeHealthCleanup = live;
    const next: LauncherData = {
      ...live,
      pages: live.pages.map((p) => ({
        ...p,
        tabs: p.tabs.map((t) => {
          const keptItems = t.items.filter((it) => !idSet.has(it.id));
          if (keptItems.length === t.items.length) return { ...t, items: keptItems };
          // 体检删掉的自动卡片也要记「删除记忆」：不记的话下次刷新
          // 会把它们当「目录里有、卡片里没有」全部加回来（体检删完刷新又复活）。
          const deletedHere = t.items.filter((it) => idSet.has(it.id));
          return {
            ...t,
            items: keptItems,
            source: rememberDeletions(t.source, deletedHere),
          };
        }),
      })),
    };
    void persist(next).then((saved) => {
      setHealthOpen(false);
      if (!saved.ok) {
        // 写盘失败回滚内存，避免卡片已从界面消失却提示「删除没有完成」
        setData(beforeHealthCleanup);
        dataRef.current = beforeHealthCleanup;
        toast({
          title: "删除没有完成",
          description:
            `程序列表.json 写入失败（${saved.message || "原因未知"}），` +
            "为避免「卡片还在、文件已删」，本次没有动 library 里的副本。",
          status: "error",
          duration: 6000,
          isClosable: true,
        });
        return;
      }
      setRecent(removeRecentByIds(itemIds));
    });
  };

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

  const submitPage = (value: PageFormValue) => {
    if (!data) return;

    // 改名 / 换图标
    if (pageModal?.mode === "edit") {
      if (pageModal.scope === "big") {
        const target = pageModal.page;
        void persist({
          ...data,
          pages: data.pages.map((p) =>
            p.id === target.id
              ? { ...p, name: value.name.trim() || p.name, icon: value.icon }
              : p
          ),
        });
        toast({ title: "大分页已保存", status: "success", duration: 1800, isClosable: true });
      } else {
        const target = pageModal.tab;
        const next = patchTab(
          target.id,
          (tab) => ({ ...tab, name: value.name.trim() || tab.name, icon: value.icon }),
          pageModal.page.id
        );
        if (next) {
          void persist(next);
          toast({ title: "分页已保存", status: "success", duration: 1800, isClosable: true });
        } else {
          toast({
            title: "分页已经不在了",
            description: "这个分页在编辑期间被删除了，本次修改没有保存。",
            status: "warning",
            duration: 3600,
            isClosable: true,
          });
        }
      }
      setPageModal(null);
      return;
    }

    // 新建：大分页进导航栏，小分页进当前分页的标签条
    if (value.scope === "big") {
      const name = value.name.trim() || autoPageName(data.pages.map((p) => p.name));
      const page: LauncherPage = {
        id: createId("page"),
        name,
        icon: value.icon,
        tabs: [{ id: createId("tab"), name: "默认分页", icon: "preset:grid", items: [] }],
      };
      // 夹在主页和设置之间 = 排在现有大分页的最后（主页固定第一，设置不在 pages 里）
      void persist({
        ...data,
        pages: [...data.pages, page],
        lastPageId: page.id,
        lastTabId: page.tabs[0].id,
      });
      setPageModal(null);
      navigate(`/p/${page.id}`);
      toast({
        title: "添加成功",
        description: `大分页「${name}」已加到左侧导航栏`,
        status: "success",
        duration: 2600,
        isClosable: true,
      });
      return;
    }

    if (!activePage) return;
    const tabName = value.name.trim() || autoPageName(activePage.tabs.map((t) => t.name));
    const tab: LauncherTab = {
      id: createId("tab"),
      name: tabName,
      icon: value.icon,
      items: [],
    };
    const next = patchPage(activePage.id, (page) => ({ ...page, tabs: [...page.tabs, tab] }));
    if (next) void persist({ ...next, lastPageId: activePage.id, lastTabId: tab.id });
    setActiveTabId(tab.id);
    setPageModal(null);
    toast({
      title: "添加成功",
      description: `分页「${tabName}」已创建，可以直接往里放程序了`,
      status: "success",
      duration: 2600,
      isClosable: true,
    });
  };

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

  const deleteNodes = useMemo<DeletePageNode[]>(() => {
    if (!data) return [];
    return data.pages.map((p) => {
      const isHome = p.id === HOME_PAGE_ID;
      return {
        pageId: p.id,
        name: p.name,
        icon: p.icon,
        itemCount: p.tabs.reduce((n, t) => n + t.items.length, 0),
        libraryCount: libraryCountOfPage(p),
        deletable: !isHome,
        reason: isHome ? "主页不能删" : undefined,
        tabs: p.tabs.map((t) => ({
          tabId: t.id,
          name: t.name,
          icon: t.icon,
          itemCount: t.items.length,
          libraryCount: libraryCountOfTab(p, t),
          // 一个分页里至少留一个小分页，否则那页会变成没有标签的空壳
          deletable: p.tabs.length > 1,
          reason: p.tabs.length > 1 ? undefined : "最后一个",
        })),
      };
    });
  }, [data, libraryCountOfPage, libraryCountOfTab]);

  const handleDeletePage = async (pick: DeletePick) => {
    if (!data) return;
    setDeletePageOpen(false);

    // 1) 先算出「这次要删的副本」= 目标里的 library 路径 − 其它分页还在用的
    let removingTabs: LauncherTab[] = [];
    let nextData: LauncherData;

    if (pick.kind === "big") {
      const target = data.pages.find((p) => p.id === pick.pageId);
      if (!target) return;
      removingTabs = target.tabs;
      const remaining = data.pages.filter((p) => p.id !== target.id);
      const nextPage = remaining.find((p) => p.id === data.lastPageId) ?? remaining[0];
      // 删的是别的分页时，当前大分页和它记住的小分页都还在，不能改成目标页的第一个标签
      const keepTab =
        nextPage && nextPage.id !== target.id
          ? nextPage.tabs.find((t) => t.id === data.lastTabId) ??
            nextPage.tabs.find((t) => t.id === activeTabId)
          : undefined;
      nextData = {
        ...data,
        pages: remaining,
        lastPageId: nextPage?.id ?? HOME_PAGE_ID,
        lastTabId: keepTab?.id ?? nextPage?.tabs[0]?.id ?? DEFAULT_TAB_ID,
      };
    } else {
      const page = data.pages.find((p) => p.id === pick.pageId);
      const tab = page?.tabs.find((t) => t.id === pick.tabId);
      if (!page || !tab) return;
      removingTabs = [tab];
      const nextTabs = page.tabs.filter((t) => t.id !== tab.id);
      // 只有删的是当前小分页才换到第一个；删别的标签时保留当前停留的标签
      const currentSurvives =
        pick.tabId !== activeTab?.id
          ? nextTabs.find((t) => t.id === activeTabId) ?? nextTabs.find((t) => t.id === data.lastTabId)
          : undefined;
      nextData = {
        ...data,
        pages: data.pages.map((p) => (p.id === page.id ? { ...p, tabs: nextTabs } : p)),
        lastTabId: currentSurvives?.id ?? nextTabs[0]?.id ?? DEFAULT_TAB_ID,
      };
    }

    const usedElsewhere = libraryPathsUsedElsewhere(
      data,
      pick.kind === "big" ? { pageId: pick.pageId } : { pageId: pick.pageId, tabId: pick.tabId }
    );
    if(removingTabs.some(t=>t.items.some(i=>i.locked))){toast({title:"分页中有锁定卡片，请先解锁",status:"warning"});return}
    const pendingPaths = libraryPathsOfTabs(removingTabs).filter(
      (p) => !usedElsewhere.has(normalizeStoredPath(p))
    );

    // 「复制目录」带进来的条目，path 形如 library/<目录>/xxx.exe。
    // 只删那一个 exe 会把同目录的 dll / 配置 / 素材全留下 —— 用户以为整个目录
    // 跟着分页一起清掉了，实际在 library 里攒垃圾（实测删完还剩
    // library\MyGame\helper.exe、readme.txt）。
    // 所以这类路径收敛成它的顶层目录；只要还有别的分页在用这个目录里的
    // **任何**文件，就退回成只删那一个，绝不误删别人的东西。
    const toRemove: string[] = [];
    // ⚠️ 去重必须按 normalizeStoredPath 比较，不能按原字符串 includes：
    //    同一份副本在卡片里可能写成 `library\Game` 和 `library/Game`（或大小写不同），
    //    原字符串比较认不出来 → 同一个目录被加两次 → 第一次备份成功后第二次报
    //    「源不存在」，界面弹「有副本没能清理掉」，用户以为没删干净。
    const seenRemoval = new Set<string>();
    const pushRemoval = (p: string) => {
      const key = normalizeStoredPath(p);
      if (seenRemoval.has(key)) return;
      seenRemoval.add(key);
      toRemove.push(p);
    };
    for (const raw of pendingPaths) {
      const segs = normalizeStoredPath(raw).split("/").filter(Boolean);
      if (segs.length >= 3 && segs[0] === "library") {
        const dirKey = `${segs[0]}/${segs[1]}`;
        const dirInUse = [...usedElsewhere].some(
          (u) => u === dirKey || u.startsWith(`${dirKey}/`)
        );
        if (!dirInUse) {
          const dirPath = raw.split(/[\\/]/).slice(0, 2).join("\\");
          pushRemoval(dirPath);
          continue;
        }
      }
      pushRemoval(raw);
    }

    // 2) 先落盘（分页没了，卡片也不该再出现）
    //
    // ⚠️⚠️ 必须检查写盘结果再动磁盘！这是全项目唯一能把用户文件**真正删掉**
    //    且不可恢复的路径。以前这里不检查：写盘失败（磁盘满 / 文件被占用 /
    //    后端报错）时，分页和卡片其实还在 JSON 里，但 library 里的副本已经被
    //    物理删掉了 —— 重启后用户看到原分页 + 一堆失效卡，文件已经没了，
    //    而界面只弹过一句「没能保存到文件」，没人能把这两件事联系起来。
    //
    // ⚠️ 还要**回滚内存**：persist 内部第一步就是 setData(next)（为了界面立刻响应），
    //    写盘失败时界面上的分页已经消失了。如果不回滚，用户会看到
    //    「分页没了、toast 却说没有删除」，重启后分页又回来 —— 判定删除功能时好时坏。
    const beforeDelete = data;
    const saveResult = await persist(nextData);
    if (!saveResult.ok) {
      setData(beforeDelete);
      toast({
        title: "分页没有删除",
        description:
          `程序列表.json 写入失败（${saveResult.message || "原因未知"}）。` +
          "分页和卡片已恢复原样，library 里的副本一个都没动。请处理后重试。",
        status: "error",
        duration: 6000,
        isClosable: true,
      });
      return;
    }

    // 分页里的卡片没了，也要从「最近使用」缓存里清掉
    setRecent(
      removeRecentByIds(removingTabs.flatMap((t) => t.items.map((it) => it.id)))
    );

    // 3) 再处理磁盘上的副本
    //
    // 和「删除单张卡」保持同一套语义（以前这里是直接 deleteLibraryPaths 物理删，
    // 单卡删除却是 backupPath 进备份 —— 同一款产品两套恢复能力，用户会以为
    // 分页删除也能还原，实际不能）。
    //   autoBackup 开 → 逐个移进 backups/（可在「设置 → 高级 → 备份」还原）
    //   autoBackup 关 → 物理删除，并在提示里说清楚"已永久删除"
    let removedCount = 0;
    let backedUpCount = 0;
    const failedRemove: string[] = [];
    if (toRemove.length) {
      if (prefs.autoBackup) {
        for (const one of toRemove) {
          const b = await backupPath(one, "delete-page", pick.name, {
            cards:collectMeta(beforeDelete,one),
          archive: backupArchiveOf(prefs),
          });
          if (b.ok) backedUpCount += 1;
          else failedRemove.push(b.message || one);
        }
      } else {
        const r = await deleteLibraryPaths(toRemove);
        removedCount = r.removed?.length ?? 0;
        if (!r.ok && r.message) failedRemove.push(r.message);
      }
      if (failedRemove.length) {
        toast({
          title: "有副本没能清理掉",
          description: failedRemove.slice(0, 3).join("；"),
          status: "warning",
          duration: 4600,
          isClosable: true,
        });
      }
    }

    // 4) 删的是当前这一页 → 回主页，别停在一张已经不存在的页面
    if (pick.kind === "big" && pick.pageId === activePage?.id) navigate("/", { replace: true });
    if (pick.kind === "small" && pick.tabId === activeTab?.id) {
      setActiveTabId(nextData.lastTabId);
    }

    let detail = "";
    if (backedUpCount > 0) {
      detail = `，${backedUpCount} 个 library 副本已移到备份（可还原）`;
    } else if (removedCount > 0) {
      detail = `，${removedCount} 个 library 副本已永久删除`;
    }
    toast({
      title: pick.kind === "big" ? "大分页已删除" : "分页已删除",
      description: `「${pick.name}」${detail}`,
      duration: 3200,
      isClosable: true,
    });
  };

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
      {!dataHealthy && (
        <Box
          mb={3}
          px={4}
          py={3}
          borderRadius="14px"
          bg="rgba(120,32,32,0.42)"
          border="1px solid rgba(255,140,140,0.55)"
          backdropFilter="blur(12px)"
          flexShrink={0}
        >
          <HStack spacing={2} align="flex-start">
            <Box color="#FFD1D1" flexShrink={0} mt="2px">
              <AlertTriangle size={16} />
            </Box>
            <Box minW={0}>
              <Text fontSize="13px" fontWeight="bold" color="#FFE3E3">
                数据保护模式：程序列表.json 读不出来，本次改动不会保存
              </Text>
              <Text fontSize="11.5px" color="rgba(255,226,226,0.82)" mt={1} noOfLines={3}>
                {dataProblem?.message || "文件可能已损坏"}
                {dataProblem?.quarantinePath
                  ? `　原文件已备份到：${dataProblem.quarantinePath}`
                  : ""}
                　请先备份/修复该文件，然后重启程序。修好后这个提示会自动消失。
              </Text>
            </Box>
          </HStack>
        </Box>
      )}

      {/* ================= 顶部：签名 / 提权 + 右上两个按钮 ================= */}
      <Flex align="flex-start" justify="space-between" gap={4} flexShrink={0}>
        <Box minW={0} flex={1}>
          {!isHome ? (
            /* 大分页：顶上显示这一页自己的名字和图标，不显示问候语 */
            <HStack spacing={3} align="center">
              <Flex
                w="38px"
                h="38px"
                align="center"
                justify="center"
                borderRadius="12px"
                bg={t.controlBg}
                border="1px solid"
                borderColor={t.controlBorder}
                backdropFilter={t.backdropFilter}
                color={t.controlText}
              >
                <LauncherIconView icon={activePage?.icon ?? "preset:grid"} size={20} />
              </Flex>
              <Text
                fontSize="3xl"
                fontWeight="bold"
                color={adaptiveTextColor.text}
                textShadow={adaptiveTextColor.shadow}
                lineHeight="1.4"
                noOfLines={1}
              >
                {activePage?.name ?? "分页"}
              </Text>
              {activePage && (
                <Button
                  aria-label="重命名这个分页"
                  title="改名 / 换图标"
                  size="xs"
                  height="24px"
                  px={2.5}
                  borderRadius="full"
                  leftIcon={<LuPencil size={11} />}
                  bg={t.controlBg}
                  color={t.controlText}
                  border="1px solid"
                  borderColor={t.controlBorder}
                  backdropFilter={t.backdropFilter}
                  fontSize="2xs"
                  fontWeight="normal"
                  flexShrink={0}
                  _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                  _active={{ transform: "scale(0.96)" }}
                  onClick={() => setPageModal({ mode: "edit", scope: "big", page: activePage })}
                >
                  改名
                </Button>
              )}
            </HStack>
          ) : isEditing ? (
            <HStack spacing={2} align="center" maxW="680px">
              <Input
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSave();
                  if (e.key === "Escape") handleCancel();
                }}
                placeholder="输入你想显示的文字，留空则恢复自动问候"
                size="md"
                // 皮肤跟着主题：玻璃模式半透明底 + 模糊，纯色模式不透明底
                bg={t.controlBg}
                color={t.controlText}
                borderColor={t.controlBorder}
                _placeholder={{ color: t.cardTextMuted }}
                _hover={{ borderColor: t.cardBorderHover }}
                _focus={{ borderColor: t.accentBorder, boxShadow: "none" }}
                backdropFilter={t.backdropFilter}
                borderRadius="xl"
                fontSize="lg"
                fontWeight="medium"
              />
              <IconButton
                aria-label="保存"
                icon={<LuCheck size={15} />}
                size="sm"
                borderRadius="full"
                bg="rgba(56,161,105,0.92)"
                color="white"
                _hover={{ bg: "rgba(72,187,120,1)" }}
                title="保存（Enter）"
                onClick={handleSave}
              />
              <IconButton
                aria-label="取消"
                icon={<LuX size={15} />}
                size="sm"
                borderRadius="full"
                bg={t.controlBgHover}
                color={t.controlText}
                _hover={{ bg: t.controlBgHover }}
                title="取消（Esc）"
                onClick={handleCancel}
              />
              <IconButton
                aria-label="恢复默认"
                icon={<LuRotateCcw size={14} />}
                size="sm"
                borderRadius="full"
                bg={t.controlBgHover}
                color={t.controlText}
                _hover={{ bg: t.controlBgHover }}
                title="恢复自动问候"
                onClick={handleReset}
              />
            </HStack>
          ) : (
            <HStack spacing={2.5} align="center">
              <Text
                fontSize="3xl"
                fontWeight="bold"
                color={greetingDisplayColor}
                textShadow={greetingDisplayShadow}
                lineHeight="1.4"
                className="home-greeting-color-text"
              >
                {greetingEmoji ? (
                  <>
                    {greetingMain}
                    <span style={{ whiteSpace: "nowrap" }}>{greetingEmoji}</span>
                  </>
                ) : (
                  greeting
                )}
              </Text>
              {/* 编辑按钮：必须明显可见。
                  之前是 ghost + opacity 0.55 + 14px 图标，在亮色壁纸上几乎看不见，
                  用户会以为"没有加这个按钮"。改成深底胶囊 + 文字"编辑"。 */}
              <Button
                aria-label="编辑问候语"
                title="点击修改这句文字"
                size="xs"
                height="24px"
                px={2.5}
                borderRadius="full"
                leftIcon={<LuPencil size={11} />}
                bg={t.controlBg}
                color={t.controlText}
                border="1px solid"
                borderColor={t.controlBorder}
                backdropFilter={t.backdropFilter}
                fontSize="2xs"
                fontWeight="normal"
                flexShrink={0}
                _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                _active={{ transform: "scale(0.96)" }}
                onClick={() => setIsEditing(true)}
              >
                编辑
              </Button>
            </HStack>
          )}
          {/* 展示自定义状态：有轮播时显示「第 N/M 条」，让用户知道正在轮播 */}
          {isHome && greetingList.length > 0 && !isEditing && (
            <Text fontSize="xs" color={subColor} mt={1} opacity={0.7}>
              自定义问候
              {greetingList.length > 1
                ? ` · 第 ${greetingIndex + 1}/${greetingList.length} 条`
                : ""}
            </Text>
          )}

          {/* 一键提权 + 音频播放控制：只在主页显示 */}
          <Box mt={3}>
            {isHome && (
              <HStack spacing={2} align="center">
                {adminLoading
                  ? null
                  : isAdminUser
                    ? (
                      <HStack spacing={1.5} opacity={0.75}>
                        <LuShieldCheck size={13} color="#38A169" />
                        <Text fontSize="xs" color={subColor}>
                          已以管理员权限运行
                        </Text>
                      </HStack>
                    )
                    : (
                      <Tooltip label="以管理员身份重新启动（会弹出 UAC 确认）" hasArrow>
                        <Button
                          size="xs"
                          borderRadius="full"
                          leftIcon={<LuShieldAlert size={13} />}
                          bg={t.controlBg}
                          color={t.controlText}
                          border="1px solid"
                          borderColor={t.controlBorder}
                          backdropFilter={t.backdropFilter}
                          _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                          fontSize="xs"
                          fontWeight="normal"
                          isLoading={elevating}
                          loadingText="正在提权…"
                          onClick={handleElevate}
                        >
                          一键提权
                        </Button>
                      </Tooltip>
                    )}

                {/* 音频控制：候选音乐为空且来源不是 MP4 时只有播放按钮；有候选音乐时左右出现上一首/下一首 */}
                <HStack spacing={1.5} align="center">
                  {audioSourceMode !== "video" && audioTracks.length > 0 && (
                    <Tooltip label="上一首" hasArrow>
                      <IconButton
                        aria-label="上一首"
                        icon={<SkipBack size={13} />}
                        size="xs"
                        h="28px"
                        w="28px"
                        minW="28px"
                        borderRadius="full"
                        bg={t.controlBg}
                        color={t.controlText}
                        border="1px solid"
                        borderColor={t.controlBorder}
                        backdropFilter={t.backdropFilter}
                        _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                        _active={{ transform: "scale(0.94)" }}
                        onClick={handleAudioPrev}
                      />
                    </Tooltip>
                  )}
                  <Tooltip
                    label={
                      audioSourceMode === "video"
                        ? "开关壁纸自带音乐"
                        : audioIsPlaying
                          ? "暂停"
                          : "播放"
                    }
                    hasArrow
                  >
                    <IconButton
                      aria-label={audioIsPlaying ? "暂停音乐" : "播放音乐"}
                      icon={audioIsPlaying ? <Pause size={13} /> : <Play size={13} />}
                      size="xs"
                      h="28px"
                      w="28px"
                      minW="28px"
                      borderRadius="full"
                      bg={t.controlBg}
                      color={t.controlText}
                      border="1px solid"
                      borderColor={t.controlBorder}
                      backdropFilter={t.backdropFilter}
                      _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                      _active={{ transform: "scale(0.94)" }}
                      onClick={handleAudioPlayClick}
                    />
                  </Tooltip>
                  {audioSourceMode !== "video" && audioTracks.length > 0 && (
                    <Tooltip label="下一首" hasArrow>
                      <IconButton
                        aria-label="下一首"
                        icon={<SkipForward size={13} />}
                        size="xs"
                        h="28px"
                        w="28px"
                        minW="28px"
                        borderRadius="full"
                        bg={t.controlBg}
                        color={t.controlText}
                        border="1px solid"
                        borderColor={t.controlBorder}
                        backdropFilter={t.backdropFilter}
                        _hover={{ bg: t.controlBgHover, borderColor: t.cardBorderHover }}
                        _active={{ transform: "scale(0.94)" }}
                        onClick={handleAudioNext}
                      />
                    </Tooltip>
                  )}
                </HStack>
              </HStack>
            )}
          </Box>
        </Box>

        {/* 右上角：第一行 添加 / 添加分页 / 删除分页；第二行 搜索 / 体检 */}
        <VStack spacing={2} flexShrink={0} pt={1} align="flex-end">
          <HStack spacing={2}>
            {/*
              以前这里有 4 个按钮都在做"添加"（添加 / 复制程序 / 复制目录 / 导入目录），
              名字互相比不出来，用户原话「太麻烦了，一眼看不出来该点哪个」。
              现在合并成一个入口，点开是三张卡片式选项，每张写明"会建几张卡"。
              见 components/home/add-menu.tsx。
            */}
            <Button
              size="sm"
              h="36px"
              px={4}
              borderRadius="full"
              leftIcon={<Plus size={15} />}
              // 皮肤跟着「设置 → 外观 → 玻璃效果」走：玻璃模式半透明 + 模糊，
              // 纯色模式不透明；边框用主题色，不再写死紫色。
              bg={t.controlBg}
              color={t.controlText}
              fontSize="13px"
              fontWeight="medium"
              border="1px solid"
              borderColor={t.accentBorder}
              backdropFilter={t.backdropFilter}
              _hover={{
                bg: t.controlBgHover,
                color: t.controlTextHover,
                transform: "translateY(-1px)",
              }}
              _active={{ transform: "scale(0.97)" }}
              transition="transform 0.18s ease, background 0.18s ease"
              isDisabled={!activePage}
              onClick={() => setAddMenuOpen(true)}
              title="添加卡片：单个程序/文件、一整个文件夹、或者把文件夹里每个东西都建一张卡"
              data-add-btn="1"
            >
              添加
            </Button>
            <Button
              size="sm"
              h="36px"
              px={4}
              borderRadius="full"
              leftIcon={<FolderPlus size={15} />}
              // 和「添加」同一套主题皮肤：玻璃/纯色自动切换，字色跟明暗模式
              bg={t.controlBg}
              color={t.controlText}
              fontSize="13px"
              fontWeight="medium"
              border="1px solid"
              borderColor={t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{
                bg: t.controlBgHover,
                color: t.controlTextHover,
                transform: "translateY(-1px)",
              }}
              _active={{ transform: "scale(0.97)" }}
              transition="transform 0.18s ease, background 0.18s ease"
              onClick={() => setPageModal({ mode: "create", page: null })}
              title="新建分页（大分页进导航栏 / 小分页进标签条）"
            >
              添加分页
            </Button>
            <Button
              size="sm"
              h="36px"
              px={4}
              borderRadius="full"
              leftIcon={<Trash2 size={15} />}
              // 删除是危险操作：底色仍跟主题皮肤，只有描边/字保留红色语义
              bg={t.controlBg}
              color="#FFD7D7"
              fontSize="13px"
              fontWeight="medium"
              border="1px solid rgba(255,140,140,0.40)"
              backdropFilter={t.backdropFilter}
              _hover={{
                bg: "rgba(120,32,32,0.62)",
                color: "#fff",
                transform: "translateY(-1px)",
              }}
              _active={{ transform: "scale(0.97)" }}
              transition="transform 0.18s ease, background 0.18s ease"
              onClick={() => setDeletePageOpen(true)}
              title="删除一个分页（会连带删掉它复制的文件）"
            >
              删除分页
            </Button>
          </HStack>

          <HStack spacing={2}>
            <Button
              size="xs"
              h="30px"
              px={3.5}
              borderRadius="full"
              leftIcon={<Search size={13} />}
              bg={t.controlBg}
              color={t.controlText}
              fontSize="12px"
              fontWeight="normal"
              border="1px solid"
              borderColor={t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              onClick={() => setSearchOpen(true)}
              title="全局搜索（Ctrl+K）：按名字 / 路径 / 分页搜，回车直接启动"
            >
              搜索
            </Button>
            <Button
              size="xs"
              h="30px"
              px={3.5}
              borderRadius="full"
              leftIcon={<Stethoscope size={13} />}
              bg={t.controlBg}
              color={t.controlText}
              fontSize="12px"
              fontWeight="normal"
              border="1px solid"
              borderColor={t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              onClick={() => void runHealthCheck()}
              title="全量体检：扫出失效路径、重复卡片"
            >
              体检
            </Button>
          </HStack>

          {/* 第三行：极简模式开关（首页禁用——首页不受极简模式影响） */}
          <HStack spacing={2}>
            <Button
              size="xs"
              h="30px"
              px={3.5}
              borderRadius="full"
              leftIcon={prefs.minimalMode ? <Rows3 size={13} /> : <Grid2X2 size={13} />}
              bg={prefs.minimalMode ? t.activeBg : t.controlBg}
              color={prefs.minimalMode ? t.activeText : t.controlText}
              fontSize="12px"
              fontWeight={prefs.minimalMode ? "medium" : "normal"}
              border="1px solid"
              borderColor={prefs.minimalMode ? t.activeBorder : t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              isDisabled={isHome}
              onClick={toggleMinimalMode}
              title={
                isHome
                  ? "极简模式只作用于其它分页，首页不受影响"
                  : prefs.minimalMode
                    ? "退出极简模式：卡片恢复图标 + 名字 + 路径 + 菜单按钮"
                    : "极简模式：卡片变成正方形（图标 + 名字），点卡片直接启动，右键出菜单"
              }
              data-minimal-toggle="1"
            >
              {prefs.minimalMode ? "退出极简" : "极简模式"}
            </Button>
            <Button size="xs" h="30px" px={4} borderRadius="full" className="ds-action ds-primary" variant="unstyled" onClick={()=>studio.show("library")}>工作台</Button>
            <button className="studio-resume ds-action" onClick={()=>quiet(false,"manual")}>恢复媒体</button>
          </HStack>
        </VStack>
      </Flex>

      {/* ================= 小分页标签（当前大分页下的标签条） ================= */}
      <Box mt={5} flexShrink={0} overflow="hidden">
        <HStack
          spacing={2}
          overflowX="auto"
          pb={1}
          sx={{
            "&::-webkit-scrollbar": { height: "0px" },
            scrollbarWidth: "none",
          }}
        >
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <HStack
                key={tab.id}
                as="button"
                onClick={() => handleSwitchTab(tab.id)}
                onDoubleClick={() =>
                  activePage && setPageModal({ mode: "edit", scope: "small", page: activePage, tab })
                }
                // 拖着卡片放到这个标签上 = 搬到这个分页
                // 拖着标签放到这个标签上 = 换个顺序
                // ---- 标签自身拖拽排序（拖的不是卡片时才生效）----
                draggable={!dragging}
                data-drag-allowed="1"
                onDragStart={(e) => {
                  if (dragging) return;
                  setDraggingTabId(tab.id);
                  // Firefox 需要 setData 才会真的开始拖
                  try {
                    e.dataTransfer?.setData("text/plain", tab.id);
                  } catch {
                    /* 某些环境不给设，不影响 Chrome/WebView2 */
                  }
                }}
                onDragEnd={() => setDraggingTabId(null)}
                onDragOver={(e) => {
                  if (!draggingTabId) {
                    if (dragging) e.preventDefault();
                    return;
                  }
                  e.preventDefault();
                }}
                onDrop={(e) => {
                  if (draggingTabId && activePage) {
                    e.preventDefault();
                    e.stopPropagation();
                    const targetIndex = activePage.tabs.findIndex((t) => t.id === tab.id);
                    reorderTabs(draggingTabId, targetIndex);
                    setDraggingTabId(null);
                    return;
                  }
                  if (!dragging || !activePage) return;
                  e.preventDefault();
                  e.stopPropagation();
                  dropOnTab(activePage.id, tab.id);
                }}
                spacing={2}
                h="32px"
                pl={3}
                pr={active ? 2.5 : 3.5}
                flexShrink={0}
                borderRadius="full"
                // 和右上角那排按钮同一套主题皮肤；激活态用主题色强调
                bg={active ? t.activeBg : t.controlBg}
                color={active ? t.activeText : t.controlText}
                border="1px solid"
                borderColor={active ? t.activeBorder : t.controlBorder}
                backdropFilter={t.backdropFilter}
                boxShadow="none"
                transition="all 0.22s ease"
                _hover={{
                  bg: t.controlBgHover,
                  color: t.controlTextHover,
                }}
                _focusVisible={{ outline: `2px solid ${t.accentBorder}`, outlineOffset: "2px" }}
                title={`${tab.name} · ${tab.items.length} 个 · 双击编辑分页`}
              >
                <LauncherIconView icon={tab.icon} size={14} />
                <Text fontSize="12.5px" fontWeight="medium" noOfLines={1} maxW="140px">
                  {tab.name}
                </Text>
                {active && (
                  <Text
                    as="span"
                    fontSize="10.5px"
                    px={1.5}
                    py="1px"
                    borderRadius="full"
                    bg={t.accentSoft}
                    color={t.activeText}
                  >
                    {tab.items.length}
                  </Text>
                )}
              </HStack>
            );
          })}
        </HStack>

        {/* ---- 当前小分页的操作：刷新 / 排序 ----
            放在标签栏这一行的右端（用户要求「每一个分页的右上角也有刷新按钮」）。
            排序按钮也是同一个位置，理由一样：它是「当前这一页怎么显示」的设置。 */}
        <HStack spacing={1.5} justify="flex-end" mt={2} flexShrink={0}>
          {items.length>0&&<Button size="xs" h="26px" borderRadius="full" className="ds-action" variant="unstyled" onClick={()=>studio.show("plan",undefined,"page")} title="选择本页成员，配置启动顺序">组合启动</Button>}
          {activeTab?.source?.dir && (
            <Text fontSize="10.5px" color={t.cardTextMuted} mr={1} noOfLines={1}>
              {lastSync?.tabId === activeTab.id
                ? lastSync.text
                : humanAgo(activeTab.source.lastSyncAt)}
            </Text>
          )}
          <Button
            size="xs"
            h="26px"
            px={2.5}
            borderRadius="full"
            leftIcon={
              refreshingTabId === activeTab?.id ? (
                <Spinner size="xs" />
              ) : (
                <RefreshCw size={12} />
              )
            }
            bg={t.controlBg}
            color={t.controlText}
            fontSize="11.5px"
            fontWeight="normal"
            border="1px solid"
            borderColor={t.controlBorder}
            backdropFilter={t.backdropFilter}
            _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
            isDisabled={!activeTab || refreshingTabId === activeTab.id}
            onClick={() => {
              if (activeTab) void handleRefreshTab(activeTab);
            }}
            title={
              activeTab?.source?.dir
                ? `刷新「${activeTab.name}」：和目录 ${activeTab.source.dir} 对齐`
                : "刷新这个分页：检查失效路径、补图标、更新体积（没绑定目录时只做这些）"
            }
            data-refresh-btn="1"
          >
            刷新
          </Button>

          {/* 排序：一个按钮 + 弹出菜单（工具栏已经够挤了） */}
          <Box position="relative">
            <Button
              size="xs"
              h="26px"
              px={2.5}
              borderRadius="full"
              leftIcon={<ArrowUpDown size={12} />}
              bg={activeTab?.sort ? t.activeBg : t.controlBg}
              color={activeTab?.sort ? t.activeText : t.controlText}
              fontSize="11.5px"
              fontWeight="normal"
              border="1px solid"
              borderColor={activeTab?.sort ? t.activeBorder : t.controlBorder}
              backdropFilter={t.backdropFilter}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              isDisabled={!activeTab}
              onClick={() => setSortMenuOpen((v) => !v)}
              title="排序：按名字 / 大小 / 目录与文件"
              data-sort-btn="1"
            >
              排序
            </Button>

            {sortMenuOpen && activeTab && (
              <SortMenu
                current={activeTab.sort}
                onPick={(mode) => {
                  const nextSortValue = nextSort(activeTab.sort, mode);
                  setSortMenuOpen(false);
                  const next = patchTab(activeTab.id, (t) => ({
                    ...t,
                    sort: nextSortValue.mode === "default" ? undefined : nextSortValue,
                  }));
                  if (next) void persist(next);
                }}
                onClose={() => setSortMenuOpen(false)}
              />
            )}
          </Box>
        </HStack>
      </Box>

      {/* ================= 批量操作条（勾选后才出现） ================= */}
      {selectedIds.size > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
        >
          <HStack
            mt={3}
            spacing={2}
            px={3}
            py={2}
            borderRadius="14px"
            bg={t.cardBg}
            border="1px solid"
            borderColor={t.cardBorder}
            backdropFilter={t.backdropFilter}
            flexShrink={0}
          >
            <Text fontSize="12.5px" color={t.controlText} fontWeight="medium">
              已选 {selectedItems.length} 个
            </Text>
            <Button size="xs" variant="unstyled" className="ds-action ds-primary" onClick={()=>studio.show("plan")}>创建组合</Button>
            <Button size="xs" variant="unstyled" className="ds-action" onClick={()=>studio.show("move")}>批量移动</Button>
            <Box flex={1} />
            <Button
              size="xs"
              h="28px"
              px={3}
              borderRadius="full"
              variant="ghost"
              color={t.controlText}
              leftIcon={<CheckCheck size={13} />}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              onClick={() =>
                setSelectedIds(
                  selectedItems.length === items.length
                    ? new Set()
                    : new Set(items.map((it) => it.id))
                )
              }
            >
              {selectedItems.length === items.length ? "取消全选" : "全选本页"}
            </Button>
            <Button
              size="xs"
              h="28px"
              px={3}
              borderRadius="full"
              variant="ghost"
              color="rgba(255,190,210,0.9)"
              leftIcon={<Heart size={13} />}
              _hover={{ bg: "rgba(255,90,120,0.22)", color: "#fff" }}              onClick={() => bulkFavorite(true)}
            >
              收藏选中
            </Button>
            <Button
              size="xs"
              h="28px"
              px={3}
              borderRadius="full"
              bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
              color="#fff"
              leftIcon={<Trash2 size={13} />}
              _hover={{ filter: "brightness(1.08)" }}
              onClick={() => setBulkConfirm(true)}
            >
              删除选中
            </Button>
            <IconButton
              aria-label="取消选择"
              size="xs"
              h="28px"
              minW="28px"
              borderRadius="full"
              variant="ghost"
              color={t.controlText}
              icon={<X size={13} />}
              _hover={{ bg: t.controlBgHover, color: t.controlTextHover }}
              onClick={() => setSelectedIds(new Set())}
            />
          </HStack>
        </motion.div>
      )}

      {/* ==================================================================
          主页：左右两栏（只有主页这样排，其它大分页保持原来的整屏网格）
            ┌──────────────────────────────┬──────────────┐
            │  左：本页应用卡片（一大半）   │ 右：九宫格   │
            │                              │（收藏/最近） │
            └──────────────────────────────┴──────────────┘
          用户要求：「右下角那一大片改成九宫格区域，左边的一大半就是你在主页
          添加的应用」。其它分页一律不受影响。
         ================================================================== */}
      <Box
        flex={1}
        minH={0}
        mt={3}
        display="flex"
        gap={3}
        flexDirection={isHome ? "row" : "column"}
      >
        {/* ---------- 左：应用卡片区（独立滚动） ---------- */}
        <Box
          flex={isHome ? 1 : 1}
          minW={0}
          minH={0}
          overflowY="auto"
          data-dock-scroll="true"
          onPointerDown={e=>{if(!minimalActive)boxSelect(e,setSelectedIds)}}
          style={{containerType:"inline-size"}}
          pr={1.5}
          sx={{
            "&::-webkit-scrollbar": { width: "6px" },
            "&::-webkit-scrollbar-track": { background: "transparent" },
            "&::-webkit-scrollbar-thumb": {
              background: "rgba(190,205,235,0.42)",
              borderRadius: "3px",
            },
            "&::-webkit-scrollbar-thumb:hover": { background: "rgba(210,225,255,0.62)" },
            scrollbarWidth: "thin",
          }}
        >
        {data === null ? (
          // 首帧：数据还在从磁盘读，别闪一个「没有程序」的空状态
          <Flex align="center" justify="center" h="160px" color={t.cardTextSub}>
            <Text fontSize="13px">正在读取程序列表…</Text>
          </Flex>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activePage?.id ?? "empty"}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              {items.length ? (
                <Box
                  display="grid" className="ds-grid"
                  style={{gridTemplateColumns:studio.style.cols?"repeat("+studio.style.cols+",minmax(0,1fr))":studio.zoom?"repeat(auto-fill,minmax(min(100%,"+Math.max(100,(minimalActive?132:density==="compact"?236:320)+studio.zoom)+"px),1fr))":undefined}}
                  gap={minimalActive ? "12px" : gridStyle.gap}
                  // 极简模式：正方形卡片，固定列宽让每张卡接近 1:1
                  // 其余情况保持原有密度列宽（主页单独收窄）
                  gridTemplateColumns={
                    minimalActive
                      ? "repeat(auto-fill, minmax(132px, 1fr))"
                      : isHome
                        ? density === "compact"
                          ? "repeat(auto-fill, minmax(232px, 1fr))"
                          : // 主页左边占一大半：2 列宽卡，名字和路径能完整显示
                            // （3 列会把名字截成 "VS..."，看着很难受 —— 实测过）
                            "repeat(auto-fill, minmax(380px, 1fr))"
                        : gridStyle.columns
                  }
                  pb={2}
                >
                  <CardWindow key={activeTab?.id} enabled={!minimalActive} items={items} render={(item,index)=>(
                    <ProgramCard
                      key={item.id}
                      item={item}
                      index={index}
                      density={density}
                      launching={launchingId === item.id}
                      selected={selectedIds.has(item.id)}
                      missing={missingPaths.has(normalizeStoredPath(item.path))}
                      running={!!studio.running[item.path]}
                      onToggleSelect={(it,shift)=>{
                        const a=items.findIndex(i=>i.id===rangeStart.current)
                        if(shift&&a>=0)setSelectedIds(new Set([...selectedIds,...items.slice(Math.min(index,a),Math.max(index,a)+1).map(i=>i.id)]))
                        else toggleSelect(it)
                        rangeStart.current=it.id
                      }}
                      onLaunch={handleOpen}
                      onReveal={handleReveal}
                      onOpenMenu={(it, anchor) => openCardMenu(it, anchor)}
                      onDragStart={options.locked||item.locked?undefined:beginDrag}
                      onDragEnd={() => setDragging(null)}
                      onDropOnCard={() => dropOnCardById(item.id)}
                      dropHint={!!dragging && dragging.item.id !== item.id}
                      iconRules={prefs.iconRules}
                      minimal={minimalActive}
                    />
                  )}/>
                </Box>
              ) : (
                <Box
                  border="1.5px dashed"
                  borderColor={t.cardBorder}
                  borderRadius="20px"
                  bg={t.cardBg}
                  backdropFilter={t.backdropFilter}
                  px={6}
                  py={10}
                  textAlign="center"
                >
                  <VStack spacing={2.5}>
                    <Box color={t.cardTextSub}>
                      {activePage ? (
                        <LauncherIconView icon={activePage.icon} size={30} />
                      ) : (
                        <LayoutGrid size={30} />
                      )}
                    </Box>
                    <Text fontSize="14px" fontWeight="medium" color={t.cardText}>
                      {activePage ? `「${activePage.name}」还是空的` : "还没有分页"}
                    </Text>
                    <HStack spacing={1.5} color={t.cardTextMuted} fontSize="12.5px">
                      <Sparkles size={12} />
                      <Text>
                        点右上角「添加」—— 可以加单个程序或图片，也可以把一整个文件夹铺成卡片墙
                      </Text>
                    </HStack>
                  </VStack>
                </Box>
              )}
            </motion.div>
          </AnimatePresence>
        )}
        </Box>

        {/* ---------- 右：九宫格区（只有主页有；收藏 + 最近使用） ---------- */}
        {isHome && (
          <Box
            w="380px"
            flexShrink={0}
            minH={0}
            display="flex"
            flexDirection="column"
            gap={3}
            overflowY="auto"
            pr={0.5}
            sx={{
              "&::-webkit-scrollbar": { width: "6px" },
              "&::-webkit-scrollbar-track": { background: "transparent" },
              "&::-webkit-scrollbar-thumb": {
                background: "rgba(190,205,235,0.42)",
                borderRadius: "3px",
              },
              scrollbarWidth: "thin",
            }}
          >
            {/* 收藏九宫格 */}
            {favorites.length > 0 && (
              <Box
                flexShrink={0}
                borderRadius="18px"
                bg={t.cardBg}
                border="1px solid"
                borderColor={t.cardBorder}
                backdropFilter={t.backdropFilter}
                px={2.5}
                py={2.5}
                data-grid-panel="favorites"
              >
                <HStack spacing={1.5} mb={2} align="center">
                  <Box color="#FF9BB5" lineHeight={0}>
                    <Heart size={12} fill="#FF9BB5" />
                  </Box>
                  <Text fontSize="12px" fontWeight="medium" color={t.cardText} lineHeight="1">
                    收藏
                  </Text>
                  <Text fontSize="10px" color={t.cardTextMuted} lineHeight="1">
                    {favorites.length}
                  </Text>
                  <Box flex={1} />
                  <Box
                    as="button"
                    px={1.5}
                    h="16px"
                    borderRadius="full"
                    bg={t.cardOverlayBg}
                    color={t.cardTextSub}
                    fontSize="9.5px"
                    lineHeight="1"
                    _hover={{ bg: t.cardOverlayBgHover, color: t.cardText }}
                    onClick={() => setFavCollapsed((v) => !v)}
                  >
                    {favCollapsed ? "展开" : "收起"}
                  </Box>
                </HStack>

                {!favCollapsed && (
                  <Box
                    display="grid"
                    gap="7px"
                    // 三列九宫格：一个图标 + 下方名字，只支持点击启动
                    gridTemplateColumns="repeat(3, minmax(0, 1fr))"
                  >
                    {favGrid.map((f) => {
                      const missingHit = missingPaths.has(normalizeStoredPath(f.item.path));
                      return (
                        <Box
                          key={`${f.owner.pageId}-${f.owner.tabId}-${f.item.id}`}
                          as="button"
                          title={`${f.item.name}\n来自「${f.pageName} / ${f.tabName}」`}
                          data-fav-cell="1"
                          onClick={() => void handleOpen(f.item)}
                          display="flex"
                          flexDirection="column"
                          alignItems="center"
                          gap={1}
                          px={1}
                          py={1.5}
                          borderRadius="11px"
                          bg={t.cardOverlayBg}
                          border="1px solid"
                          borderColor={
                            missingHit ? "rgba(255,132,132,0.6)" : t.cardOverlayBorder
                          }
                          transition="all 0.16s ease"
                          _hover={{
                            bg: t.accentSoft,
                            borderColor: t.accentBorder,
                            transform: "translateY(-1px)",
                          }}
                          _active={{ transform: "scale(0.96)" }}
                        >
                          <Flex
                            w="34px"
                            h="34px"
                            align="center"
                            justify="center"
                            borderRadius="10px"
                            bg={t.cardTileBg}
                            overflow="hidden"
                          >
                            {f.item.icon ? (
                              <LauncherIconView icon={f.item.icon} size={23} />
                            ) : (
                              <Text fontSize="12px" fontWeight="bold" color={t.cardText}>
                                {(Array.from(f.item.name)[0] ?? "?").toUpperCase()}
                              </Text>
                            )}
                          </Flex>
                          <Text
                            fontSize="11px"
                            color={t.cardTextSub}
                            noOfLines={1}
                            w="100%"
                            textAlign="center"
                            lineHeight="1.3"
                          >
                            {f.item.name}
                          </Text>
                        </Box>
                      );
                    })}

                    {/* 超过 9 张：右下角小箭头 → 全部收藏 */}
                    {favRestCount > 0 && (
                      <Box
                        as="button"
                        gridColumn="3"
                        h="100%"
                        minH="46px"
                        display="flex"
                        flexDirection="column"
                        alignItems="center"
                        justifyContent="center"
                        gap={0.5}
                        borderRadius="11px"
                        bg={t.activeBg}
                        border="1px solid"
                        borderColor={t.activeBorder}
                        color="#fff"
                        title={`还有 ${favRestCount} 个收藏，点开看全部`}
                        _hover={{ bg: t.activeBg, borderColor: t.accentBorder }}
                        onClick={() => setFavAllOpen(true)}
                        data-fav-more="1"
                      >
                        <ChevronRight size={14} />
                        <Text fontSize="9px" lineHeight="1">
                          +{favRestCount}
                        </Text>
                      </Box>
                    )}
                  </Box>
                )}
              </Box>
            )}

            {/* 最近使用（九宫格下方，横向三列网格） */}
            {recentItems.length > 0 && (
              <Box
                flexShrink={0}
                borderRadius="18px"
                bg={t.cardBg}
                border="1px solid"
                borderColor={t.cardBorder}
                backdropFilter={t.backdropFilter}
                px={2.5}
                py={2.5}
                data-grid-panel="recent"
              >
                <HStack spacing={1.5} mb={2} align="center">
                  <Text fontSize="12px" fontWeight="medium" color={t.cardText} lineHeight="1">
                    最近使用
                  </Text>
                  <Text fontSize="10px" color={t.cardTextMuted} lineHeight="1">
                    {recentItems.length}
                  </Text>
                </HStack>
                <Box
                  display="grid"
                  gap="7px"
                  gridTemplateColumns="repeat(3, minmax(0, 1fr))"
                >
                  {recentItems.slice(0, 9).map((it) => (
                    <Box
                      key={`recent-${it.id}`}
                      as="button"
                      title={`${it.name}\n${it.path}`}
                      onClick={() => void handleOpen(it)}
                      display="flex"
                      flexDirection="column"
                      alignItems="center"
                      gap={1}
                      px={1}
                      py={1.5}
                      borderRadius="11px"
                      bg={t.cardOverlayBg}
                      border="1px solid"
                      borderColor={
                        missingPaths.has(normalizeStoredPath(it.path))
                          ? "rgba(255,132,132,0.55)"
                          : t.cardOverlayBorder
                      }
                      transition="all 0.16s ease"
                      _hover={{
                        bg: t.accentSoft,
                        borderColor: t.accentBorder,
                        transform: "translateY(-1px)",
                      }}
                      _active={{ transform: "scale(0.96)" }}
                    >
                      <Flex
                        w="34px"
                        h="34px"
                        align="center"
                        justify="center"
                        borderRadius="10px"
                        bg={t.cardTileBg}
                        overflow="hidden"
                      >
                        {it.icon ? (
                          <LauncherIconView icon={it.icon} size={23} />
                        ) : (
                          <Text fontSize="12px" fontWeight="bold" color={t.cardText}>
                            {(Array.from(it.name)[0] ?? "?").toUpperCase()}
                          </Text>
                        )}
                      </Flex>
                      <Text
                        fontSize="10px"
                        color={t.cardTextSub}
                        noOfLines={1}
                        w="100%"
                        textAlign="center"
                        lineHeight="1.3"
                      >
                        {it.name}
                      </Text>
                    </Box>
                  ))}
                </Box>
              </Box>
            )}

            {/* 两个区都空时给一句提示，别让右边是个空白条 */}
            {favorites.length === 0 && recentItems.length === 0 && (
              <Box
                borderRadius="18px"
                bg={t.cardBg}
                border={`1.5px dashed ${t.cardBorder}`}
                backdropFilter={t.backdropFilter}
                px={3}
                py={6}
                textAlign="center"
                data-grid-panel="empty"
              >
                <Box color={t.cardTextMuted} mb={1.5} lineHeight={0}>
                  <Heart size={22} />
                </Box>
                <Text fontSize="11.5px" color={t.cardTextSub} lineHeight="tall">
                  还没有收藏
                </Text>
                <Text fontSize="10.5px" color={t.cardTextMuted} mt={1} lineHeight="tall">
                  任意卡片的 ⋮ →「收藏到主页」
                </Text>
              </Box>
            )}
          </Box>
        )}
      </Box>

      {/* ================= 弹窗 ================= */}
      <ProgramModal
        isOpen={programModal !== null}
        mode={programModal?.mode ?? "create"}
        initial={programModal?.mode === "edit" ? programModal.item : null}
        pageName={activeTab?.name ?? ""}
        copyDefault={prefs.copyOnAdd}
        findDuplicate={(path,config) => {
          if (!data) return null;
          // 编辑时排除这张卡自己，否则一打开就报"重复"
          const exceptId = programModal?.mode === "edit" ? programModal.item.id : undefined;
          return findDuplicateItem(data, path, exceptId, config)?.item.name ?? null;
        }}
        onClose={() => setProgramModal(null)}
        onSubmit={submitProgram}
      />

      {/* 选入口：扫源目录列出**所有**文件（不限扩展名），选完才决定立即复制还是入队 */}
      <EntryPickerModal
        isOpen={entryPicker !== null}
        sourceDir={entryPicker?.dir ?? null}
        sourceName={entryPicker?.name ?? ""}
        scanning={entryPicker?.scanning ?? false}
        candidates={entryPicker?.candidates ?? []}
        total={entryPicker?.total ?? 0}
        hidden={entryPicker?.hidden ?? 0}
        error={entryPicker?.error ?? ""}
        dirBytes={entryPicker?.bytes ?? 0}
        dirBytesPartial={entryPicker?.bytesPartial === true}
        onClose={() => {
          // ⚠️ 关窗时必须清掉重定向上下文。
          //    `pendingRedirectRef` 只在 handleEntryPicked 内部被清空，
          //    用户直接 Esc / 点 × 关掉选入口窗口这条路径以前**完全没清** ——
          //    于是下一次正常「添加 → 一整个文件夹 → 复制」走到 handleEntryPicked 时
          //    pending 还是旧值，直接跳进重定向收尾：把**那张旧卡片**的 path
          //    改成刚复制的新目录，还提示「已重定向」。用户只想新建一张卡，
          //    结果旧卡被改且它的旧副本可能被移进 backups。
          pendingRedirectRef.current = null;
          setEntryPicker(null);
        }}
        onPick={(r) => void handleEntryPicked(r)}
      />

      {/* 「游戏或项目 + 引用」的挑入口弹窗：同一个组件，mode="link" 只建引用卡 */}
      <EntryPickerModal
        mode="link"
        isOpen={gameLink !== null}
        sourceDir={gameLink?.dir ?? null}
        sourceName={gameLink?.name ?? ""}
        scanning={gameLink?.scanning ?? false}
        candidates={gameLink?.candidates ?? []}
        total={gameLink?.total ?? 0}
        hidden={gameLink?.hidden ?? 0}
        error={gameLink?.error ?? ""}
        onClose={() => setGameLink(null)}
        onPick={(r) => void handleGameLinkPicked(r)}
      />

      {/* 「+ 添加」：先问"你要添加什么"，再走对应的流程 */}
      <AddMenu
        isOpen={addMenuOpen}
        onClose={() => setAddMenuOpen(false)}
        onPick={handleAddChoice}
        // 正在复制/导入时禁用面板里的按钮，防止连点触发多次文件选择
        busy={copying ? "file" : null}
      />

      {/* 导入目录：先扫描，再让用户决定「怎么加进来」 */}
      <ImportFolderModal
        isOpen={importFolder !== null}
        folderPath={importFolder?.path ?? null}
        // 复制模式：向导里不显示「记住这个目录」，改为说明副本已脱离源目录
        copyIntoLibrary={importFolder?.copyIntoLibrary === true}
        warnThreshold={prefs.bigDirWarnThreshold}
        hardThreshold={prefs.bigDirHardThreshold}
        onClose={() => setImportFolder(null)}
        onConfirm={(choice) => void handleImportConfirm(choice)}
      />

      {/* 内置查看器（图片 / 视频 / 音频） */}
      <FileViewer
        isOpen={viewerItem !== null}
        item={viewerItem}
        onClose={() => setViewerItem(null)}
        onOpenExternal={(item) => {
          setViewerItem(null);
          void handleOpen({ ...item, kind: "program" }, { skipDedupe: true });
        }}
      />

      {/* 打开失败详情：完整错误 + 复制 + 用内置查看器打开 */}
      <OpenFailureDialog
        failure={openFailure}
        onClose={() => setOpenFailure(null)}
        onOpenInternal={(item) => {
          // 系统默认程序打不开时，内置查看器往往还能用 —— 因为它自己解码，
          // 不依赖系统文件关联（这正是用户遇到的 .jpg 关联坏掉的情况）
          // ⚠️ 必须同时关掉失败详情：不关的话两个 Modal 会叠在一起，
          //    Esc 只关最上层，用户要按两次才回到界面，而底层的失败详情
          //    会在查看器关掉后重新露出来。
          setOpenFailure(null);
          setViewerItem(item);
        }}
      />

      <ConfirmDialog
        isOpen={bulkConfirm}
        title={`删除选中的 ${selectedItems.length} 个？`}
        description={
          // ⚠️ 文案必须和实际行为一致。以前固定写「不会删你电脑上的任何文件」，
          //    但批量删除在 autoBackup 开启（默认）时会把 library 里的副本
          //    移进 backups/ —— 文件位置确实变了，用户基于错误承诺点了确认。
          `只删「程序列表.json」里的记录，你电脑上原位置的文件不受影响。\n` +
          (prefs.autoBackup
            ? `复制进程序目录的整份副本（「复制目录」进来的会连整个项目目录一起）会先${
                prefs.backupCompress ? `压缩为 ${prefs.backupFormat} ` : ""
              }移到 backups/（可在「设置 → 高级 → 备份」还原）。`
            : "注意：自动备份已关闭，复制进程序目录的副本会被永久删除。") +
          "\n换电脑后原来的路径全失效时，用这个一次清掉再重新添加最省事。"
        }
        confirmText="删除选中"
        onClose={() => setBulkConfirm(false)}
        onConfirm={handleDeleteSelected}
      />

      {/* 删除分页：列表选一个 → 二次确认 → 连带删 library 副本 */}
      <DeletePageModal
        isOpen={deletePageOpen}
        nodes={deleteNodes}
        onClose={() => setDeletePageOpen(false)}
        onDelete={(pick) => void handleDeletePage(pick)}
      />

      <PageModal
        isOpen={pageModal !== null}
        mode={pageModal?.mode ?? "create"}
        initial={
          pageModal?.mode === "edit"
            ? pageModal.scope === "big"
              ? { name: pageModal.page.name, icon: pageModal.page.icon }
              : { name: pageModal.tab.name, icon: pageModal.tab.icon }
            : null
        }
        defaultScope="small"
        hostPageName={activePage?.name ?? ""}
        onClose={() => setPageModal(null)}
        onSubmit={submitPage}
      />

      <ConfirmDialog
        isOpen={pendingDelete !== null}
        title="删除这个程序？"
        description={`只会从列表里移除「${pendingDelete?.item.name ?? ""}」，你电脑上原位置的文件不受影响。${
          pendingDelete && isLibraryPath(pendingDelete.item.path)
            ? prefs.autoBackup
              ? `\n程序目录里的整份副本（复制目录进来的会连整个项目目录一起）会先${
                  prefs.backupCompress ? `压缩为 ${prefs.backupFormat} ` : ""
                }移到 backups/，之后能在「设置 → 高级 → 备份」里还原。`
              : "\n注意：自动备份已关闭，程序目录里的这份副本会被永久删除。"
            : ""
        }`}
        confirmText="删除"
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />

      {/* ============ 卡片 ⋮ 菜单 / 右键菜单 ============ */}
      <CardContextMenu
        anchor={menuState?.anchor ?? null}
        item={menuState?.item ?? null}
        favoriteMode={menuState?.favoriteMode}
        onClose={() => setMenuState(null)}
        onMore={it=>studio.show("edit",it)}
        onEdit={(it) => virtual(it)?studio.show("edit",it):setProgramModal({ mode: "edit", item: it })}
        onRedirect={(it) => {
          if (!data || !menuState) return;
          setRedirectError("");
          setRedirectTarget({ item: it, owner: menuState.owner });
        }}
        onToggleFavorite={() => {
          if (menuState) toggleFavoriteAt(menuState.owner);
        }}
        onMove={(it) => {
          if (menuState) setMoveTarget({ item: it, owner: menuState.owner });
        }}
        onReveal={(it) => void handleReveal(it)}
        onLaunch={(it) => void handleOpen(it)}
        onDelete={(it) => setPendingDelete({ kind: "item", item: it })}
        onCopyIntoLibrary={(it) => void handleCopyIntoLibrary(it)}
      />

      {/* ============ 重定向 ============ */}
      <RedirectModal
        isOpen={redirectTarget !== null}
        item={redirectTarget?.item ?? null}
        busy={redirectBusy}
        error={redirectError}
        onClose={() => {
          if (redirectBusy) return;
          setRedirectTarget(null);
          setRedirectError("");
        }}
        onConfirm={handleRedirectNext}
      />

      <RedirectConfirmDialog
        isOpen={redirectConfirm !== null}
        item={redirectConfirm?.item ?? null}
        newPath={redirectConfirm?.value.sourcePath ?? ""}
        busy={redirectBusy}
        // 错误要显示在**这一层**：它是盖在 RedirectModal 上面的那个弹窗，
        // 只把错误写进底层弹窗等于用户什么都看不到
        error={redirectError}
        onClose={() => {
          if (redirectBusy) return;
          setRedirectConfirm(null);
          setRedirectError("");
        }}
        onConfirm={() => {
          if (!redirectConfirm) return;
          void applyRedirect(
            redirectConfirm.item,
            redirectConfirm.owner,
            redirectConfirm.value
          );
        }}
      />

      {/* ============ 移动到其它分页 ============ */}
      <MoveToPageModal
        isOpen={moveTarget !== null}
        item={moveTarget?.item ?? null}
        targets={moveTargets}
        onClose={() => setMoveTarget(null)}
        onMove={handleMoveItem}
      />

      {/* ============ 全量体检 ============ */}
      <HealthCheckModal
        isOpen={healthOpen}
        running={healthRunning}
        issues={healthIssues}
        checked={healthChecked}
        onClose={() => setHealthOpen(false)}
        onCleanup={applyHealthCleanup}
      />

      {/* ============ Ctrl+K 全局搜索 ============ */}
      <SearchPalette
        isOpen={searchOpen}
        hits={searchHits}
        onClose={() => setSearchOpen(false)}
        onLaunch={(hit,folder) => {
          setSearchOpen(false);
          if(folder){void handleReveal(hit.item);return}
          void handleOpen(hit.item);
        }}
        onReveal={gotoSearchHit}
      />

      {/* ============ 全部收藏（点九宫格右下小箭头打开） ============ */}
      <Modal isOpen={favAllOpen} onClose={() => setFavAllOpen(false)} isCentered size="xl">
        <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
        <ModalContent
          bg={t.modalBg}
          border="1px solid"
          borderColor={t.cardBorder}
          borderRadius="20px"
          backdropFilter={t.modalBackdropFilter}
          boxShadow="0 30px 80px -30px rgba(0,0,0,0.85)"
          color={t.cardText}
          mx={4}
        >
          <ModalHeader fontSize="15px">
            全部收藏
            <Text as="span" fontSize="11.5px" fontWeight="normal" color={t.cardTextSub} ml={2}>
              {favorites.length} 个 · 只支持取消收藏，细致管理请跳回原分页
            </Text>
          </ModalHeader>
          <ModalCloseButton
            color={t.cardTextSub}
            borderRadius="full"
            _hover={{ bg: t.cardOverlayBgHover, color: t.cardText }}
          />
          <ModalBody pb={4}>
            <Box
              display="grid"
              gap="10px"
              gridTemplateColumns="repeat(auto-fill, minmax(180px, 1fr))"
              maxH="440px"
              overflowY="auto"
              pr={1}
            >
              {favorites.map((f) => (
                <Box
                  key={`${f.owner.pageId}-${f.owner.tabId}-${f.item.id}`}
                  borderRadius="14px"
                  bg={t.cardOverlayBg}
                  border="1px solid"
                  borderColor={t.cardOverlayBorder}
                  p={2.5}
                  position="relative"
                  transition="all 0.16s ease"
                  _hover={{ bg: t.cardOverlayBgHover, borderColor: t.accentBorder }}
                >
                  <HStack spacing={2} align="flex-start">
                    <Flex
                      w="30px"
                      h="30px"
                      flexShrink={0}
                      align="center"
                      justify="center"
                      borderRadius="9px"
                      bg={t.cardTileBg}
                      overflow="hidden"
                    >
                      {f.item.icon ? (
                        <LauncherIconView icon={f.item.icon} size={20} />
                      ) : (
                        <Text fontSize="13px" fontWeight="bold" color={t.cardText}>
                          {(Array.from(f.item.name)[0] ?? "?").toUpperCase()}
                        </Text>
                      )}
                    </Flex>
                    <Box minW={0} flex={1}>
                      <Text fontSize="12px" color={t.cardText} noOfLines={1}>
                        {f.item.name}
                      </Text>
                      <Text fontSize="10px" color={t.cardTextMuted} noOfLines={1}>
                        来自「{f.pageName} / {f.tabName}」
                      </Text>
                    </Box>
                  </HStack>
                  <HStack spacing={1.5} mt={2}>
                    <Button
                      size="xs"
                      h="24px"
                      px={2.5}
                      flex={1}
                      borderRadius="full"
                      bg={t.accent}
                      color={getContrastColor(t.accent)}
                      fontSize="11px"
                      _hover={{ filter: "brightness(1.1)" }}
                      onClick={() => {
                        setFavAllOpen(false);
                        void handleOpen(f.item);
                      }}
                    >
                      启动
                    </Button>
                    <Button
                      size="xs"
                      h="24px"
                      px={2.5}
                      borderRadius="full"
                      variant="ghost"
                      color="rgba(190,220,255,0.86)"
                      fontSize="11px"
                      _hover={{ bg: "rgba(90,160,255,0.26)", color: "#fff" }}
                      title="跳到它所在的分页去管理"
                      onClick={() => {
                        setFavAllOpen(false);
                        gotoSearchHit({
                          item: f.item,
                          pageName: f.pageName,
                          tabName: f.tabName,
                          pageId: f.owner.pageId,
                          tabId: f.owner.tabId,
                        });
                      }}
                    >
                      去原页
                    </Button>
                    <IconButton
                      aria-label="取消收藏"
                      size="xs"
                      h="24px"
                      minW="24px"
                      borderRadius="full"
                      variant="ghost"
                      color="rgba(255,190,205,0.9)"
                      _hover={{ bg: "rgba(255,90,120,0.26)", color: "#fff" }}
                      icon={<Heart size={12} />}
                      onClick={() => toggleFavoriteAt(f.owner)}
                    />
                  </HStack>
                </Box>
              ))}
            </Box>
          </ModalBody>
        </ModalContent>
      </Modal>
    </Box>
  );
}
