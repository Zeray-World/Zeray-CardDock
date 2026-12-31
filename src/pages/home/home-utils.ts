// 从 src/pages/HomePage.tsx 拆分：首页纯工具函数、常量与数据辅助逻辑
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
import {
  describeSync,
  hasSyncChanges,
  refreshTab,
  rememberDeletions,
  type SyncStats,
} from "@/lib/sync-engine";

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
export function splitEmojiBlock(text: string): { main: string; emoji: string } {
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
export const GREETING_STORE_KEY = "zerayui_custom_greeting";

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
export const LAUNCH_DEDUPE_MS = 1000;

/** 「复制目录 → 整个目录」建出来的卡片带 isDir 标记，点一下 = 在资源管理器里打开 */
export function isDirectoryItem(item: LauncherItem): boolean {
  return item.kind === "file" && item.isDir === true;
}

/** 按 owner 取卡片（owner 过期返回 null） */
export function getItemAtSafe(data: LauncherData, owner: ItemOwner): LauncherItem | null {
  const page = data.pages.find((p) => p.id === owner.pageId);
  const tab = page?.tabs.find((t) => t.id === owner.tabId);
  return tab?.items[owner.index] ?? null;
}

/** 取某个小分页里的卡片数组（找不到给空数组） */
export function getTabItemsSafe(
  data: LauncherData,
  ref: { pageId: string; tabId: string; index?: number }
): LauncherItem[] {
  const page = data.pages.find((p) => p.id === ref.pageId);
  const tab = page?.tabs.find((t) => t.id === ref.tabId);
  return tab?.items ?? [];
}

/** 整体替换某个小分页里的卡片数组，返回新数据 */
export function replaceTabItems(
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
export function topLibraryDirOf(path: string): string | null {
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
export function libraryUnitOf(item: LauncherItem): string | null {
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
export function isLibraryUnitUsedByOthers(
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
export function planLibraryRemoval(data: LauncherData, item: LauncherItem): string | null {
  if (!isLibraryPath(item.path)) return null;
  const unit = libraryUnitOf(item);
  if (unit && !isLibraryUnitUsedByOthers(data, unit, item.id)) return unit;
  if (!isLibraryUnitUsedByOthers(data, item.path, item.id)) return item.path;
  return null;
}

/** 当前设置下备份该用的压缩格式（没开压缩 = none，直接移动） */
export function backupArchiveOf(prefs: LauncherPrefs): "none" | "zip" | "7z" {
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
export function rememberTabDeletion(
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
