// 从 src/lib/launchers.ts 拆分：卡片/分页操作、收藏最近、排序与文件项转换
import { extras, launchKey, type Extra } from "../studio/model";
import { DEFAULT_SORT, FavoriteEntry, FileOpenMode, ItemOwner, LauncherData, LauncherItem, LauncherItemOrigin, LauncherPage, LauncherPrefs, RecentEntry, SortDirection, TabSort, TabSortMode, TabSource, TabSourceMode, createId } from "./launcher-types";
import { isLibraryPath, normalizeStoredPath } from "./launcher-data";

/**
 * 这个路径是不是 Windows 快捷方式（.lnk）。
 *
 * ⚠️ 语义已变更（务必看完）：以前这个函数的唯一用途是「快捷方式不能复制」。
 *    现在快捷方式**可以复制**了 —— 后端会先把它展开成真正指向的文件，
 *    再把那个文件复制进 library（见 main.py copy_program_to_library）。
 *    本函数现在只用于「界面文案要说得更具体一点」这类判断：
 *      · 复制开关的说明文案要提到「会先展开快捷方式」；
 *      · 卡片上要不要显示「→ 真实目标」。
 *
 * ⭐ 另外：**启动**时不再依赖前端区分 lnk 与否 —— 后端 launch_program
 *    对任何 .lnk 都会先展开再启动（用户明确要求：「拷进来一份快捷方式，
 *    启动的时候不要用快捷方式的路径，而是把它展开、找到真正代表的路径，
 *    然后再启动那个」）。所以卡片里存 .lnk 路径是安全的，也是首选
 *    （原程序换位置时用户重新指一下 lnk 就行，比改卡片路径直观）。
 */
export function isShortcutPath(path: string): boolean {
  return /\.lnk$/i.test(path.trim());
}

/**
 * 这个文件是不是「可执行程序」（点一下应该直接启动的那种）。
 *
 * 和 `viewerKindOf` 的分工：
 *   viewerKindOf → 「内置查看器能不能直接渲染」（图片/视频/音频）
 *   本函数       → 「能不能当程序启动」（exe/lnk/bat/cmd/msc/com…）
 * 两者都不命中的（zip、psd、blend、pdf、模型文件…）就是纯资源文件，
 * 交给系统默认程序打开。
 */
export function isExecutablePath(path: string): boolean {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  return [
    "exe", "lnk", "bat", "cmd", "msc", "com", "scr", "ps1", "vbs", "vbe",
    "js", "jse", "wsf", "wsh", "msi", "cpl", "appref-ms",
  ].includes(ext);
}

/**
 * 资源文件给人看的「是什么」（用于「你选的是资源文件」这类提示）。
 * 认不出来就返回扩展名大写，例如 "PSD 文件"；没有扩展名返回「文件」。
 */
export function describeResourceKind(path: string): string {
  const ext = (path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "").toUpperCase();
  const viewer = viewerKindOf(path);
  if (viewer === "image") return "图片";
  if (viewer === "video") return "视频";
  if (viewer === "audio") return "音频";
  return ext ? `${ext} 文件` : "文件";
}

/** 图片 / 视频等可被内置查看器直接渲染的扩展名 */
export function viewerKindOf(path: string): "image" | "video" | "audio" | null {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "ico"].includes(ext)) {
    return "image";
  }
  if (["mp4", "webm", "mkv", "mov", "m4v", "avi"].includes(ext)) return "video";
  if (["mp3", "wav", "flac", "m4a", "ogg", "aac"].includes(ext)) return "audio";
  return null;
}

/** 打开方式的中文名（提示文案里用） */
export function fileOpenModeLabel(mode: FileOpenMode): string {
  return mode === "internal" ? "程序内置查看器" : "系统默认程序";
}

/** 全库找一张卡片的位置（找不到返回 null） */
export function findItemOwner(data: LauncherData, itemId: string): ItemOwner | null {
  for (const p of data.pages) {
    for (const t of p.tabs) {
      const index = t.items.findIndex((it) => it.id === itemId);
      if (index >= 0) return { pageId: p.id, tabId: t.id, index };
    }
  }
  return null;
}

