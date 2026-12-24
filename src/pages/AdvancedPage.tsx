/**
 * 设置 → 高级
 * ===========
 * 卡片：
 *   1. 程序启动器 —— 打开方式 / 添加时复制 / 卡片密度 / 一键补图标
 *   2. 删除与重定向备份 —— 开关 + 备份面板（还原 / 打开路径 / 勾选删 / 全删）
 *   3. 主窗口置顶 —— 真实 Win32 SetWindowPos
 *
 * 已经删掉的（别再往回加）：
 *   - **PawnIO 驱动安装**：硬件页没了，温度/风扇也不再展示，留着只会让用户
 *     点了半天不知道在给什么东西装驱动。
 *   - **清除缓存 / 清除数据**：本程序已经没有 Agent 会话、没有需要重建的缓存目录，
 *     这套「重置」逻辑失去意义；用户想清直接删项目根的两个 JSON 就行。
 *   - **节约内存（实验性）**：前端原本只是调一个后端不存在的
 *     `set_memory_saving_mode`，开关看起来生效实际什么都没做（僵尸功能）。
 */

import {
  Box,
  Divider,
  HStack,
  VStack,
  Text,
  Badge,
  Button,
  Input,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Spinner,
  useColorModeValue,
} from "@chakra-ui/react";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { CustomSelect } from "@/components/special/custom-select";
import { BackupsPanel } from "@/components/home/launcher-tools";
import { store } from "@/lib/store";
import {
  setAlwaysOnTop,
  getAlwaysOnTop,
  listBackups,
  restoreBackup,
  deleteBackups,
  openFolder,
  extractProgramIcon,
  pickBackgroundFile,
  saveLauncherIcon,
  getThumbnailCacheInfo,
  clearThumbnailCache,
  getArchiveTools,
  installArchiveBackend,
  setGlobalHotkeys,
  setHotkeySuspended,
  readMainLog,
  clearMainLog,
  openMainLogFolder,
  openMainLogFile,
  type BackupItem,
  type ArchiveToolsStatus,
  type GlobalHotkeyResult,
} from "@/lib/native-bridge";
import {
  loadPrefs,
  readPrefsSync,
  savePrefs,
  loadLaunchers,
  saveLaunchers,
  normalizeExt,
  normalizeIconRules,
  normalizeBackupFormat,
  normalizeRefreshInterval,
  LAUNCHER_PATHS_CHANGED,
  REFRESH_INTERVAL_OPTIONS,
  type FileOpenMode,
  type LauncherPrefs,
} from "@/lib/launchers";
import { clearThumbnailMemo } from "@/hooks/use-thumbnail";
import { RefreshCw, RotateCcw, Plus, X } from "lucide-react";

/**
 * 把一次 keydown 的主键（非修饰键）转成后端认的键名。
 * 用 e.code 而不是 e.key：不受键盘布局 / 输入法影响，字母数字位置固定。
 */
function hotkeyMainKeyFromEvent(e: KeyboardEvent): string | null {
  const code = e.code || "";
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  m = /^F([1-9]|1\d|2[0-4])$/.exec(code);
  if (m) return `F${Number(m[1])}`;
  const named: Record<string, string> = {
    Space: "Space",
    Tab: "Tab",
    Enter: "Enter",
    Escape: "Esc",
    Backspace: "Backspace",
    Delete: "Delete",
    Insert: "Insert",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowLeft: "Left",
    ArrowUp: "Up",
    ArrowRight: "Right",
    ArrowDown: "Down",
  };
  return named[code] ?? null;
}

/**
 * 把卡片数据里指向缩略图缓存的 icon 清掉，返回清了多少张。
 *
 * 为什么清理缓存后必须做这一步：
 * 刷新时会把 `/user-thumbs/xxx.png` 写进卡片的 `icon` 字段（落盘）。
 * 缩略图缓存目录被清空后，这些 URL 全部 404，而：
 *   - `useThumbnail` 看到 `item.icon` 有值就直接用，不再生成
 *   - `sync-engine.applyIcons` 只补「没有图标的」卡片
 * 于是卡片整片破图且刷新/重载都修不回来，只能手工逐张重定向。
 *
 * 清掉之后，这些卡下次进视口会重新生成缩略图并缓存，自动恢复。
 * ⚠️ 只清 `/user-thumbs/` 前缀的 —— 用户自己选的图标（/user-icons/）和
 *    exe 抽出来的图标不能动，那些文件不归这个缓存管。
 */
async function stripThumbnailUrlsFromLaunchers(): Promise<{
  ok: boolean;
  cleaned: number;
  message: string;
}> {
  try {
    const loaded = await loadLaunchers();
    if (!loaded.healthy) {
      // 保护模式：不写盘，别覆盖用户的坏文件
      return {
        ok: false,
        cleaned: 0,
        message:
          "程序列表.json 当前处于保护模式（文件损坏），卡片里的缩略图链接没有清理，界面可能继续显示破图",
      };
    }
    const data = loaded.data;
    let n = 0;
    const next = {
      ...data,
      pages: data.pages.map((p) => ({
        ...p,
        tabs: p.tabs.map((t) => ({
          ...t,
          items: t.items.map((it) => {
            if (it.icon && it.icon.startsWith("/user-thumbs/")) {
              n += 1;
              return { ...it, icon: undefined };
            }
            return it;
          }),
        })),
      })),
    };
    if (n > 0) {
      // ⚠️ 必须检查写盘结果：保存失败时卡片里的 /user-thumbs/ URL 还在，
      //    缓存文件已经被删 → 整片破图且 useThumbnail 不会再生成，
      //    以前这里不检查返回值，照样提示「已清理、会自动重建」。
      const saved = await saveLaunchers(next, { notifyHome: true });
      if (!saved.ok) {
        return {
          ok: false,
          cleaned: 0,
          message:
            `程序列表.json 写入失败（${saved.message || "原因未知"}），` +
            `${n} 张卡片里的缩略图链接没有清掉，这些卡片可能继续显示破图`,
        };
      }
    }
    return { ok: true, cleaned: n, message: "" };
  } catch (e) {
    return { ok: false, cleaned: 0, message: String(e) };
  }
}

