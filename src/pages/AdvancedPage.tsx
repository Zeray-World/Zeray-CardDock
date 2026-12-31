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
import { BackupManageSection } from "./advanced/backup-manage-section";
import { RunLogSection } from "./advanced/run-log-section";
import { WindowHotkeySection } from "./advanced/window-hotkey-section";
import { IconRulesSection } from "./advanced/icon-rules-section";
import { BackupCompressSection } from "./advanced/backup-compress-section";
import { LauncherPrefsSection } from "./advanced/launcher-prefs-section";
import { GpuAccelSection } from "./advanced/gpu-accel-section";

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
      const reconnect=!!item.cards?.length && window.confirm("同步恢复 "+item.cards.length+" 张关联卡片？已有的新配置会保留。选择取消则只还原文件。");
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
      let hint="已保留文件。旧备份可从工作台 → 收藏库 → 关联库内文件重新建卡。";
      if(reconnect&&r.rel){
        const result=await (window as any).studioRestore?.(item.cards,item.restoreRel,r.rel)
        hint=result?.ok?"已恢复关联卡片。":"文件已恢复，卡片未写入，请使用工作台重新关联。"
      }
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
      <GpuAccelSection
  amberText={amberText}
  gpuAccel={gpuAccel}
  handleToggleGpuAccel={handleToggleGpuAccel}
  labelColor={labelColor}
  subLabelColor={subLabelColor}
/>

      {/* 程序启动器 */}
      <LauncherPrefsSection
  bigHardDraft={bigHardDraft}
  bigWarnDraft={bigWarnDraft}
  cardBorder={cardBorder}
  dividerColor={dividerColor}
  handleFillIcons={handleFillIcons}
  iconFilling={iconFilling}
  iconNeedCount={iconNeedCount}
  iconProgress={iconProgress}
  inputBg={inputBg}
  labelColor={labelColor}
  patchPrefs={patchPrefs}
  prefs={prefs}
  setBigHardDraft={setBigHardDraft}
  setBigWarnDraft={setBigWarnDraft}
  subLabelColor={subLabelColor}
/>

      {/* 删除 / 重定向备份 */}
      <BackupCompressSection
  amberText={amberText}
  archiveStatusLoading={archiveStatusLoading}
  backups={backups}
  currentFormatAvailable={currentFormatAvailable}
  currentFormatDetail={currentFormatDetail}
  dividerColor={dividerColor}
  handleInstallArchive={handleInstallArchive}
  installingArchive={installingArchive}
  labelColor={labelColor}
  patchPrefs={patchPrefs}
  prefs={prefs}
  reloadBackups={reloadBackups}
  setBackupsOpen={setBackupsOpen}
  seven7zAvailable={seven7zAvailable}
  seven7zStatus={seven7zStatus}
  subLabelColor={subLabelColor}
/>

      {/* ── 图标管理：按后缀名绑定自定义图标 ──
          用户要求：「在设置里面增加一个设置叫做图标管理，在里面可以添加后缀名，
          比如说.dll 最后呢选一个图片，这样以后添加 dll 文件的时候直接用用户的，
          如果用户没有添加，就用系统默认的。」 */}
      <IconRulesSection
  cardBorder={cardBorder}
  dangerHoverColor={dangerHoverColor}
  dangerStrong={dangerStrong}
  dangerText={dangerText}
  dividerColor={dividerColor}
  handlePickIconForExt={handlePickIconForExt}
  handleRemoveIconRule={handleRemoveIconRule}
  iconBusy={iconBusy}
  iconExtDraft={iconExtDraft}
  inputBg={inputBg}
  labelColor={labelColor}
  prefs={prefs}
  setIconExtDraft={setIconExtDraft}
  setThumbCache={setThumbCache}
  stripThumbnailUrlsFromLaunchers={stripThumbnailUrlsFromLaunchers}
  subLabelColor={subLabelColor}
  thumbCache={thumbCache}
  toast={toast}
/>

      {/* 主窗口置顶 */}
      <WindowHotkeySection
  alwaysOnTop={alwaysOnTop}
  applyGlobalHotkeys={applyGlobalHotkeys}
  dividerColor={dividerColor}
  handleAlwaysOnTopToggle={handleAlwaysOnTopToggle}
  hotkeyBusy={hotkeyBusy}
  hotkeyCombos={hotkeyCombos}
  hotkeyRecording={hotkeyRecording}
  hotkeyResults={hotkeyResults}
  hotkeyRowBg={hotkeyRowBg}
  hotkeySupported={hotkeySupported}
  labelColor={labelColor}
  ontopBusy={ontopBusy}
  setHotkeyRecording={setHotkeyRecording}
  subLabelColor={subLabelColor}
/>

      {/* ============ 运行日志面板 ============ */}
      <RunLogSection
  cardBorder={cardBorder}
  handleClearMainLog={handleClearMainLog}
  labelColor={labelColor}
  logBusy={logBusy}
  logLoading={logLoading}
  logModalOpen={logModalOpen}
  logText={logText}
  refreshMainLog={refreshMainLog}
  setLogModalOpen={setLogModalOpen}
  subLabelColor={subLabelColor}
  toast={toast}
/>

      {/* ============ 备份面板 ============ */}
      <BackupManageSection
  backupBusyId={backupBusyId}
  backups={backups}
  backupsLoading={backupsLoading}
  backupsOpen={backupsOpen}
  dangerSoft={dangerSoft}
  deleteConfirm={deleteConfirm}
  handleDeleteBackups={handleDeleteBackups}
  handleRestoreBackup={handleRestoreBackup}
  setBackupsOpen={setBackupsOpen}
  setDeleteConfirm={setDeleteConfirm}
  toast={toast}
/>
    </Box>
  );
}