/** 收集所有被收藏的卡片（带上来源分页名，供主页收藏区展示） */
export function collectFavorites(data: LauncherData): FavoriteEntry[] {
  const out: FavoriteEntry[] = [];
  for (const p of data.pages) {
    for (const t of p.tabs) {
      t.items.forEach((item, index) => {
        if (item.favorite) {
          out.push({
            item,
            owner: { pageId: p.id, tabId: t.id, index },
            pageName: p.name,
            tabName: t.name,
          });
        }
      });
    }
  }
  return out;
}

/**
 * 按 owner 改一张卡片：返回新数据（不改原对象）。
 * patch 返回 null 表示「删除这张卡」。
 */
export function patchItemAt(
  data: LauncherData,
  owner: ItemOwner,
  patch: (item: LauncherItem) => LauncherItem | null
): LauncherData {
  return {
    ...data,
    pages: data.pages.map((p) =>
      p.id !== owner.pageId
        ? p
        : {
            ...p,
            tabs: p.tabs.map((t) => {
              if (t.id !== owner.tabId) return t;
              // ⚠️ 先校验 owner 还新鲜：下标对应的必须还是当初那张卡。
              //
              // 场景：点开 ⋮ 菜单后、点菜单项之前，自动刷新删掉了前面的一张卡，
              // 后面所有卡下标前移一位 —— 不校验的话「收藏」会打到相邻卡上，
              // 「删除」会删掉别人的卡（实测过：collect 标记落到 C 上、C 被删掉）。
              //
              // 找不到就**原样返回不改**（宁可这次操作没生效，也不能改错卡）。
              if (owner.itemId) {
                const cur = t.items[owner.index];
                if (!cur || cur.id !== owner.itemId) {
                  return t;
                }
              }
              const nextItems: LauncherItem[] = [];
              t.items.forEach((it, i) => {
                if (i !== owner.index) {
                  nextItems.push(it);
                  return;
                }
                const patched = patch(it);
                if (patched) nextItems.push(patched);
              });
              return { ...t, items: nextItems };
            }),
          }
    ),
  };
}

/** 判断这张卡是否「复制进程序目录」的那一类（决定重定向走哪条确认流程） */
export function isCopiedItem(item: LauncherItem): boolean {
  return isLibraryPath(item.path) || item.copied === true;
}

/**
 * 某个大分页里一共有多少张卡（所有小分页加起来）。
 *
 * 刻意**按大分页各自统计**：A 大分页 300 张切紧凑，
 * 不代表只有 3 张的 B 大分页也要跟着变紧凑 —— 两个导航项是隔离开的。
 */
export function countItemsOfPage(page: LauncherPage): number {
  return page.tabs.reduce((n, t) => n + t.items.length, 0);
}

/** 这张大分页该不该显示成紧凑密度 */
export function isCompactPage(page: LauncherPage, prefs: LauncherPrefs): boolean {
  return prefs.autoCompact && countItemsOfPage(page) > prefs.compactThreshold;
}

/* ------------------------------------------------------------------ */
/*                          最近使用                                   */
/* ------------------------------------------------------------------ */

export const RECENT_LS_KEY = "zerayui_recent_items";

/** 最近使用条数上限 */
export const MAX_RECENT = 12;

/** 最近使用只存 localStorage：它是"便利缓存"，丢了无所谓，不值得进 JSON 文件 */
export function readRecentSync(): RecentEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
      .map((o) => ({
        id: typeof o.id === "string" ? o.id : "",
        path: typeof o.path === "string" ? o.path : "",
        at: typeof o.at === "number" ? o.at : 0,
      }))
      .filter((e) => e.id || e.path)
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** 记一次启动（同 id 去重后放最前面） */
export function pushRecent(item: LauncherItem): RecentEntry[] {
  const prev = readRecentSync().filter((e) => e.id !== item.id);
  const next: RecentEntry[] = [
    { id: item.id, path: item.path, at: Date.now() },
    ...prev,
  ].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_LS_KEY, JSON.stringify(next));
  } catch {
    /* 配额满就不记，不影响启动 */
  }
  notifyRecentChanged();
  return next;
}