export default function AdvancedPage() {
  const { t } = useTranslation();
  const toast = useDynamicIsland("settings");
  const titleColor = useColorModeValue("gray.800", "#ffffff");
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const dividerColor = useColorModeValue("gray.200", "#333333");
  /** 输入框 / 卡片边框配色（这个页面原来没有，新加的阈值输入框要用） */
  const inputBg = useColorModeValue("white", "#1a1a1a");
  const cardBorder = useColorModeValue("gray.200", "#333333");
  const hotkeyRowBg = useColorModeValue("gray.50", "whiteAlpha.50");
  // 警告 / 危险语义色：跟随深浅主题（以前写死浅粉/浅橙文字，浅色主题下几乎看不清）
  const amberText = useColorModeValue("#B45309", "#FFD9A0");
  const dangerText = useColorModeValue("#DC2626", "#FF9B9B");
  const dangerStrong = useColorModeValue("#B91C1C", "#FFD1D1");
  const dangerSoft = useColorModeValue("#B91C1C", "#FFB0B0");
  const dangerHoverColor = useColorModeValue("#991B1B", "#ffffff");

  // ── GPU 硬件加速（实验）：存 设置.json，重启程序后由 main.py 决定是否禁用 GPU ──
  const [gpuAccel, setGpuAccel] = useState<boolean>(() => {
    try {
      return localStorage.getItem("gpu-acceleration-enabled") === "true";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    void (async () => {
      try {
        const saved = await store.get<boolean>("gpu-acceleration-enabled");
        if (typeof saved === "boolean") {
          setGpuAccel(saved);
          try {
            localStorage.setItem("gpu-acceleration-enabled", String(saved));
          } catch {
            /* 忽略镜像写失败 */
          }
        }
      } catch {
        /* 读失败沿用镜像值 */
      }
    })();
  }, []);
  const handleToggleGpuAccel = async () => {
    const next = !gpuAccel;
    setGpuAccel(next);
    try {
      localStorage.setItem("gpu-acceleration-enabled", String(next));
    } catch {
      /* 忽略镜像写失败 */
    }
    try {
      await store.set("gpu-acceleration-enabled", next);
      await store.save();
    } catch (e) {
      console.warn("[GPU] 保存设置失败：", e);
    }
    toast({
      title: next ? "已开启 GPU 硬件加速（实验）" : "已关闭 GPU 硬件加速",
      description: next
        ? "重启程序后生效。若开启后黑屏 / 打不开程序：用记事本打开程序目录的 设置.json，把 \"gpu-acceleration-enabled\": true 改成 false 保存，再启动即可恢复。"
        : "重启程序后恢复为稳定的软件渲染模式。",
      status: next ? "warning" : "info",
      duration: next ? 8000 : 3500,
      isClosable: true,
    });
  };

  // ── 程序启动器设置（打开方式 / 添加时复制）──
  const [prefs, setPrefs] = useState<LauncherPrefs>(() => readPrefsSync());

  useEffect(() => {
    void (async () => setPrefs(await loadPrefs()))();
  }, []);

  const patchPrefs = (patch: Partial<LauncherPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    void savePrefs(next);
  };

  /* ---- 备份压缩：系统里能找到哪些压缩工具 ---- */
  const [archiveTools, setArchiveTools] = useState<ArchiveToolsStatus | null>(null);
  const [archiveStatusLoading, setArchiveStatusLoading] = useState(true);
  const [installingArchive, setInstallingArchive] = useState(false);

  const reloadArchiveTools = async () => {
    setArchiveStatusLoading(true);
    try {
      const r = await getArchiveTools();
      setArchiveTools(r.ok ? r : null);
    } finally {
      setArchiveStatusLoading(false);
    }
  };

  useEffect(() => {
    void reloadArchiveTools();
  }, []);

  const seven7zStatus = archiveTools?.formats.find((f) => f.format === "7z");
  const seven7zAvailable = seven7zStatus?.available === true;
  /** zip 走程序内置能力，永远可用；7z 取决于系统工具 / py7zr */
  const currentFormatAvailable = prefs.backupFormat !== "7z" || seven7zAvailable;
  const currentFormatDetail =
    prefs.backupFormat !== "7z"
      ? "zip 使用程序内置的压缩能力，不需要安装任何工具。"
      : `已找到 ${seven7zStatus?.label || "7z 压缩工具"}${
          seven7zStatus?.tool ? `（${seven7zStatus.tool}）` : ""
        }，7z 压缩可用。`;

  const handleInstallArchive = async () => {
    if (installingArchive) return;
    setInstallingArchive(true);
    try {
      const r = await installArchiveBackend();
      toast({
        title: r.ok ? "已安装 7z 后端" : "安装失败",
        description: r.message || (r.ok ? "现在可以选择 7z 格式了。" : "请检查网络或手动安装 7-Zip。"),
        status: r.ok ? "success" : "error",
        duration: r.ok ? 4200 : 8000,
        isClosable: true,
      });
      if (r.ok) await reloadArchiveTools();
    } finally {
      setInstallingArchive(false);
    }
  };

  /* ---- 导入数量阈值：用受控草稿，失焦才提交（边打字边存会把中间值写坏） ---- */
  const [bigWarnDraft, setBigWarnDraft] = useState(String(prefs.bigDirWarnThreshold));
  const [bigHardDraft, setBigHardDraft] = useState(String(prefs.bigDirHardThreshold));
  useEffect(() => {
    setBigWarnDraft(String(prefs.bigDirWarnThreshold));
    setBigHardDraft(String(prefs.bigDirHardThreshold));
  }, [prefs.bigDirWarnThreshold, prefs.bigDirHardThreshold]);

  /* ---- 图标管理：按后缀名绑定自定义图标 ---- */
  const [iconExtDraft, setIconExtDraft] = useState("");
  const [iconBusy, setIconBusy] = useState(false);

  /** 给某个后缀选一张图片当图标 */
  const handlePickIconForExt = async (ext: string) => {
    const clean = normalizeExt(ext);
    if (!clean) {
      toast({
        title: "后缀名不合法",
        description: "只能填字母和数字，例如 dll、txt、psd",
        status: "warning",
        duration: 3200,
        isClosable: true,
      });
      return;
    }
    setIconBusy(true);
    try {
      const picked = await pickBackgroundFile("image");
      if (!picked.ok) return;
      const saved = await saveLauncherIcon(picked.path);
      if (!saved.ok) {
        toast({
          title: "图标没能保存",
          description: saved.message || "复制图片失败",
          status: "error",
          duration: 3800,
          isClosable: true,
        });
        return;
      }
      const rules = normalizeIconRules([
        ...prefs.iconRules.filter((r) => r.ext !== clean),
        { ext: clean, icon: saved.url },
      ]);
      patchPrefs({ iconRules: rules });
      setIconExtDraft("");
      toast({
        title: "已添加图标规则",
        description: `以后 ${clean} 文件都用这张图（单张改过图标的卡片不受影响）`,
        status: "success",
        duration: 3400,
        isClosable: true,
      });
    } finally {
      setIconBusy(false);
    }
  };

  const handleRemoveIconRule = (ext: string) => {
    patchPrefs({ iconRules: prefs.iconRules.filter((r) => r.ext !== ext) });
  };

  /* ---- 缩略图缓存统计 ---- */
  const [thumbCache, setThumbCache] = useState<{ dir: string; count: number; bytes: number }>({
    dir: "",
    count: 0,
    bytes: 0,
  });
  useEffect(() => {
    void (async () => {
      const info = await getThumbnailCacheInfo();
      setThumbCache(info);
    })();
  }, []);

  /* ---- 删除 / 重定向备份面板 ---- */

  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [backupBusyId, setBackupBusyId] = useState("");
  /**
   * 删除备份的二次确认。
   *
   * 删除备份**不可恢复**，所以「删除选中」和「全部删除」都必须先确认。
   * scope 只影响文案（选中 N 份 / 全部 N 份），执行的是同一套删除逻辑。
   */
  const [deleteConfirm, setDeleteConfirm] = useState<{
    ids: string[];
    scope: "selected" | "all";
  } | null>(null);

  const reloadBackups = async () => {
    setBackupsLoading(true);
    try {
      const r = await listBackups();
      setBackups(r.items ?? []);
    } finally {
      setBackupsLoading(false);
    }
  };

  // 备份数量在设置页顶部先显示出来，用户不用点开面板才知道有没有东西
  useEffect(() => {
    void reloadBackups();
  }, []);

  const handleRestoreBackup = async (item: BackupItem) => {
    setBackupBusyId(item.id);
    try {
      const r = await restoreBackup(item.id);
      if (!r.ok) {
        toast({
          title: "还原失败",
          description: r.message,
          status: "error",
          duration: 4000,
          isClosable: true,
        });
        return;
      }
      await reloadBackups();
      // 路径可能已经重新可用：通知常驻首页重算失效卡片集合，避免还原后仍被描红/拦截
      window.dispatchEvent(new CustomEvent(LAUNCHER_PATHS_CHANGED));
      // 提示要分清两种来源，说反了会误导：
      //   delete   → 卡片已经删了，得重新添加
      //   redirect → 卡片还在，只是指向别的内容，还原出来要自己去改指向
      const hint =
        item.reason === "delete" || item.reason === "delete-page"
          ? item.reason === "delete-page"
            ? "原来的分页和卡片已经删掉了，需要在首页重新添加一次。"
            : "原来的卡片已经删掉了，需要在首页重新添加一次。"
          : "这张卡片还在（只是已指向别的内容），如果要用回这份旧副本，去卡片的 ⋮ → 重定向到它。";
      toast({
        title: "已还原到 library",
        description: `${item.name} → ${r.path}\n${hint}`,
        status: "success",
        duration: 6000,
        isClosable: true,
      });
    } finally {
      setBackupBusyId("");
    }
  };

  const handleDeleteBackups = async (ids: string[]) => {
    if (!ids.length) return;
    setBackupBusyId(ids[0]);
    try {
      const r = await deleteBackups(ids);
      await reloadBackups();
      toast({
        title: r.ok ? `已删除 ${r.removed.length} 份备份` : "部分备份没删掉",
        description: r.ok ? "这些备份无法再还原了" : r.message,
        status: r.ok ? "success" : "warning",
        duration: 3200,
        isClosable: true,
      });
    } finally {
      setBackupBusyId("");
    }
  };

  /* ---- 一键补全所有图标 ---- */

  const [iconFilling, setIconFilling] = useState(false);
  const [iconProgress, setIconProgress] = useState({ done: 0, total: 0 });

  /**
   * 给所有「没有大图标且指向 exe」的卡片补抽图标。
   *
   * 为什么慢：后端每次要起一个 PowerShell 抽 System.Drawing 图标（1~3 秒/张）。
   * 所以做成串行 + 进度提示，中途失败不影响已经补好的。
   */
  const handleFillIcons = async () => {
    if (iconFilling) return;
    setIconFilling(true);
    setIconProgress({ done: 0, total: 0 });
    try {
      const loaded = await loadLaunchers();
      // 保护模式：文件坏了就别碰。saveLaunchers 内部也会拦，但这里提前拦住
      // 可以连"抽几百张图标白跑几分钟"都省掉。
      if (!loaded.healthy) {
        toast({
          title: "程序列表.json 已损坏，暂不能写回",
          description:
            (loaded.problem || "文件读不出来") +
            (loaded.quarantinePath ? `（原文件已备份到 ${loaded.quarantinePath}）` : "") +
            "。请先修复或移走该文件再重启程序。",
          status: "warning",
          duration: 6000,
          isClosable: true,
        });
        return;
      }
      const data = loaded.data;
      const targets: Array<{ pageId: string; tabId: string; itemId: string; path: string }> = [];
      for (const p of data.pages) {
        for (const t of p.tabs) {
          for (const it of t.items) {
            if (!it.icon && /\.exe$/i.test(it.path)) {
              targets.push({ pageId: p.id, tabId: t.id, itemId: it.id, path: it.path });
            }
          }
        }
      }

      if (!targets.length) {
        toast({
          title: "没有需要补图标的卡片",
          description: "所有指向 exe 的卡片都已经有图标了（或者一张都没有）。",
          status: "info",
          duration: 3600,
          isClosable: true,
        });
        return;
      }

      setIconProgress({ done: 0, total: targets.length });
      let filled = 0;
      const icons = new Map<string, string>();
      for (let i = 0; i < targets.length; i += 1) {
        const t = targets[i];
        const r = await extractProgramIcon(t.path);
        if (r.ok && r.url) {
          icons.set(t.itemId, r.url);
          filled += 1;
        }
        setIconProgress({ done: i + 1, total: targets.length });
      }

      if (!icons.size) {
        toast({
          title: "一个图标都没抽出来",
          description: "这些 exe 可能没有内置图标资源（Go / Rust 单文件程序很常见）。",
          status: "warning",
          duration: 5000,
          isClosable: true,
        });
        return;
      }

      // 图标抽完一次性落盘：每抽一张就写一次 JSON 会拖慢十倍
      //
      // ⚠️⚠️ 必须**重新读一遍**再按 itemId 局部合并，不能拿几分钟前那份快照
      //    整份重建写回去。
      //
      //    抽图标是串行的、每张 1~3 秒，几百张就是几分钟。这期间用户完全可能
      //    回首页收藏几张、改名、删卡、拖拽排序 —— 那些都经 HomePage.persist
      //    正常落盘了。如果这里用旧的 `data` 重建整份文档再 saveLaunchers，
      //    这几分钟内**所有编辑都会被静默回滚**，而提示还写着
      //    「已补全 N 个图标 · 已经写进 程序列表.json」，用户压根不知道丢了东西。
      //    （这和 HomePage 里为刷新/导入修的那类问题是同一个，只是换了个入口。）
      const fresh = await loadLaunchers();
      if (!fresh.healthy) {
        toast({
          title: "图标已抽出，但列表文件现在读不出来",
          description:
            "为避免覆盖你的数据，这次没有写盘。请修复 程序列表.json 后重试。",
          status: "warning",
          duration: 6000,
          isClosable: true,
        });
        return;
      }
      // 只把「图标」这一个字段按 itemId 打补丁到最新数据上，其余字段一律保留用户的
      const next: typeof fresh.data = {
        ...fresh.data,
        pages: fresh.data.pages.map((p) => ({
          ...p,
          tabs: p.tabs.map((tab) => ({
            ...tab,
            items: tab.items.map((it) => {
              const url = icons.get(it.id);
              // 用户在这期间自己换过图标（iconLocked）就不覆盖
              if (!url || it.iconLocked) return it;
              return { ...it, icon: url };
            }),
          })),
        })),
      };
      const saved = await saveLaunchers(next, { notifyHome: true });
      toast({
        title: `已补全 ${filled} 个图标`,
        description: saved.ok
          ? "已经写进 程序列表.json，回首页就能看到（你在等待期间的其它改动也保留着）"
          : saved.message || "文件没写进去，图标只在本次运行有效",
        status: saved.ok ? "success" : "warning",
        duration: 4200,
        isClosable: true,
      });
    } finally {
      setIconFilling(false);
      setIconProgress({ done: 0, total: 0 });
    }
  };

  /** 当前有多少张卡需要补图标（用来决定按钮要不要灰掉） */
  const [iconNeedCount, setIconNeedCount] = useState(0);
  useEffect(() => {
    void (async () => {
      const loaded = await loadLaunchers();
      const data = loaded.data;
      let n = 0;
      for (const p of data.pages) {
        for (const t of p.tabs) {
          for (const it of t.items) {
            if (!it.icon && /\.exe$/i.test(it.path)) n += 1;
          }
        }
      }
      setIconNeedCount(n);
    })();
  }, []);

  // ── 主窗口置顶 ──
  const [alwaysOnTop, setAlwaysOnTopState] = useState(false);
  // 操作进行中：短暂禁用开关，避免连点产生并发请求/连弹同一条提示
  const [ontopBusy, setOntopBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const saved = await store.get<boolean>("zerayui_always_on_top");
      const want = saved ?? localStorage.getItem("zerayui_always_on_top") === "true";
      // 以**后端真实置顶状态**为准：设置失败就回读真实位，
      // 避免「开关显示关、窗口其实置顶」或反之。
      const applied = await setAlwaysOnTop(want);
      const real = applied.ok ? applied.enabled : await getAlwaysOnTop();
      setAlwaysOnTopState(real);
      if (real !== want) {
        localStorage.setItem("zerayui_always_on_top", String(real));
        try {
          await store.set("zerayui_always_on_top", real);
          await store.save();
        } catch {
          /* 忽略 */
        }
      }
    })();
  }, []);

  const handleAlwaysOnTopToggle = async () => {
    if (ontopBusy) return;
    const next = !alwaysOnTop;
    setOntopBusy(true); // 乐观更新前先锁一下，防止连点
    setAlwaysOnTopState(next);
    try {
      const r = await setAlwaysOnTop(next);
      if (!r.ok) {
        // 失败：回滚到后端报告的**真实**状态（不是简单取反，
        // 否则后端状态若与界面不同步会越滚越乱）
        setAlwaysOnTopState(r.enabled);
        toast({
          title: "置顶失败",
          description: r.message || "当前环境不支持窗口置顶",
          status: "error",
          duration: 3000,
          isClosable: true,
        });
        return;
      }
      // 成功：以真实状态为准写持久化（取消置顶成功时 enabled 就是 false）
      setAlwaysOnTopState(r.enabled);
      localStorage.setItem("zerayui_always_on_top", String(r.enabled));
      // 明确回一条提示：这个开关只影响「主窗口是否置顶」，
      // 不会让灵动岛凭空出现（灵动岛要等有提示/音乐/下载进度才弹）。
      toast({
        title: r.enabled ? "已置顶" : "已取消置顶",
        description: r.enabled
          ? "主窗口已置顶，切换到其他程序时不会被遮挡。灵动岛在有提示或音乐播放时才会弹出。"
          : "主窗口已恢复普通层级。",
        status: "success",
        duration: 2600,
        isClosable: true,
      });
      try {
        await store.set("zerayui_always_on_top", r.enabled);
        await store.save();
      } catch {
        /* 忽略 */
      }
    } finally {
      // 短暂禁用后恢复：按钮不会被永久锁死，下次点击仍然会真正重试
      window.setTimeout(() => setOntopBusy(false), 500);
    }
  };

  // ── 全局热键管理（只控制「唤出 / 隐藏主窗口」；可绑定多个组合键）──
  const [hotkeyCombos, setHotkeyCombos] = useState<string[]>([]);
  const [hotkeyResults, setHotkeyResults] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [hotkeySupported, setHotkeySupported] = useState(true);
  const [hotkeyBusy, setHotkeyBusy] = useState(false);
  const [hotkeyRecording, setHotkeyRecording] = useState(false);
  // 运行日志面板
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logText, setLogText] = useState("");
  const [logLoading, setLogLoading] = useState(false);
  const [logBusy, setLogBusy] = useState(false);

  const refreshMainLog = async () => {
    setLogLoading(true);
    try {
      const r = await readMainLog(400);
      if (r.ok) {
        setLogText(r.text);
      } else {
        setLogText("");
        toast({
          title: "读取日志失败",
          description: r.message || "无法读取 main.log",
          status: "error",
          duration: 3600,
          isClosable: true,
        });
      }
    } finally {
      setLogLoading(false);
    }
  };

  const handleClearMainLog = async () => {
    if (logBusy) return;
    setLogBusy(true);
    try {
      const r = await clearMainLog();
      toast({
        title: r.ok ? "日志已清空" : "清空日志失败",
        description: r.ok ? "后续运行记录会继续写入 main.log" : r.message || "请稍后重试",
        status: r.ok ? "success" : "error",
        duration: 2800,
        isClosable: true,
      });
      if (logModalOpen) await refreshMainLog();
    } finally {
      setLogBusy(false);
    }
  };

  const applyHotkeysResult = (combos: string[], results: GlobalHotkeyResult[]) => {
    setHotkeyCombos(combos);
    const map: Record<string, { ok: boolean; message: string }> = {};
    for (const item of results) {
      if (item && typeof item.combo === "string") {
        map[item.combo] = { ok: !!item.ok, message: item.message || "" };
      }
    }
    setHotkeyResults(map);
  };

  // 打开高级页时：读已保存的组合键并让后端重新注册，顺便刷新每个组合的占用状态
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let saved: string[] = [];
      try {
        const s = await store.get<string[]>("zerayui_global_hotkeys");
        if (Array.isArray(s)) {
          saved = s.filter((x): x is string => typeof x === "string" && !!x.trim());
        }
      } catch {
        /* 读不到就用 localStorage 镜像 */
      }
      if (!saved.length) {
        try {
          const raw = localStorage.getItem("zerayui_global_hotkeys");
          const parsed = raw ? JSON.parse(raw) : null;
          if (Array.isArray(parsed)) {
            saved = parsed.filter((x): x is string => typeof x === "string" && !!x.trim());
          }
        } catch {
          /* 忽略镜像损坏 */
        }
      }
      if (cancelled) return;
      setHotkeyCombos(saved);
      const r = await setGlobalHotkeys(saved);
      if (cancelled) return;
      if (!r.supported) {
        setHotkeySupported(false);
        return;
      }
      setHotkeySupported(true);
      applyHotkeysResult(r.combos.length ? r.combos : saved, r.results);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyGlobalHotkeys = async (nextList: string[]) => {
    setHotkeyBusy(true);
    try {
      const r = await setGlobalHotkeys(nextList);
      if (!r.supported) {
        setHotkeySupported(false);
        toast({
          title: "当前环境不支持全局热键",
          description: r.message || "只能在 Windows 桌面版里使用",
          status: "warning",
          duration: 3000,
          isClosable: true,
        });
        return;
      }
      setHotkeySupported(true);
      const finalCombos = r.combos.length === nextList.length ? r.combos : nextList;
      applyHotkeysResult(finalCombos, r.results);
      if (!r.ok) {
        toast({
          title: "全局热键设置失败",
          description: r.message || "请稍后重试",
          status: "error",
          duration: 3200,
          isClosable: true,
        });
      }
      // 存到 设置.json（store）并同步 localStorage 镜像
      try {
        await store.set("zerayui_global_hotkeys", finalCombos);
        await store.save();
      } catch {
        /* 与页面上其它设置一致：写盘失败不挡住当前生效 */
      }
      try {
        localStorage.setItem("zerayui_global_hotkeys", JSON.stringify(finalCombos));
      } catch {
        /* 忽略 */
      }
    } finally {
      setHotkeyBusy(false);
    }
  };

  // 录制期间临时挂起后端全局热键（独立 effect 只随布尔状态变化触发一次，cleanup 必恢复）：
  // 否则已绑定的组合键会被 Win32 RegisterHotKey 截获成 WM_HOTKEY 直接隐藏主窗口
  useEffect(() => {
    if (!hotkeyRecording) return;
    void setHotkeySuspended(true);
    return () => {
      void setHotkeySuspended(false);
    };
  }, [hotkeyRecording]);

  // 录制组合键：只监听一次按键（最多 3 个键，至少一个修饰键 + 一个主键）
  useEffect(() => {
    if (!hotkeyRecording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // 只按着修饰键时先等待主键，不结束录制
      const modCodes = [
        "ControlLeft",
        "ControlRight",
        "AltLeft",
        "AltRight",
        "ShiftLeft",
        "ShiftRight",
        "MetaLeft",
        "MetaRight",
        "OSLeft",
        "OSRight",
      ];
      if (modCodes.includes(e.code) || ["Control", "Alt", "Shift", "Meta", "OS"].includes(e.key)) {
        return;
      }
      const mods: string[] = [];
      if (e.ctrlKey) mods.push("Ctrl");
      if (e.altKey) mods.push("Alt");
      if (e.shiftKey) mods.push("Shift");
      if (e.metaKey) mods.push("Win");
      if (e.code === "Escape" && mods.length === 0) {
        setHotkeyRecording(false);
        return;
      }
      const main = hotkeyMainKeyFromEvent(e);
      if (!main) {
        toast({
          title: "不支持这个按键",
          description: "主键支持字母、数字、F1~F24 和方向键 / 空格 / Tab 等常用键",
          status: "warning",
          duration: 2800,
          isClosable: true,
        });
        return;
      }
      if (mods.length === 0) {
        toast({
          title: "需要至少一个修饰键",
          description: "例如 Ctrl+Alt+Z；最多 3 个键的组合",
          status: "warning",
          duration: 2800,
          isClosable: true,
        });
        return;
      }
      if (mods.length + 1 > 3) {
        toast({
          title: "最多支持 3 个键的组合",
          description: "含修饰键最多 3 个，例如 Ctrl+Shift+Z",
          status: "warning",
          duration: 2800,
          isClosable: true,
        });
        return;
      }
      const combo = [...mods, main].join("+");
      setHotkeyRecording(false);
      if (hotkeyCombos.includes(combo)) {
        toast({
          title: "这个组合键已经绑定过了",
          description: combo,
          status: "warning",
          duration: 2600,
          isClosable: true,
        });
        return;
      }
      if (hotkeyBusy) return;
      void applyGlobalHotkeys([...hotkeyCombos, combo]);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotkeyRecording, hotkeyCombos, hotkeyBusy]);

  // 离开本页时取消正在录制的状态，避免还在拦截按键
  useEffect(() => {
    return () => setHotkeyRecording(false);
  }, []);

  return (
    <Box>
      <Text fontSize="lg" fontWeight="bold" mb={6} color={titleColor}>
        {t("settings.advanced.label", "高级")}
      </Text>

      {/* ── GPU 硬件加速（实验）── */}
      <Box mb={4}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          性能（实验）
        </Text>
        <LiquidGlassCard px={4} py={4} boxShadow="sm">
          <VStack align="stretch" spacing={2.5}>
            <HStack justify="space-between" align="flex-start" spacing={4}>
              <Box flex={1}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  GPU 硬件加速（实验）
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                  默认关闭（软件渲染最稳定）。开启后让界面使用显卡渲染，滚动、视频和模糊效果会更流畅；
                  但部分显卡驱动可能导致闪屏、黑屏甚至打不开程序，因此标为实验功能，修改后需重启程序生效。
                </Text>
              </Box>
              <ThemeSwitch size="md" isChecked={gpuAccel} onChange={() => void handleToggleGpuAccel()} />
            </HStack>
            <Box
              px={3}
              py={2}
              borderRadius="lg"
              bg="rgba(255,184,77,0.12)"
              border="1px solid rgba(255,184,77,0.38)"
            >
              <Text fontSize="xs" color={amberText} lineHeight="tall">
                如果开启后程序打不开或一直黑屏：用记事本打开程序目录的 <b>设置.json</b>，找到{" "}
                <b>"gpu-acceleration-enabled": true</b>，把 true 改成 false 保存，再重新启动即可恢复。
              </Text>
            </Box>
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* 程序启动器 */}
      <LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={5}>
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                打开非程序文件的方式
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                首页里勾了「这不是可启动程序」的图片 / 视频 / 文档，点开时走这里选的方式。
                「程序内置查看器」只对已经复制进程序目录（library/）的文件有效。
              </Text>
            </Box>
            <CustomSelect
              value={prefs.fileOpenMode}
              onChange={(v) =>
                patchPrefs({
                  fileOpenMode: (v === "internal" ? "internal" : "system") as FileOpenMode,
                })
              }
              options={[
                { value: "system", label: "系统默认程序" },
                { value: "internal", label: "程序内置查看器" },
              ]}
              width="168px"
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                添加时复制到程序目录
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                开启后，新添加的程序 / 文件会复制一份到 程序根\library\，卡片指向副本：
                原文件可以删，整个文件夹拷到别的电脑也能用。快捷方式（.lnk）会先展开成
                它真正指向的程序，再复制那个程序。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={prefs.copyOnAdd}
              onChange={() => patchPrefs({ copyOnAdd: !prefs.copyOnAdd })}
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* ── 自动刷新 ──
              用户要求：默认 5 分钟刷新一次，可以改成「从不刷新」（纯手动）。 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                目录自动刷新间隔
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                绑定了源目录的分页，会按这个间隔去对比目录现状：目录里多了图片就补一张图片卡片，
                多了子目录就补一张文件夹卡片。选「从不刷新」就只在点分页右上角「刷新」按钮时同步。
              </Text>
              {prefs.refreshIntervalMin === 0 && (
                <Text fontSize="xs" color="rgba(255,184,77,0.9)" mt={1}>
                  当前为手动模式：不会自动刷新，需要你自己点分页右上角的刷新按钮。
                </Text>
              )}
            </Box>
            <CustomSelect
              value={String(prefs.refreshIntervalMin)}
              onChange={(v) =>
                patchPrefs({ refreshIntervalMin: normalizeRefreshInterval(Number(v)) })
              }
              options={REFRESH_INTERVAL_OPTIONS.map((o) => ({
                value: String(o.value),
                label: o.label,
              }))}
              width="176px"
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* ── 导入数量保护阈值 ──
              目录套目录（10 个 × 每个几百个）是真实场景，必须能提醒用户。 */}
          <VStack align="stretch" spacing={3}>
            <Box>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                导入目录时的卡片数量提醒
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                导入目录前会先扫描并告诉你「会生成多少张卡片」。超过下面的数量会给出警告，
                避免一下子加进上万个卡片把界面拖慢。
              </Text>
            </Box>
            <HStack spacing={6} pl={0}>
              <HStack spacing={2}>
                <Text fontSize="xs" color={subLabelColor} minW="76px">
                  黄色警告
                </Text>
                <Input
                  size="xs"
                  w="82px"
                  type="number"
                  min={10}
                  max={5000}
                  value={bigWarnDraft}
                  onChange={(e) => setBigWarnDraft(e.target.value)}
                  onBlur={() => {
                    // ⚠️ 空输入不能当成 0 处理：Number("") === 0，
                    // 而 0 经 Math.max(10, 0) 会变成 10 —— 用户只是清空准备重输，
                    // 结果阈值被悄悄写成 10（之后导 11 张就弹黄警告，很莫名其妙）。
                    // 空值 / 非数字 → 回退到当前保存值，不写入。
                    const raw = bigWarnDraft.trim();
                    const n = Number(raw);
                    if (!raw || !Number.isFinite(n)) {
                      setBigWarnDraft(String(prefs.bigDirWarnThreshold));
                      return;
                    }
                    const safe = Math.min(5000, Math.max(10, Math.round(n)));
                    setBigWarnDraft(String(safe));
                    patchPrefs({ bigDirWarnThreshold: safe });
                  }}
                  bg={inputBg}
                  borderColor={cardBorder}
                  color={labelColor}
                  borderRadius="lg"
                />
                <Text fontSize="xs" color={subLabelColor}>
                  张
                </Text>
              </HStack>
              <HStack spacing={2}>
                <Text fontSize="xs" color={subLabelColor} minW="76px">
                  红色警告
                </Text>
                <Input
                  size="xs"
                  w="82px"
                  type="number"
                  min={50}
                  max={20000}
                  value={bigHardDraft}
                  onChange={(e) => setBigHardDraft(e.target.value)}
                  onBlur={() => {
                    // 同黄色阈值：空输入不能落成 0 再被夹到最小值
                    const raw = bigHardDraft.trim();
                    const n = Number(raw);
                    if (!raw || !Number.isFinite(n)) {
                      setBigHardDraft(String(prefs.bigDirHardThreshold));
                      return;
                    }
                    const safe = Math.min(20000, Math.max(50, Math.round(n)));
                    setBigHardDraft(String(safe));
                    patchPrefs({ bigDirHardThreshold: safe });
                  }}
                  bg={inputBg}
                  borderColor={cardBorder}
                  color={labelColor}
                  borderRadius="lg"
                />
                <Text fontSize="xs" color={subLabelColor}>
                  张（超过需二次确认）
                </Text>
              </HStack>
            </HStack>
          </VStack>

          <Divider borderColor={dividerColor} />

          {/* 卡片密度：按大分页各自判断（A 页 300 张变紧凑，B 页 3 张不变） */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                卡片超过多少张时自动变紧凑
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                每个大分页
                <Text as="span" fontWeight="semibold" color={labelColor}>
                  各自判断
                </Text>
                ：A 分页里总共超过这个数就切成紧凑，B 分页没超过就不变。
                现在是 {prefs.compactThreshold} 张。
              </Text>
            </Box>
            <HStack spacing={2} flexShrink={0}>
              <Input
                type="number"
                size="sm"
                w="86px"
                h="30px"
                value={prefs.compactThreshold}
                min={10}
                max={2000}
                borderRadius="10px"
                textAlign="center"
                data-compact-threshold-input="1"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n > 0) {
                    // 输入过程中不夹紧（否则打 "1" 就被顶成 10，很难打）。
                    // ⚠️ 同时**自动打开自动紧凑开关**：用户特意来改这个数字，
                    // 说明他就是想用这个功能；只改数字而开关还关着，等于白改（实测踩过）。
                    patchPrefs({ compactThreshold: n, autoCompact: true });
                  }
                }}
                onBlur={(e) => {
                  // 失焦时收敛到合法区间。
                  // ⚠️ 空值/非数字**不能**写成默认值：用户清空输入框是准备重输，
                  // 这时把 350 悄悄改成 100（并写盘）属于静默篡改用户设置。
                  // 同页面的「黄色/红色警告」两个输入框就是这么处理的，这里必须一致。
                  const raw = e.target.value.trim();
                  const n = Number(raw);
                  if (!raw || !Number.isFinite(n) || n <= 0) {
                    // 回退到当前已保存的值，不写入
                    return;
                  }
                  patchPrefs({ compactThreshold: Math.min(2000, Math.max(10, Math.round(n))) });
                }}
              />
              <ThemeSwitch
                size="md"
                isChecked={prefs.autoCompact}
                onChange={() => patchPrefs({ autoCompact: !prefs.autoCompact })}
                // 自动化测试用：页面上开关很多，按文字祖先找会点错（踩过）
                data-auto-compact-switch="1"
              />
            </HStack>
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* 一键补图标 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                一键补全所有图标
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                给所有「指向 exe 但没有图标」的卡片补抽程序图标。
                每张约 1~3 秒（要起 PowerShell），卡片多时请耐心等。
                {iconNeedCount > 0 ? ` 当前有 ${iconNeedCount} 张需要补。` : " 目前都齐了。"}
              </Text>
            </Box>
            <Button
              size="sm"
              h="30px"
              px={3.5}
              borderRadius="full"
              flexShrink={0}
              leftIcon={
                iconFilling ? <Spinner size="xs" /> : <RefreshCw size={13} />
              }
              bg="rgba(var(--z-accent-rgb), 0.20)"
              color="var(--z-text)"
              border="1px solid var(--z-accent-border)"
              fontSize="12px"
              fontWeight="normal"
              _hover={{ bg: "rgba(var(--z-accent-rgb), 0.34)" }}
              isDisabled={iconFilling}
              onClick={() => void handleFillIcons()}
            >
              {iconFilling
                ? `补图中 ${iconProgress.done}/${iconProgress.total}`
                : "开始补"}
            </Button>
          </HStack>
        </VStack>
      </LiquidGlassCard>

      {/* 删除 / 重定向备份 */}
      <LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={5}>
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                删除 / 重定向时自动备份
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                开启后，删掉或重定向「复制进程序目录」的卡片时，程序内部的原文件会先移到
                程序根\backups\（不是真删），之后可以在这里还原。
                「复制目录」进来的卡片会连整个项目目录一起备份，不会只剩一个入口 exe。
                关掉的话就是直接删除，删了就找不回来了。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={prefs.autoBackup}
              onChange={() => patchPrefs({ autoBackup: !prefs.autoBackup })}
            />
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* ── 备份压缩 ──
              用户要求：开启后每次备份都按指定格式（zip / 7z）压缩，
              程序先在系统里找 7-Zip / Bandizip，找不到就明确提示并给出安装按钮。 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                备份压缩
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                开启后，每次备份会先按下面选的格式打包，压缩成功才删除 library 里的原副本。
                适合硬盘空间紧张的时候；关掉就是原来的「直接移动到 backups/」，同盘瞬间完成。
                大目录（几 GB 的游戏）压缩要等一会儿，期间界面可能看起来没反应。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={prefs.backupCompress}
              onChange={() => patchPrefs({ backupCompress: !prefs.backupCompress })}
            />
          </HStack>

          {prefs.backupCompress && (
            <>
              <HStack justify="space-between" align="flex-start" spacing={4}>
                <Box flex={1}>
                  <Text fontSize="sm" color={labelColor} fontWeight="medium">
                    压缩格式
                  </Text>
                  <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                    7z 压缩率更高；zip 用程序内置能力，不需要装任何东西。
                  </Text>
                </Box>
                <CustomSelect
                  value={prefs.backupFormat}
                  onChange={(v) =>
                    patchPrefs({ backupFormat: normalizeBackupFormat(v) })
                  }
                  options={[
                    { value: "zip", label: "zip（内置，免安装）" },
                    {
                      value: "7z",
                      label: seven7zAvailable
                        ? `7z（${seven7zStatus?.label || "已找到工具"}）`
                        : "7z（需要压缩工具）",
                    },
                  ]}
                  width="210px"
                />
              </HStack>

              <Box
                px={3}
                py={2.5}
                borderRadius="10px"
                bg={
                  currentFormatAvailable
                    ? "rgba(56,161,105,0.14)"
                    : "rgba(255,184,77,0.12)"
                }
                border="1px solid"
                borderColor={
                  currentFormatAvailable
                    ? "rgba(56,161,105,0.32)"
                    : "rgba(255,184,77,0.35)"
                }
              >
                <HStack spacing={2} align="flex-start">
                  <Box flex={1} minW={0}>
                    <Text fontSize="xs" color={labelColor} lineHeight="tall">
                      {archiveStatusLoading
                        ? "正在检测系统里的压缩工具…"
                        : currentFormatAvailable
                          ? currentFormatDetail
                          : "没有找到可用的压缩工具：系统里没有 7-Zip / Bandizip，也没有安装第三方库 py7zr。可以点右边的按钮自动安装。"
                      }
                    </Text>
                    {!archiveStatusLoading && !currentFormatAvailable && (
                      <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                        安装完如果还是提示不可用，可以手动装 7-Zip 或 Bandizip，程序会自动识别它们。
                      </Text>
                    )}
                  </Box>
                  {!archiveStatusLoading && !currentFormatAvailable && (
                    <Button
                      size="sm"
                      h="30px"
                      px={3}
                      flexShrink={0}
                      borderRadius="full"
                      leftIcon={
                        installingArchive ? <Spinner size="xs" /> : <Plus size={13} />
                      }
                      bg="rgba(255,184,77,0.20)"
                      color={amberText}
                      border="1px solid rgba(255,184,77,0.45)"
                      fontSize="12px"
                      fontWeight="normal"
                      _hover={{ bg: "rgba(255,184,77,0.32)" }}
                      isDisabled={installingArchive}
                      onClick={() => void handleInstallArchive()}
                    >
                      {installingArchive ? "安装中…" : "安装第三方库"}
                    </Button>
                  )}
                </HStack>
              </Box>
            </>
          )}

          <Divider borderColor={dividerColor} />

          <HStack justify="space-between" align="center" spacing={4}>
            <Box flex={1}>
              <HStack spacing={2}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  备份
                </Text>
                <Badge
                  fontSize="0.6rem"
                  bg="rgba(var(--z-accent-rgb), 0.18)"
                  color="var(--z-accent)"
                  variant="subtle"
                  px={2}
                  py={0.5}
                  borderRadius="full"
                >
                  {backups.length} 份
                </Badge>
              </HStack>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                每份备份的名字就是时间。可以点右边的文件夹图标直接打开看里面是什么，再决定删不删。
              </Text>
            </Box>
            <HStack spacing={2} flexShrink={0}>
              <Button
                size="sm"
                h="30px"
                px={3.5}
                borderRadius="full"
                leftIcon={<RotateCcw size={13} />}
                bg="var(--z-field-bg)"
                color={labelColor}
                border="1px solid var(--z-field-border)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "var(--z-field-bg-hover)" }}
                onClick={() => {
                  void reloadBackups();
                  setBackupsOpen(true);
                }}
              >
                管理备份
              </Button>
            </HStack>
          </HStack>
        </VStack>
      </LiquidGlassCard>

      {/* ── 图标管理：按后缀名绑定自定义图标 ──
          用户要求：「在设置里面增加一个设置叫做图标管理，在里面可以添加后缀名，
          比如说.dll 最后呢选一个图片，这样以后添加 dll 文件的时候直接用用户的，
          如果用户没有添加，就用系统默认的。」 */}
      <LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={4}>
          <Box>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              图标管理（按后缀名）
            </Text>
            <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
              给某一类文件指定统一的图标。比如给 <b>dll</b> 配一张图，以后新加的 dll 卡片
              用的就是你的图；没配的后缀仍然用系统默认图标（dll 是齿轮、txt 是文档图标，
              和资源管理器里一致）。
            </Text>
            <Text fontSize="xs" color="var(--z-accent)" mt={1} lineHeight="tall">
              注意：如果你在卡片上单独改过某一 张卡的图标，那张卡不会受影响，刷新也不会覆盖。
            </Text>
          </Box>

          {/* 已配置的规则 */}
          {prefs.iconRules.length === 0 ? (
            <Box
              border="1px dashed var(--z-field-border)"
              borderRadius="12px"
              px={4}
              py={4}
              textAlign="center"
            >
              <Text fontSize="xs" color={subLabelColor}>
                还没有配置任何后缀。所有文件都用系统默认图标。
              </Text>
            </Box>
          ) : (
            <VStack align="stretch" spacing={2} data-icon-rules="1">
              {prefs.iconRules.map((rule) => {
                return (
                  <HStack
                    key={rule.ext}
                    px={3}
                    py={2}
                    borderRadius="10px"
                    bg="var(--z-field-bg)"
                    border="1px solid var(--z-field-border)"
                    spacing={3}
                  >
                    <Box
                      w="26px"
                      h="26px"
                      borderRadius="7px"
                      overflow="hidden"
                      bg="var(--z-field-bg)"
                      flexShrink={0}
                      display="grid"
                      placeItems="center"
                    >
                      <img
                        src={rule.icon}
                        alt={rule.ext}
                        style={{ width: "22px", height: "22px", objectFit: "contain" }}
                      />
                    </Box>
                    <Text fontSize="13px" color={labelColor} fontWeight="medium" minW="70px">
                      {rule.ext}
                    </Text>
                    <Text fontSize="11px" color={subLabelColor} flex={1} noOfLines={1}>
                      {rule.icon}
                    </Text>
                    <Button
                      size="xs"
                      h="24px"
                      px={2.5}
                      borderRadius="full"
                      variant="ghost"
                      color={dangerText}
                      leftIcon={<X size={11} />}
                      _hover={{ bg: "rgba(255,90,90,0.18)", color: dangerHoverColor }}
                      onClick={() => handleRemoveIconRule(rule.ext)}
                    >
                      移除
                    </Button>
                  </HStack>
                );
              })}
            </VStack>
          )}

          {/* 新增一条规则 */}
          <HStack spacing={2}>
            <Input
              size="sm"
              w="110px"
              placeholder="如 dll"
              value={iconExtDraft}
              onChange={(e) => setIconExtDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && iconExtDraft.trim()) {
                  void handlePickIconForExt(iconExtDraft);
                }
              }}
              bg={inputBg}
              borderColor={cardBorder}
              color={labelColor}
              borderRadius="lg"
            />
            <Button
              size="sm"
              h="32px"
              px={3.5}
              borderRadius="full"
              leftIcon={<Plus size={13} />}
              bg="rgba(var(--z-accent-rgb), 0.24)"
              color={labelColor}
              border="1px solid var(--z-accent-border)"
              fontSize="12px"
              fontWeight="normal"
              isLoading={iconBusy}
              _hover={{ bg: "rgba(var(--z-accent-rgb), 0.38)" }}
              onClick={() => void handlePickIconForExt(iconExtDraft)}
              data-icon-rule-add="1"
            >
              选图片并添加
            </Button>
            <Text fontSize="xs" color={subLabelColor}>
              填后缀名（不用点），然后选一张图片
            </Text>
          </HStack>

          <Divider borderColor={dividerColor} />

          {/* 缩略图缓存 */}
          <HStack justify="space-between" align="flex-start" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                缩略图缓存
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                图片预览、视频首帧、dll 齿轮图标这些都缓存在 <b>程序根\thumbnails\</b>。
                删掉不影响功能，下次用到会自动重新生成。
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={1} data-thumb-cache="1">
                当前占用：{thumbCache.count} 张 / {Math.round(thumbCache.bytes / 1024)} KB
              </Text>
            </Box>
            <HStack spacing={2} flexShrink={0}>
              <Button
                size="sm"
                h="30px"
                px={3}
                borderRadius="full"
                bg="var(--z-field-bg)"
                color={labelColor}
                border="1px solid var(--z-field-border)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "var(--z-field-bg-hover)" }}
                onClick={() => {
                  void (async () => {
                    const info = await getThumbnailCacheInfo();
                    setThumbCache(info);
                  })();
                }}
              >
                刷新统计
              </Button>
              <Button
                size="sm"
                h="30px"
                px={3}
                borderRadius="full"
                bg="rgba(255,120,120,0.16)"
                color={dangerStrong}
                border="1px solid rgba(255,140,140,0.34)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "rgba(255,90,90,0.24)" }}
                onClick={() => {
                  void (async () => {
                    const r = await clearThumbnailCache();
                    if (r.ok) {
                      // ⚠️ 三步都要做，只清磁盘会留下大量破图：
                      //   1) 清磁盘缓存（上面 clearThumbnailCache 已做）
                      //   2) 清前端内存缓存 —— 不清的话 <img> 还指向已删的文件
                      //   3) 把卡片数据里存的 /user-thumbs/ URL 清掉
                      //      否则 useThumbnail 看到 item.icon 有值就不会重新生成，
                      //      sync-engine 的「只补没图标的」逻辑也跳过它们。
                      //      结果是卡片整片破图且永远不自愈（实测过）。
                      clearThumbnailMemo();
                      const strip = await stripThumbnailUrlsFromLaunchers();
                      if (!strip.ok) {
                        toast({
                          title: "缓存已清理，但卡片图标没清掉",
                          description:
                            `删掉 ${r.removed} 张，释放 ${Math.round(r.freed / 1024)} KB。` +
                            strip.message,
                          status: "warning",
                          duration: 6000,
                          isClosable: true,
                        });
                      } else {
                        toast({
                          title: "缩略图缓存已清理",
                          description:
                            `删掉 ${r.removed} 张，释放 ${Math.round(r.freed / 1024)} KB` +
                            (strip.cleaned > 0
                              ? `。${strip.cleaned} 张卡片的图标会在下次显示时自动重建`
                              : ""),
                          status: "success",
                          duration: 3600,
                          isClosable: true,
                        });
                      }
                      setThumbCache({ dir: "", count: 0, bytes: 0 });
                    } else {
                      toast({
                        title: "清理失败",
                        description: r.message || "未知原因",
                        status: "error",
                        duration: 3600,
                        isClosable: true,
                      });
                    }
                  })();
                }}
              >
                清理缓存
              </Button>
            </HStack>
          </HStack>
        </VStack>
      </LiquidGlassCard>

      {/* 主窗口置顶 */}
      <LiquidGlassCard mb={4} px={4} py={3} boxShadow="sm">
        <HStack justify="space-between">
          <Box flex={1}>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              主窗口置顶
            </Text>
            <Text fontSize="xs" color={subLabelColor} mt={0.5}>
              开启后主窗口始终显示在其他程序之上，切到别的软件时灵动岛也不会被遮挡。
              注意：这不会让灵动岛凭空出现——它要在有提示、播放音乐或下载时才弹出。
            </Text>
          </Box>
          <ThemeSwitch
            size="md"
            isChecked={alwaysOnTop}
            isDisabled={ontopBusy}
            onChange={() => void handleAlwaysOnTopToggle()}
          />
        </HStack>
      </LiquidGlassCard>

      {/* 全局热键管理（唤出 / 隐藏主窗口） */}
      <LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={4}>
          <Box>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              全局热键管理
            </Text>
            <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
              自定义「唤出 / 隐藏主窗口」的全局组合键：程序在后台或别的窗口里也能直接按。
              每个组合最多 3 个键（含修饰键，例如 Ctrl+Alt+Z、Ctrl+Shift+F8），至少要有一个修饰键。
              支持同时绑定多个组合键，防止某个组合被其它软件吞掉；一般只推荐绑定 1 个，作为备用再多绑 1~3 个即可。
            </Text>
          </Box>

          <Divider borderColor={dividerColor} />

          {!hotkeySupported && (
            <Text fontSize="xs" color="orange.400">
              当前环境不支持全局热键（仅 Windows 桌面版可用）。
            </Text>
          )}

          {hotkeyCombos.length === 0 ? (
            <Text fontSize="xs" color={subLabelColor}>
              还没有绑定任何全局热键。
            </Text>
          ) : (
            <VStack align="stretch" spacing={2}>
              {hotkeyCombos.map((combo) => {
                const st = hotkeyResults[combo];
                const failed = !!st && st.ok === false;
                return (
                  <HStack
                    key={combo}
                    justify="space-between"
                    spacing={3}
                    px={3}
                    py={2}
                    borderRadius="10px"
                    bg={hotkeyRowBg}
                    border="1px solid"
                    borderColor={dividerColor}
                  >
                    <HStack spacing={3} flex={1} minW={0}>
                      <Box
                        px={2.5}
                        py={1}
                        borderRadius="8px"
                        bg="rgba(var(--z-accent-rgb), 0.16)"
                        border="1px solid var(--z-accent-border)"
                        fontFamily="mono"
                        fontSize="xs"
                        fontWeight="semibold"
                        color={labelColor}
                        whiteSpace="nowrap"
                      >
                        {combo}
                      </Box>
                      <Text
                        fontSize="xs"
                        color={!hotkeySupported ? subLabelColor : failed ? "red.400" : "green.400"}
                        fontWeight="medium"
                        isTruncated
                        title={failed ? st?.message : undefined}
                      >
                        {!hotkeySupported
                          ? "当前环境不支持"
                          : failed
                            ? st?.message || "注册失败"
                            : st
                              ? "已生效"
                              : "待注册"}
                      </Text>
                    </HStack>
                    <Button
                      size="xs"
                      variant="ghost"
                      h="26px"
                      px={2}
                      borderRadius="full"
                      color={subLabelColor}
                      _hover={{ bg: "rgba(255,100,100,0.16)", color: "red.300" }}
                      isDisabled={hotkeyBusy || !hotkeySupported}
                      onClick={() => {
                        void applyGlobalHotkeys(hotkeyCombos.filter((c) => c !== combo));
                      }}
                      aria-label={`删除 ${combo}`}
                    >
                      <X size={13} />
                    </Button>
                  </HStack>
                );
              })}
            </VStack>
          )}

          <HStack spacing={2} flexWrap="wrap">
            <Button
              size="sm"
              h="32px"
              px={4}
              borderRadius="full"
              bg="rgba(var(--z-accent-rgb), 0.20)"
              color="var(--z-text)"
              border="1px solid var(--z-accent-border)"
              fontSize="12px"
              fontWeight="normal"
              _hover={{ bg: "rgba(var(--z-accent-rgb), 0.34)" }}
              isDisabled={!hotkeySupported || hotkeyBusy}
              onClick={() => setHotkeyRecording((v) => !v)}
            >
              {hotkeyRecording ? "请按下组合键…（Esc 取消）" : "添加组合键"}
            </Button>
            {hotkeyCombos.length > 0 && (
              <>
                <Button
                  size="sm"
                  h="32px"
                  px={3}
                  borderRadius="full"
                  variant="ghost"
                  fontSize="12px"
                  color={subLabelColor}
                  _hover={{ bg: "rgba(var(--z-accent-rgb), 0.14)", color: labelColor }}
                  isDisabled={!hotkeySupported || hotkeyBusy}
                  onClick={() => void applyGlobalHotkeys(hotkeyCombos)}
                >
                  重新注册
                </Button>
                <Button
                  size="sm"
                  h="32px"
                  px={3}
                  borderRadius="full"
                  variant="ghost"
                  fontSize="12px"
                  color={subLabelColor}
                  _hover={{ bg: "rgba(255,100,100,0.14)", color: "red.300" }}
                  isDisabled={!hotkeySupported || hotkeyBusy}
                  onClick={() => void applyGlobalHotkeys([])}
                >
                  清空
                </Button>
              </>
            )}
          </HStack>

          {hotkeyRecording && (
            <Text fontSize="xs" color="var(--z-text-sub)" lineHeight="tall">
              正在录制：请直接按下组合键（按住修饰键再按一个主键，最多 3 个键）。按 Esc 取消。
              例如：Ctrl + Alt + Z、Ctrl + Shift + F8。
            </Text>
          )}
        </VStack>
      </LiquidGlassCard>

      {/* ============ 运行日志面板 ============ */}
      <Box mt={5}>
        <LiquidGlassCard px={4} py={4} boxShadow="sm">
          <VStack spacing={3} align="stretch">
            <HStack justify="space-between" flexWrap="wrap" spacing={2}>
              <Box>
                <Text fontSize="sm" fontWeight="semibold" color={labelColor}>
                  运行日志（排查问题用）
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={1}>
                  后端与前端关键操作记录在同一文件 main.log（超过 1MB 自动滚动保留最近内容）。遇到问题时可以查看或清掉旧日志复现。
                </Text>
              </Box>
            </HStack>
            <HStack spacing={2} flexWrap="wrap">
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                bg="rgba(var(--z-accent-rgb), 0.20)"
                color="var(--z-text)"
                border="1px solid var(--z-accent-border)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "rgba(var(--z-accent-rgb), 0.34)" }}
                onClick={() => {
                  setLogModalOpen(true);
                  void refreshMainLog();
                }}
              >
                一键查看日志
              </Button>
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                variant="outline"
                borderColor={cardBorder}
                color={labelColor}
                fontSize="12px"
                fontWeight="normal"
                isLoading={logBusy}
                onClick={() => void handleClearMainLog()}
              >
                一键清除日志
              </Button>
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                variant="ghost"
                fontSize="12px"
                fontWeight="normal"
                color={subLabelColor}
                onClick={() => {
                  void openMainLogFolder().then((r) => {
                    if (!r.ok) toast({ title: "打开失败", description: r.message, status: "error", duration: 3200, isClosable: true });
                  });
                }}
              >
                打开文件所在位置
              </Button>
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                variant="ghost"
                fontSize="12px"
                fontWeight="normal"
                color={subLabelColor}
                onClick={() => {
                  void openMainLogFile().then((r) => {
                    if (!r.ok) toast({ title: "打开失败", description: r.message, status: "error", duration: 3200, isClosable: true });
                  });
                }}
              >
                用记事本打开
              </Button>
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* 日志查看弹窗 */}
      <Modal isOpen={logModalOpen} onClose={() => setLogModalOpen(false)} isCentered size="3xl">
        <ModalOverlay bg="var(--z-overlay)" backdropFilter="var(--z-backdrop)" />
        <ModalContent bg="var(--z-panel-bg)" border="1px solid var(--z-panel-border)" borderRadius="20px" color={labelColor} mx={4}>
          <ModalHeader fontSize="15px">main.log 最新日志（末尾 400 行）</ModalHeader>
          <ModalCloseButton color={subLabelColor} />
          <ModalBody pb={2}>
            <Box
              as="pre"
              maxH="58vh"
              overflow="auto"
              px={3}
              py={2.5}
              borderRadius="md"
              border="1px solid"
              borderColor={cardBorder}
              bg="rgba(0,0,0,0.28)"
              fontSize="11px"
              lineHeight="1.55"
              whiteSpace="pre-wrap"
              wordBreak="break-all"
              userSelect="text"
            >
              {logLoading ? "正在读取日志…" : logText || "（暂无日志）"}
            </Box>
          </ModalBody>
          <ModalFooter gap={2}>
            <Button size="sm" variant="outline" borderColor={cardBorder} color={labelColor} isLoading={logLoading} onClick={() => void refreshMainLog()}>
              刷新
            </Button>
            <Button size="sm" variant="ghost" color={subLabelColor} onClick={() => setLogModalOpen(false)}>
              关闭
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* ============ 备份面板 ============ */}
      <BackupsPanel
        isOpen={backupsOpen}
        items={backups}
        loading={backupsLoading}
        busyId={backupBusyId}
        onClose={() => setBackupsOpen(false)}
        onOpenDir={(item) => {
          void openFolder(item.dir).then((r) => {
            if (!r.ok) {
              toast({
                title: "打不开文件夹",
                description: r.message || item.dir,
                status: "error",
                duration: 3600,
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
          });
        }}
        onRestore={(item) => void handleRestoreBackup(item)}
        onDelete={(ids) => setDeleteConfirm({ ids, scope: "selected" })}
        onDeleteAll={(ids) => setDeleteConfirm({ ids, scope: "all" })}
      />

      {/* 删备份的二次确认：删除不可逆，「删除选中」也必须先确认 */}
      <Modal
        isOpen={deleteConfirm !== null}
        onClose={() => setDeleteConfirm(null)}
        isCentered
        size="sm"
      >
        <ModalOverlay bg="var(--z-overlay)" backdropFilter="var(--z-backdrop)" />
        <ModalContent
          bg="var(--z-panel-bg)"
          border="1px solid var(--z-panel-border)"
          borderRadius="20px"
          color="var(--z-text)"
          backdropFilter="var(--z-backdrop)"
          mx={4}
        >
          <ModalHeader fontSize="15px">
            {deleteConfirm?.scope === "all"
              ? `把 ${deleteConfirm?.ids.length ?? 0} 份备份全删掉？`
              : `删除选中的 ${deleteConfirm?.ids.length ?? 0} 份备份？`}
          </ModalHeader>
          <ModalCloseButton color="var(--z-text-sub)" borderRadius="full" />
          <ModalBody pb={2}>
            <Text fontSize="12.5px" color="var(--z-text-sub)" lineHeight="tall">
              这些备份里的文件会被彻底删除，
              <Text as="span" color={dangerSoft} fontWeight="semibold">
                删了就找不回来
              </Text>
              。如果只是想清理磁盘，建议先点「管理备份」逐个打开看看再删。
            </Text>
          </ModalBody>
          <ModalFooter pt={3}>
            <Button
              size="sm"
              variant="ghost"
              mr={2}
              color="var(--z-text-sub)"
              _hover={{ bg: "var(--z-field-bg-hover)", color: "var(--z-text)" }}
              onClick={() => setDeleteConfirm(null)}
            >
              取消
            </Button>
            <Button
              size="sm"
              px={5}
              borderRadius="full"
              bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
              color="#fff"
              _hover={{ filter: "brightness(1.08)" }}
              onClick={() => {
                const ids = deleteConfirm?.ids ?? [];
                setDeleteConfirm(null);
                void handleDeleteBackups(ids);
              }}
            >
              {deleteConfirm?.scope === "all" ? "全部删除" : "删除选中"}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </Box>
  );
}
