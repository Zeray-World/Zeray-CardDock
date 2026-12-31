// 从 src/lib/launchers.ts 拆分：原始数据清洗与版本迁移
import { extras, launchKey, type Extra } from "../studio/model";
import { HOME_PAGE_ID, LauncherData, LauncherItem, LauncherItemOrigin, LauncherPage, LauncherTab, SortDirection, TabSort, TabSortMode, TabSource, TabSourceMode, createDefaultTab, createHomePage, createId } from "./launcher-types";
import { normalizeStoredPath } from "./launcher-data";

export function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

/** 老数据里 `icon` 可能是内置图标（preset:xxx 或裸 key），那种其实是角标 */
export function looksLikePresetIcon(v: string): boolean {
  if (!v) return false;
  if (v.startsWith("preset:")) return true;
  // 裸 key：不含分隔符、不含扩展名，形如 grid / tool / film
  return !v.includes("/") && !v.includes("\\") && !v.includes(".");
}

/**
 * 大图标里也是「内置图标」的几个 key —— 它们本来就是**大图标**，不是角标。
 *
 * ⚠️ 为什么需要这个白名单（踩过的真 Bug）：
 * `normalizeItem` 会把 `preset:xxx` 当成"老数据 v1 遗留的角标"搬到 badge、
 * 把 icon 清空。但 v2 之后 `preset:folder` 是**新建文件夹卡时主动写入的大图标**
 * （见 itemFromDirEntry / makeFolderCard）。不排除它的话：
 *   建好一张文件夹卡 → 重启 → normalizeItem 把它搬去 badge、icon 变空
 *   → 卡片从「文件夹图标」退化成「首字母色块 + 小角标」
 *   → 而且 useThumbnail / applyIcons 对 isDir 都跳过，刷新永远修不回来
 *   → 下一次 persist 还会把这个降级写回用户的 程序列表.json
 *
 * 所以这里的语义是：**只有"确定是角标型"的 key 才搬**，其余保留为大图标。
 * 新增"作为大图标使用"的 preset 时，记得往这个集合里加。
 */
export const PRESET_KEYS_USED_AS_BIG_ICON = new Set(["folder", "layers", "browser", "grid","work","code","game","music"]);

/** 这个大图标是不是「本来就该放在大图标位置的内置图标」 */
export function isPresetKeyUsedAsBigIcon(icon: string): boolean {
  const key = icon.startsWith("preset:") ? icon.slice("preset:".length) : icon;
  return PRESET_KEYS_USED_AS_BIG_ICON.has(key);
}

/** 把来路不明的数字收敛成合法值（JSON 里手写成字符串也认） */
export function asNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/** 把来路不明的布尔收敛成合法值（这个 JSON 是给人看的，手写 "true" 也认） */
export function asBool(v: unknown): boolean | undefined {
  if (v === true || v === "true") return true;
  if (v === false || v === "false") return false;
  return undefined;
}

export const ORIGINS: LauncherItemOrigin[] = ["manual", "import", "refresh"];

export function asOrigin(v: unknown): LauncherItemOrigin | undefined {
  const s = asString(v);
  return ORIGINS.includes(s as LauncherItemOrigin) ? (s as LauncherItemOrigin) : undefined;
}