/** 广播「最近使用变了」：托盘右键菜单同步器据此重推「最近使用」前 3 条 */
export const LAUNCHER_RECENT_CHANGED = "launcher-recent-changed";

export function notifyRecentChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(LAUNCHER_RECENT_CHANGED));
  } catch {
    /* 非浏览器环境忽略 */
  }
}

/**
 * 从最近使用里移除指定卡片（删卡 / 删分页成功后调用）。
 *
 * 为什么单独做：最近使用只存 localStorage，卡片删掉后记录不会自己消失。
 * 界面渲染时虽然会按当前卡片列表过滤，但缓存里的死链会一直留着 ——
 * 一旦别处（或以后改版）直接读这份缓存，已删除的卡片就又会冒出来。
 * 所以在删除成功时顺手把缓存也对齐，返回新的列表给 setState 用。
 */
export function removeRecentByIds(ids: Iterable<string>): RecentEntry[] {
  const drop = new Set(ids);
  const prev = readRecentSync();
  if (!drop.size) return prev;
  const next = prev.filter((e) => !drop.has(e.id));
  if (next.length === prev.length) return prev;
  try {
    localStorage.setItem(RECENT_LS_KEY, JSON.stringify(next));
  } catch {
    /* 配额满就只改内存 */
  }
  notifyRecentChanged();
  return next;
}

/* ------------------------------------------------------------------ */
/*                    重复路径检测（添加卡片时用）                       */
/* ------------------------------------------------------------------ */

/**
 * 找出「指向同一个东西」的已有卡片。
 *
 * 只在 path 完全一致时算重复 —— 不做 realpath 解析：
 * 用户用不同盘符/软链接指向同一个 exe 是极少数，为此做全盘解析得不偿失。
 */
export function findDuplicateItem(
  data: LauncherData,
  path: string,
  exceptId?: string, config?: Partial<LauncherItem>
): { item: LauncherItem; pageName: string; tabName: string } | null {
  const key = normalizeStoredPath(path);
  if (!key) return null;
  for (const p of data.pages) {
    for (const t of p.tabs) {
      for (const it of t.items) {
        if (it.id === exceptId) continue;
        if (normalizeStoredPath(it.path) === key && (!config || launchKey(it)===launchKey({...config,path}))) {
          return { item: it, pageName: p.name, tabName: t.name };
        }
      }
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*                       卡片排序（纯视图，不改数组）                    */
/* ------------------------------------------------------------------ */

/** 名字自然序比较：把数字段按数值比（"图2" < "图10"） */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, "zh-Hans-CN", { numeric: true, sensitivity: "base" });
}

/**
 * 按当前排序设置排出一份**新的**卡片数组。
 *
 * ⚠️ 刻意不改 `tab.items` 本身：排序是「看的方式」，不是「数据顺序」。
 * 如果直接改数组，用户拖拽调整出来的顺序、以及「默认按添加时间」的原始顺序
 * 都会被永久改掉，再也回不去了。
 *
 * 规则：
 *   default → 原数组顺序（就是添加顺序，这正是「一键回到默认」要的效果）
 *   name    → 名字自然序
 *   size    → 体积
 *   type    → 目录在前 / 文件在前（direction 控制哪个在前）
 *
 * name / size 模式下**仍然先把目录和文件分成两大组**：
 * 否则按大小排的时候一个目录夹在一堆图片中间会很乱。
 */
export function sortItems(
  items: LauncherItem[],
  sort: TabSort | undefined
): LauncherItem[] {
  const mode = sort?.mode ?? "default";
  const dir = sort?.direction ?? "asc";

  // 默认排序：原样返回（不复制、不动）
  if (mode === "default") return items;

  const sign = dir === "asc" ? 1 : -1;
  const indexed = items.map((item, i) => ({ item, i }));

  indexed.sort((A, B) => {
    const a = A.item;
    const b = B.item;
    const aDir = a.isDir ? 0 : 1;
    const bDir = b.isDir ? 0 : 1;

    if (mode === "type") {
      // 目录组 / 文件组哪个在前由 direction 决定
      if (aDir !== bDir) return (aDir - bDir) * sign;
      return naturalCompare(a.name, b.name);
    }

    // 先分大组（目录永远聚在一起、文件聚在一起）
    if (aDir !== bDir) return aDir - bDir;

    if (mode === "name") {
      const c = naturalCompare(a.name, b.name) * sign;
      return c !== 0 ? c : A.i - B.i;
    }

    // size：没记体积的老卡片按 0 处理
    const as = a.size ?? 0;
    const bs = b.size ?? 0;
    if (as !== bs) return (as - bs) * sign;
    return naturalCompare(a.name, b.name);
  });

  return indexed.map((x) => x.item);
}

/** 排序模式的中文名（菜单 / 提示文案用） */
export function sortModeLabel(mode: TabSortMode, direction: SortDirection = "asc"): string {
  switch (mode) {
    case "name":
      return direction === "asc" ? "名字 A→Z" : "名字 Z→A";
    case "size":
      return direction === "asc" ? "大小 小→大" : "大小 大→小";
    case "type":
      return direction === "asc" ? "目录在前" : "文件在前";
    default:
      return "默认（添加时间）";
  }
}

/**
 * 点一下排序按钮后应该变成什么。
 *
 * 同一个模式再点一次 = 换方向；换成另一个模式 = 从升序开始。
 * 这是用户对「点第二下就反过来」的直觉预期。
 */
export function nextSort(current: TabSort | undefined, clicked: TabSortMode): TabSort {
  if (clicked === "default") return { ...DEFAULT_SORT };
  const cur = current ?? DEFAULT_SORT;
  if (cur.mode === clicked) {
    return { mode: clicked, direction: cur.direction === "asc" ? "desc" : "asc" };
  }
  return { mode: clicked, direction: "asc" };
}

/* ------------------------------------------------------------------ */
/*                    目录同步（刷新）用的工具函数                       */
/* ------------------------------------------------------------------ */

/**
 * 扫描/刷新时该忽略的文件。
 *
 * ⚠️ 必须和 Python 侧 `reflect.py` 的 `is_skippable()` 保持完全一致。
 * 两边规则不一样会变成「后端说没变、前端说变了」→ 无限刷新。
 */
export const SKIP_EXTS = new Set([
  ".lnk", ".url", ".tmp", ".temp", ".crdownload", ".part", ".partial",
  ".lock", ".db-shm", ".db-wal",
]);

export const SKIP_NAMES = new Set(["desktop.ini", "thumbs.db", ".ds_store", "iconcache.db"]);

export function isSkippableEntry(name: string): boolean {
  const lower = name.toLowerCase();
  if (SKIP_NAMES.has(lower)) return true;
  if (lower.startsWith("~$") || lower.startsWith(".~") || lower.startsWith("~")) return true;
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";
  return SKIP_EXTS.has(ext);
}

/** source.mode → 刷新时传给后端 diff_dir 的 depth */
export function depthForMode(mode: TabSourceMode): number {
  switch (mode) {
    case "folders":
      return 2; // 看子目录及其内容
    case "recursive":
      return 0; // 无限递归
    case "single":
      return 1; // 整个目录一张卡，只需知道东西还在不在
    default:
      return 1; // files：只看直接子项
  }
}

/** 去掉文件名末尾的扩展名（"图.jpg" → "图"；"a.b.txt" → "a.b"） */
export function stripExt(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return name;
  return name.slice(0, dot);
}

/**
 * 判断一个文件名主干是不是「机器生成的无意义名字」。
 *
 * 真实场景（用户实测）：从某些下载工具 / 图片库导出的文件，
 * 文件名就是一串 MD5 —— `34ad61549c4604da8170fda6f14b744e.jpg`。
 * 卡片上直接显示这串东西，用户根本不知道自己点的是哪张图。
 *
 * 判定条件（从严，避免误伤正常文件名）：
 *   - 长度 >= 16
 *   - 全部是十六进制字符（0-9a-f）
 *   - 或者 UUID 形状（8-4-4-4-12）
 */
export function looksLikeMachineName(stem: string): boolean {
  const s = stem.trim();
  if (s.length < 16) return false;
  // UUID：8-4-4-4-12
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  // 纯十六进制且够长（MD5/SHA 片段之类）
  return /^[0-9a-f]{16,}$/i.test(s);
}

/**
 * 把「机器名」换成用户能看懂的名字：`图片 1` / `视频 2` / `文件 3`…
 *
 * ⚠️ **只改显示名（name），绝不动 path** —— 路径还是真实的那个哈希文件名，
 *    否则文件就打不开了。
 *
 * seq 是从 1 开始的序号，由调用方（导入引擎）在同一批里递增，
 * 保证同一批导入的哈希名文件不会重名（都叫「图片」就分不清了）。
 */
export function readableNameForMachineFile(
  stem: string,
  ext: string,
  seq: number
): string | null {
  if (!looksLikeMachineName(stem)) return null;
  const kind = resourceKindLabel(ext);
  return `${kind} ${seq}`;
}

/** 按扩展名给一个中文类别名（只用于「机器名可读化」这个场景） */
export function resourceKindLabel(ext: string): string {
  const e = ext.toLowerCase().replace(/^\./, "");
  if (["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "ico", "avif", "heic"].includes(e)) {
    return "图片";
  }
  if (["mp4", "mkv", "mov", "avi", "webm", "flv", "wmv", "m4v"].includes(e)) return "视频";
  if (["mp3", "flac", "wav", "aac", "ogg", "m4a", "opus"].includes(e)) return "音频";
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md"].includes(e)) {
    return "文档";
  }
  if (["zip", "rar", "7z", "tar", "gz"].includes(e)) return "压缩包";
  return "文件";
}

/**
 * 从「目录条目」造一张卡片。
 *
 * @param entry  后端 scan_dir / diff_dir 返回的条目
 * @param origin 这张卡怎么来的（import / refresh）
 * @param nowMs  添加时间戳（同批导入传同一个值，保证排序稳定）
 */
export function itemFromDirEntry(
  entry: { name: string; path: string; isDir: boolean; size: number; mtime: number; ext: string },
  origin: Exclude<LauncherItemOrigin, "manual">,
  nowMs: number
): LauncherItem {
  const base: LauncherItem = {
    id: createId("item"),
    name: entry.isDir ? entry.name : stripExt(entry.name),
    path: entry.path,
    addedAt: nowMs,
    size: entry.size,
    origin,
  };

  if (entry.isDir) {
    return { ...base, kind: "file", isDir: true, icon: "preset:folder" };
  }

  // 可执行文件走 program（点一下直接启动），其余走 file（按打开方式处理）
  if (isExecutablePath(entry.path)) {
    return { ...base, kind: "program" };
  }
  return { ...base, kind: "file" };
}

/** 「多久以前」的人话描述（刷新时间提示用） */
export function humanAgo(ms: number | undefined, now = Date.now()): string {
  if (!ms || ms <= 0) return "从未刷新";
  const diff = Math.max(0, now - ms);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return "刚刚刷新";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟前刷新`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前刷新`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前刷新`;
  return "很久没刷新";
}

/**
 * 把一组路径记进「删除记忆」。
 *
 * 用户手动删掉自动生成的卡片时必须调它，否则下次刷新又长回来。
 */
export function addIgnored(source: TabSource | undefined, paths: string[]): TabSource | undefined {
  if (!source) return source;
  const set = new Set(source.ignored ?? []);
  for (const p of paths) {
    const k = normalizeStoredPath(p);
    if (k) set.add(k);
  }
  return { ...source, ignored: [...set] };
}

/** 某个路径是否在删除记忆里 */
export function isIgnored(source: TabSource | undefined, path: string): boolean {
  if (!source?.ignored?.length) return false;
  const k = normalizeStoredPath(path);
  return source.ignored.some((p) => normalizeStoredPath(p) === k);
}