/** 把一个来路不明的 item 收敛成合法结构；不合法返回 null（直接丢弃） */
export function normalizeItem(raw: unknown): LauncherItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const path = asString(o.path).trim();
  if (!path) return null; // 没有路径的条目启动不了，留着只会变成坏卡片
  const name = asString(o.name).trim() || path.split(/[\\/]/).pop() || "未命名";
  const kind = o.kind === "file" ? "file" : "program";

  let icon = asString(o.icon) || undefined;
  let badge = asString(o.badge) || undefined;
  // 老数据（v1）只有一个 icon 字段：里面若是内置图标，那它本该是角标，
  // 大图标留空 → 显示首字母色块 / 从 exe 抽出来的图标。
  //
  // ⚠️ 但 v2 起有些 preset 是**主动当大图标**用的（目录卡的 preset:folder），
  //    不能一起搬走，否则重启后文件夹卡全变首字母块（细节见上面的白名单注释）。
  if (!badge && icon && looksLikePresetIcon(icon) && !isPresetKeyUsedAsBigIcon(icon)) {
    badge = icon;
    icon = undefined;
  }

  // 顺手把已经被历史版本降级的目录卡修回来：
  // badge 是 preset:folder 且没有 icon 的目录卡，说明是旧逻辑搬错的，
  // 在这里恢复成大图标（幂等，修一次之后就不会再触发）。
  const isDirCard = o.isDir === true || o.isDir === "true";
  if (isDirCard && !icon && badge && isPresetKeyUsedAsBigIcon(badge)) {
    icon = badge;
    badge = undefined;
  }

  return {
    ...extras(o),
    id: asString(o.id) || createId("item"),
    name,
    path,
    kind,
    copied: o.copied === true,
    originalPath: asString(o.originalPath) || undefined,
    icon,
    badge,
    // 收藏是布尔标记，手改成 "true" 字符串也认（这个 JSON 是给人看的）
    favorite: o.favorite === true || o.favorite === "true" ? true : undefined,
    args: asString(o.args).trim() || undefined,
    workDir: asString(o.workDir).trim() || undefined,
    admin: o.admin === true || o.admin === "true" ? true : undefined,
    isDir: o.isDir === true || o.isDir === "true" ? true : undefined,
    // 副本根目录：只对「复制目录 + 选了入口」的卡片有意义，老卡片没有就是 undefined
    containerPath: asString(o.containerPath).trim() || undefined,
    // ---- 目录同步相关（全部可选，老数据没有就是 undefined）----
    addedAt: asNumber(o.addedAt),
    size: asNumber(o.size),
    origin: asOrigin(o.origin),
    iconLocked: asBool(o.iconLocked),
  };
}

export const SOURCE_MODES: TabSourceMode[] = ["files", "folders", "recursive", "single"];

/** 收敛「分页绑定的源目录」；不合法返回 undefined（= 纯手动分页） */
export function normalizeTabSource(raw: unknown): TabSource | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const dir = asString(o.dir).trim();
  if (!dir) return undefined; // 没有目录的 source 没有意义
  const modeRaw = asString(o.mode);
  const mode: TabSourceMode = SOURCE_MODES.includes(modeRaw as TabSourceMode)
    ? (modeRaw as TabSourceMode)
    : "files";
  const ignoredRaw = Array.isArray(o.ignored) ? o.ignored : [];
  const ignored = ignoredRaw
    .filter((v): v is string => typeof v === "string" && !!v.trim())
    .map((v) => normalizeStoredPath(v));
  return {
    dir,
    mode,
    ignored: ignored.length ? ignored : undefined,
    lastSyncAt: asNumber(o.lastSyncAt),
    autoRefresh: asBool(o.autoRefresh),
  };
}

export const SORT_MODES: TabSortMode[] = ["default", "name", "size", "type"];

/** 收敛排序设置；不合法返回 undefined（= 用默认排序） */
export function normalizeTabSort(raw: unknown): TabSort | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const modeRaw = asString(o.mode);
  const mode = SORT_MODES.includes(modeRaw as TabSortMode)
    ? (modeRaw as TabSortMode)
    : "default";
  if (mode === "default") return undefined; // 默认排序不必存，省得 JSON 变脏
  const direction: SortDirection = o.direction === "desc" ? "desc" : "asc";
  return { mode, direction };
}

export function normalizeTab(raw: unknown, fallbackName = "未命名分页"): LauncherTab | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const itemsRaw = Array.isArray(o.items) ? o.items : [];
  const items = itemsRaw.map(normalizeItem).filter((i): i is LauncherItem => i !== null);
  return {
    id: asString(o.id) || createId("tab"),
    name: asString(o.name).trim() || fallbackName,
    icon: asString(o.icon) || "preset:grid",
    items,
    source: normalizeTabSource(o.source),
    sort: normalizeTabSort(o.sort),
  };
}

export function normalizePage(raw: unknown): LauncherPage | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const tabsRaw = Array.isArray(o.tabs) ? o.tabs : [];
  let tabs = tabsRaw.map((t) => normalizeTab(t)).filter((t): t is LauncherTab => t !== null);
  if (!tabs.length) tabs = [createDefaultTab()];
  return {
    id: asString(o.id) || createId("page"),
    name: asString(o.name).trim() || "未命名大分页",
    icon: asString(o.icon) || "preset:grid",
    tabs,
  };
}

/**
 * v1（只有一层 pages[].items）→ v2（pages[].tabs[].items）。
 *
 * 迁移策略：老的每个分页变成**主页下的一个小分页（标签）**，
 * 因为它们在旧界面里本来就是主页顶部那排标签 —— 位置、名字、条目都不变，
 * 用户升级后看到的还是原来那排标签，只是多了「可以再建大分页」。
 */
export function migrateV1(o: Record<string, unknown>): LauncherData {
  const pagesRaw = Array.isArray(o.pages) ? o.pages : [];
  const tabs: LauncherTab[] = [];
  for (const p of pagesRaw) {
    if (!p || typeof p !== "object") continue;
    const po = p as Record<string, unknown>;
    const t = normalizeTab(
      {
        id: asString(po.id),
        name: asString(po.name),
        icon: asString(po.icon),
        items: po.items,
      },
      "未命名分页"
    );
    if (t) tabs.push({ ...t, id: t.id || createId("tab") });
  }
  const home = createHomePage();
  const finalTabs = tabs.length ? tabs : home.tabs;
  const lastTab = asString(o.lastPageId);
  return {
    version: 2,
    pages: [{ ...home, tabs: finalTabs }],
    lastPageId: HOME_PAGE_ID,
    lastTabId: finalTabs.some((t) => t.id === lastTab) ? lastTab : finalTabs[0].id,
  };
}

/**
 * 收敛任意输入成合法数据。
 * 保证：至少有一个大分页；主页一定存在；每个大分页至少有一个小分页；
 * lastPageId / lastTabId 一定指向存在的东西。
 */
export function normalizeLauncherData(raw: unknown): LauncherData {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pagesRaw = Array.isArray(o.pages) ? o.pages : [];

  const looksV2 = pagesRaw.some((p) => p && typeof p === "object" && Array.isArray((p as Record<string, unknown>).tabs));
  const isLegacy = !looksV2 && pagesRaw.some((p) => p && typeof p === "object" && Array.isArray((p as Record<string, unknown>).items));
  if (isLegacy) return migrateV1(o);

  let pages = pagesRaw.map(normalizePage).filter((p): p is LauncherPage => p !== null);
  if (!pages.length) pages = [createHomePage()];

  // 主页必须存在（手改 JSON 删掉了就补回来，否则「主页」导航项没有内容）
  if (!pages.some((p) => p.id === HOME_PAGE_ID)) {
    pages = [createHomePage(), ...pages];
  } else {
    // 主页固定在第一位
    const home = pages.find((p) => p.id === HOME_PAGE_ID)!;
    pages = [home, ...pages.filter((p) => p.id !== HOME_PAGE_ID)];
  }

  // 极端脏数据：手改 JSON 复制出两个同 id 大分页 → 导航项 key 冲突
  const seen = new Set<string>();
  pages = pages.map((p) => {
    if (seen.has(p.id)) return { ...p, id: createId("page") };
    seen.add(p.id);
    return p;
  });

  const lastPage = pages.find((p) => p.id === asString(o.lastPageId)) ?? pages[0];
  const lastTabRaw = asString(o.lastTabId);
  const lastTab = lastPage.tabs.find((t) => t.id === lastTabRaw) ?? lastPage.tabs[0];

  return {
    version: 2,
    pages,
    lastPageId: lastPage.id,
    lastTabId: lastTab.id,
  };
}
