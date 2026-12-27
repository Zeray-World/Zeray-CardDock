/**
 * 首页「我的程序」（启动器）数据层
 * ================================
 *
 * 结构：分页（LauncherPage）→ 每个分页里一串快捷方式（LauncherItem）。
 *
 * 存哪：**项目根目录的 `程序列表.json`**（权威），localStorage 只留一份镜像做首帧加速。
 * 与「设置.json」同一个哲学（见维护文档 §21）：用户能用记事本打开、能备份、
 * 能直接拷到另一台机器。
 *
 * 图标只有两种来源，都**只是在本程序里换个显示**，不会改动 exe 自身的图标：
 *   - `preset:<key>`     程序自带的图标（lucide 图标集），不占磁盘、换机器不丢
 *   - `/user-icons/xx.png`  用户自己选的图片，或从 exe 抽出来缓存下来的
 *
 * ⚠️ 读文件要做**脏数据兜底**：这个 JSON 是给人看的、也能手改，
 *    少一个字段、写坏一个数组都是真实会发生的事，不能因此白屏。
 */

import { loadAppData, saveAppData, dataStatus, isDesktopShell } from "@/lib/native-bridge";
import { store } from "@/lib/store";

import { extras, launchKey, type Extra } from "../studio/model";
export interface LauncherItem extends Extra {
  id: string;
  /** 显示名（用户可自定义，默认取文件名去掉扩展名） */
  name: string;
  /** 实际要打开/定位的绝对路径。复制进程序目录后，这里就是 library 里的副本 */
  path: string;
  /**
   * **大图标**（卡片左侧那个方块）：程序自己的图标（从 exe 抽出来的）
   * 或用户自己选的图片。留空则显示首字母色块。
   */
  icon?: string;
  /**
   * **角标小图标**：贴在大图标右上角的那一枚（用的就是内置图标库）。
   * 和大图标是两个独立的概念 —— 以前共用一个字段，选了内置图标就把程序
   * 自己的图标顶掉了（用户明确说过这是错的）。
   */
  badge?: string;
  /**
   * 条目类型：
   *   - `program`（默认）点一下直接启动
   *   - `file`  图片 / 视频 / 文档等，不当作"程序"启动，按设置里的打开方式处理
   */
  kind?: LauncherItemKind;
  /** 是否已经把文件复制进程序目录（library/） */
  copied?: boolean;
  /**
   * 复制前的原始路径。
   * 只用于「我这个卡片原本指向哪里」的追溯，实际打开永远走 `path`。
   */
  originalPath?: string;
  /**
   * 有没有被「❤ 收藏到主页」。
   *
   * ⚠️ 收藏是**引用**，不是搬家：卡片本身仍然留在原来的大分页 / 小分页里，
   * 主页只是把 `favorite === true` 的卡片收集起来再显示一份。
   * 所以在收藏区里做任何操作，都必须回到「原位置」去改（见 findItemOwner）。
   */
  favorite?: boolean;
  /** 启动参数（原样拼给程序，支持引号包裹的路径） */
  args?: string;
  /** 工作目录（留空 = 程序所在目录，交给系统默认行为） */
  workDir?: string;
  /** 以管理员身份启动（会弹 UAC；只对 .exe 有意义） */
  admin?: boolean;
  /**
   * 这张卡指向的是**整个目录**（「复制目录 → 整个目录」建出来的）。
   *
   * 为什么需要这个标记：目录不是文件，点它既不能"启动"也不能用内置查看器预览，
   * 正确的动作是**在资源管理器里打开**。以前靠 `kind:"file"` + 猜扩展名，
   * 结果目录卡片在"内置查看器"模式下只会弹一句"打不开这个文件的预览"（确认过的 Bug）。
   */
  isDir?: boolean;
  /**
   * **副本的根目录**（`library\游戏名`）。只有「复制目录 + 选了入口」的卡片才有。
   *
   * 为什么需要单独一个字段
   * ----------------------
   * 用户原话：「下面的路径点击之后就会打开，副本复制的那一整个目录里面的根目录」。
   *
   * 举例：拷进来 `D:\游戏A\`，入口选的是 `bin\game.exe`。
   *   - `path`          = `library\游戏A\bin\game.exe`  ← 点卡片启动这个
   *   - `containerPath` = `library\游戏A`              ← 点路径行打开这个
   *
   * 没有它的话，「点路径行」只能拿 `path` 的父目录（`library\游戏A\bin`），
   * 而用户想看的是整个副本的根 —— 差了一层。
   *
   * 老卡片没有这个字段：所有用到它的地方都必须能降级（退回现有逻辑）。
   */
  containerPath?: string;

  /* ---------------- 以下是「目录同步」相关的字段 ----------------
   * 全部可选：老数据（用户手改的 JSON、旧版本存下来的）没有这些字段也能正常工作。
   * 只有通过「导入目录」或「刷新」流程建的卡片才会带上它们。
   */

  /** 添加时间（毫秒时间戳）。「一键回到默认排序」就是按这个升序 */
  addedAt?: number;
  /**
   * 空白卡片的体积（字节）。
   * 排序「按大小」用；目录卡是递归体积，可能在刷新时更新。
   */
  size?: number;
  /**
   * 这张卡是怎么来的：
   *   - `manual`   用户手动添加（默认，普通卡片）
   *   - `import`   从目录导入时自动生成
   *   - `refresh`  刷新时发现目录里多了东西，自动补上的
   * 用途：只有自动生成的卡片才会被刷新移除（手动加的绝不自动删）。
   */
  origin?: "manual" | "import" | "refresh";
  /**
   * 图标是不是用户**单独**改过这一张。
   *
   * ⚠️ 这是刷新功能最关键的保护位：用户把某一张 dll 卡的图标换成自己喜欢的图，
   * 刷新时绝不能把这个图标覆盖回系统图标。
   * 注意它和「设置→图标管理」里的按后缀绑定是两回事：
   *   - iconLocked=true         → 只保护这一张
   *   - 设置里配了 .dll 的图标 → 这一类都用那个图标（但单张 iconLocked 优先）
   */
  iconLocked?: boolean;
}

/** 卡片的来源（见 LauncherItem.origin） */
export type LauncherItemOrigin = "manual" | "import" | "refresh";

export type LauncherItemKind = "program" | "file";

/**
 * 小分页（页面里那条标签条上的一项）。
 * 一个「大分页」里可以有多个小分页，比如「工具」下面放「实用工具 / 便利工具」。
 */
/**
 * 小分页绑定的「源目录」。
 *
 * 用户在导入目录时选择了「记住这个目录」，刷新功能就靠它知道
 * 「这个分页应该和哪个磁盘目录保持一致」。
 *
 * 没有这个字段的分页 = 纯手动分页，刷新按钮对它无意义（或只做体检）。
 */
export interface TabSource {
  /** 源目录绝对路径 */
  dir: string;
  /**
   * 导入时选的展开方式，决定刷新时按什么粒度对比：
   *   - `files`    把目录里的文件平铺成一堆卡片（只看直接子项）
   *   - `folders`  每个子目录一张文件夹卡片（看一层子目录）
   *   - `recursive`递归全展开（每个文件/目录一张卡）
   *   - `single`   整个目录一张文件夹卡片（这种不需要刷新内容）
   */
  mode: TabSourceMode;
  /**
   * 「删除记忆」：用户手动删掉的卡片路径（归一化后存）。
   *
   * ⚠️ 这是刷新功能必须有的东西。否则用户删掉一个不想要的图片，
   * 下次刷新又把它加回来，会让人抓狂。
   * 设置里给一个「清除忽略记录」的入口，想恢复随时可以清。
   */
  ignored?: string[];
  /** 上次成功刷新的时间（毫秒时间戳），界面上显示「上次刷新：x 分钟前」 */
  lastSyncAt?: number;
  /** 这个分页的刷新开关（用户可以在分页上单独关掉自动刷新） */
  autoRefresh?: boolean;
}

export type TabSourceMode = "files" | "folders" | "recursive" | "single";

/**
 * 分页内卡片的排序方式。
 *
 * `default` = 按添加时间升序（这是「一键回到默认」的目标状态）。
 */
export type TabSortMode = "default" | "name" | "size" | "type";

/** 排序的附加方向（点第二下切换） */
export type SortDirection = "asc" | "desc";

export interface TabSort {
  mode: TabSortMode;
  direction: SortDirection;
}

export const DEFAULT_SORT: TabSort = { mode: "default", direction: "asc" };

/** 分页「与目录同步」的完整配置 */
export interface LauncherTab {
  id: string;
  name: string;
  /** `preset:xxx` 或 `/user-icons/xxx.png` */
  icon: string;
  items: LauncherItem[];
  /**
   * 绑定的源目录（没有 = 这个分页是纯手动的，刷新不会动它）。
   * 见 TabSource。
   */
  source?: TabSource;
  /** 当前排序方式（不写 = 默认按添加时间） */
  sort?: TabSort;
}

/**
 * 大分页（左侧导航栏里的一项）。
 *
 * 层级关系：`LauncherPage`（导航项）→ `LauncherTab`（标签条）→ `LauncherItem`（卡片）。
 * 主页是 id 固定为 `home` 的那一个，和「设置」一样不允许删除。
 */
export interface LauncherPage {
  id: string;
  name: string;
  /** 导航栏里显示的图标：`preset:xxx` 或 `/user-icons/xxx.png` */
  icon: string;
  tabs: LauncherTab[];
}

export interface LauncherData {
  version: 2;
  pages: LauncherPage[];
  /** 上次停留的大分页，下次打开回到这里 */
  lastPageId: string;
  /** 上次停留的小分页（标签） */
  lastTabId: string;
}

/** 主页的大分页 id（固定，不允许删除） */
export const HOME_PAGE_ID = "home";
/** 默认小分页 id */
export const DEFAULT_TAB_ID = "tab_default";

const LS_KEY = "zerayui_launchers";

/** 生成 id：优先 crypto.randomUUID（WebView2 支持），退化用时间戳+随机 */
export function createId(prefix = "id"): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    /* 忽略，走下面的兜底 */
  }
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** 一个空的小分页（标签） */
export function createDefaultTab(): LauncherTab {
  return {
    id: DEFAULT_TAB_ID,
    name: "默认分页",
    icon: "preset:grid",
    items: [],
  };
}

/** 主页（第一个大分页，固定存在） */
export function createHomePage(): LauncherPage {
  return {
    id: HOME_PAGE_ID,
    name: "主页",
    icon: "preset:grid",
    tabs: [createDefaultTab()],
  };
}

export function createDefaultData(): LauncherData {
  return {
    version: 2,
    pages: [createHomePage()],
    lastPageId: HOME_PAGE_ID,
    lastTabId: DEFAULT_TAB_ID,
  };
}

/**
 * 给新分页起一个不重复的默认名：「新分页1」「新分页2」…
 *
 * 用户忘了起名时用它兜底（需求：忘起名就默认「新分页N」，之后还能改）。
 */
export function autoPageName(existing: string[]): string {
  const used = new Set(existing.map((n) => n.trim()));
  // 从 1 开始挑最小的没被占用的编号：只有「主页」时第一个新分页就叫「新分页1」
  let n = 1;
  while (used.has(`新分页${n}`)) n += 1;
  return `新分页${n}`;
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

/** 老数据里 `icon` 可能是内置图标（preset:xxx 或裸 key），那种其实是角标 */
function looksLikePresetIcon(v: string): boolean {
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
const PRESET_KEYS_USED_AS_BIG_ICON = new Set(["folder", "layers", "browser", "grid","work","code","game","music"]);

/** 这个大图标是不是「本来就该放在大图标位置的内置图标」 */
function isPresetKeyUsedAsBigIcon(icon: string): boolean {
  const key = icon.startsWith("preset:") ? icon.slice("preset:".length) : icon;
  return PRESET_KEYS_USED_AS_BIG_ICON.has(key);
}

/** 把来路不明的数字收敛成合法值（JSON 里手写成字符串也认） */
function asNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/** 把来路不明的布尔收敛成合法值（这个 JSON 是给人看的，手写 "true" 也认） */
function asBool(v: unknown): boolean | undefined {
  if (v === true || v === "true") return true;
  if (v === false || v === "false") return false;
  return undefined;
}

const ORIGINS: LauncherItemOrigin[] = ["manual", "import", "refresh"];

function asOrigin(v: unknown): LauncherItemOrigin | undefined {
  const s = asString(v);
  return ORIGINS.includes(s as LauncherItemOrigin) ? (s as LauncherItemOrigin) : undefined;
}

/** 把一个来路不明的 item 收敛成合法结构；不合法返回 null（直接丢弃） */
function normalizeItem(raw: unknown): LauncherItem | null {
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

const SOURCE_MODES: TabSourceMode[] = ["files", "folders", "recursive", "single"];

/** 收敛「分页绑定的源目录」；不合法返回 undefined（= 纯手动分页） */
function normalizeTabSource(raw: unknown): TabSource | undefined {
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

const SORT_MODES: TabSortMode[] = ["default", "name", "size", "type"];

/** 收敛排序设置；不合法返回 undefined（= 用默认排序） */
function normalizeTabSort(raw: unknown): TabSort | undefined {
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

function normalizeTab(raw: unknown, fallbackName = "未命名分页"): LauncherTab | null {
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

function normalizePage(raw: unknown): LauncherPage | null {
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
function migrateV1(o: Record<string, unknown>): LauncherData {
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

/**
 * 读取数据：文件（权威）→ localStorage 镜像 → 默认空数据。
 *
 * ⚠️⚠️ 这里必须区分「文件不存在」和「文件存在但坏了」。
 *
 * 以前两种情况都返回默认值 / 镜像，而调用方拿到的数据随后任何一次操作
 * 都会 persist 整份写回 —— 于是：
 *   用户手改 程序列表.json 少个逗号 → 解析失败 → 回落空数据
 *   → 用户加一张卡 → 空数据被写成新的权威文件 → **上百张卡永久消失**。
 * 这是本项目唯一会静默丢光用户数据的路径，`data_status` 就是为了堵住它。
 *
 * 现在：文件存在但不健康时返回 `healthy: false`，调用方据此进入
 * 「只读保护模式」（禁止写盘 + 界面明确提示），由用户自己决定怎么处理。
 */
export interface LoadLaunchersResult {
  data: LauncherData;
  /**
   * 可以安全写盘吗？
   * false = 磁盘上的 程序列表.json 存在但读不出来（空文件 / 编码坏 / JSON 坏）。
   * 此时 data 是兜底值（镜像或默认），**绝不能写回文件**。
   */
  healthy: boolean;
  /** 不健康的原因（给用户看的话术） */
  problem: string;
  /** 坏文件被备份到哪了（后端给，可能为空） */
  quarantinePath: string;
}

export async function loadLaunchers(): Promise<LoadLaunchersResult> {
  const fromMirror = (): LauncherData | null => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return null;
      return normalizeLauncherData(JSON.parse(raw));
    } catch {
      return null;
    }
  };

  // ① 先问后端这份文件的健康状况。拿不到（老后端 / 浏览器调试）就按健康处理，
  //    行为和以前一致，不制造新的失败路径。
  let healthy = true;
  let problem = "";
  let quarantinePath = "";
  let fileExists = false;
  let statusKnown = false;
  try {
    const st = await dataStatus("launchers");
    // ⚠️ 不能写成 `st.ok && st.exists && !st.healthy`。
    //    后端在「文件存在但读不出来」时也会返回 ok:false
    //    （读取抛 OSError：文件被杀软/同步盘/编辑器独占、stat 失败等），
    //    那是**真实的高频场景**，不是"接口不存在"。
    //    把 ok:false 当成"询问失败、按健康处理"，就会出现：
    //      文件被占用 → 读不到 → 回落镜像/默认 → 用户随便点一下 → 覆盖真文件。
    //    判据应该是「文件确实存在，且后端说它不健康」，与 ok 无关。
    if (st) {
      statusKnown = true;
      fileExists = !!st.exists;
    }
    if (st && st.exists && !st.healthy) {
      healthy = false;
      problem = st.message || "程序列表.json 读取失败";
      quarantinePath = st.quarantinePath || "";
    }
  } catch {
    /* 诊断失败不阻断加载 */
  }

  const text = await loadAppData("launchers");
  if (text && text.trim()) {
    try {
      const data = normalizeLauncherData(JSON.parse(text));
      // 读到权威文件后顺手刷新 localStorage 镜像：
      // 镜像以前只在「保存」时才更新，长期不操作会一直留着历史测试 / 旧版本残留数据，
      // 一旦哪里回落到镜像，就会冒出一堆和当前文件无关的旧卡片（用户实测踩过）。
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(data));
      } catch {
        /* 镜像写失败不影响本次加载 */
      }
      return {
        data,
        healthy,
        problem,
        quarantinePath,
      };
    } catch {
      // 后端说健康但前端还是解析不了（极少见：极端编码边界）。同样按不健康处理。
      console.warn("[启动器] 程序列表.json 解析失败，改用本地镜像");
      healthy = false;
      problem = problem || "程序列表.json 解析失败";
    }
  }

  // ⚠️ 桌面外壳里「文件存在（或状态都问不到）却拿不到内容」= 后端未就绪 / 读取失败，
  //    绝不能当成「没有文件」并继续把旧镜像当健康数据用：
  //    以前冷启动抢跑时就是这里回落到了 localStorage 里的旧测试卡片，界面看起来正常，
  //    实际 healthy=true —— 用户随便操作一下就会把旧镜像整份写回 程序列表.json。
  //    现在统一进只读保护模式（仍展示镜像兜底，但禁止写盘）。
  //    浏览器调试没有桌面外壳，isDesktopShell() 为 false，保持原有回退行为。
  if (healthy && isDesktopShell() && (fileExists || !statusKnown)) {
    healthy = false;
    problem =
      problem ||
      "未能从桌面后端读取 程序列表.json（后端尚未就绪或读取失败），本次处于只读保护模式";
    console.warn(`[启动器] ${problem}`);
  }

  return {
    data: fromMirror() ?? createDefaultData(),
    healthy,
    problem,
    quarantinePath,
  };
}

/**
 * 保存数据：先写文件，再无条件刷新 localStorage 镜像。
 *
 * 镜像失败不抛异常（浏览器隐私模式/配额满都可能失败），但要把结果告诉调用方，
 * 免得用户以为存住了、重启全丢。
 *
 * ⚠️ 返回值里的 ok **必须**被调用方检查。以前多处 `void persist(next)` 丢掉它，
 *    于是「写盘失败 → 照样删磁盘副本 / 照样清待建清单」这类不可恢复的操作
 *    全都发生了。
 *
 * ⚠️⚠️ 保护模式闸门在这里、不在调用方。
 *
 *    `程序列表.json` 存在但读不出来时（0 字节 / 编码坏 / JSON 坏 / 被独占读不了），
 *    写盘等于用兜底的空数据覆盖用户唯一的数据源 —— 这是本项目唯一不可恢复的
 *    丢数据路径。以前这道闸只做在 HomePage 的 persist 里，结果
 *    「设置 → 高级 → 一键补全图标」和「清缩略图缓存」两条路径直接调
 *    saveLaunchers，**完全绕过**了它：用户看到横幅说"本次改动不会保存"，
 *    实际已经把坏文件覆盖掉了。
 *
 *    把闸门放在这里，任何调用者都绕不过。代价是每次写盘多一次 IPC 探测，
 *    相比"丢光用户配置"完全可以接受。
 */
export async function saveLaunchers(
  data: LauncherData,
  opts: { notifyHome?: boolean } = {}
): Promise<{ ok: boolean; message: string }> {
  // ── 写前校验：磁盘上那份文件还能读吗？ ──
  try {
    const st = await dataStatus("launchers");
    if (st && st.exists && !st.healthy) {
      const where = st.quarantinePath ? `（原文件已备份到 ${st.quarantinePath}）` : "";
      return {
        ok: false,
        message:
          `程序列表.json 已损坏，为避免覆盖你的数据，本次改动没有写盘${where}。` +
          "请先修复或移走该文件再重启程序。",
      };
    }
  } catch {
    // 探测本身失败不阻断保存（老后端 / 浏览器环境），行为和以前一致
  }

  const payload = JSON.stringify(data, null, 2);

  let ok = false;
  let message = "";
  try {
    const r = await saveAppData("launchers", payload);
    ok = !!r.ok;
    message = r.message || "";
  } catch (e) {
    ok = false;
    message = String(e);
  }

  try {
    localStorage.setItem(LS_KEY, payload);
  } catch (e) {
    if (ok) {
      // 文件写成功、镜像失败：数据没丢，只是首帧会慢一点，不算失败
      console.warn("[启动器] 本地镜像写入失败：", e);
    } else {
      return { ok: false, message: message || "保存失败（磁盘和本地存储都写不进去）" };
    }
  }

  // 侧边栏要跟着分页变化重画（它在本组件之外，只能靠事件同步）
  try {
    window.dispatchEvent(new CustomEvent(LAUNCHER_DATA_CHANGED, { detail: data }));
  } catch {
    /* 事件失败不影响数据本身 */
  }

  // 设置页等「程序列表.json 的其他写入方」保存后，通知常驻的 HomePage
  // 同步内存状态；HomePage 自己的写盘不会带这个标记，避免旧快照回滚新状态。
  if (opts.notifyHome && ok) {
    try {
      window.dispatchEvent(new CustomEvent(LAUNCHER_DATA_RELOAD, { detail: data }));
    } catch {
      /* 事件失败不影响数据本身 */
    }
  }

  return { ok, message };
}

/** 分页数据结构变化（增删改 / 改名 / 换图标）时广播，侧边栏据此刷新 */
export const LAUNCHER_DATA_CHANGED = "launcher-data-changed";
/** 其他写入方（如设置页）改写 程序列表.json 后广播，常驻的 HomePage 据此重载内存数据 */
export const LAUNCHER_DATA_RELOAD = "launcher-data-reload";
/** 备份还原等操作可能让原本失效的路径重新可用，广播后首页重算失效集合 */
export const LAUNCHER_PATHS_CHANGED = "launcher-paths-changed";

/**
 * 把存的路径收敛成可比较的形式：统一正斜杠 + 小写（Windows 不区分大小写）
 * + **去掉尾部斜杠**。
 *
 * ⚠️ 尾斜杠必须去：`D:\Games\A\` 和 `D:\Games\A` 是同一个目录，但不去尾斜杠时
 *    会被当成两个键 —— 批量队列的「同一目录不重复入队」就失效，
 *    同一个 20GB 目录被复制两遍（第二遍再占一份磁盘），用户还以为任务都成功了。
 *    目录选择器返回的路径经常带尾斜杠，而手输/拖入的往往不带。
 *    （sync-engine 里早就自己手动 `.replace(/\/+$/,"")` 补过一次，说明作者清楚这个缺口；
 *     统一收到这里，调用点就不用各补一遍。）
 */
export function normalizeStoredPath(p: string): string {
  const s = p.trim().replace(/\\/g, "/").toLowerCase();
  // 只对非根路径去尾斜杠，避免把 "d:/" 变成 "d:"
  const stripped = s.replace(/\/+$/, "");
  return stripped || s;
}

/** 是否「程序目录里的副本」（library/ 下的相对路径） */
export function isLibraryPath(p: string): boolean {
  return /^library\//.test(normalizeStoredPath(p));
}

/** 收集一批小分页里引用到的 library 副本路径（原样返回，供后端删除） */
export function libraryPathsOfTabs(tabs: LauncherTab[]): string[] {
  const out = new Set<string>();
  for (const t of tabs) {
    for (const it of t.items) {
      if (isLibraryPath(it.path)) out.add(it.path);
    }
  }
  return [...out];
}

/** 除了指定分页以外，其它分页还在引用的 library 路径 */
export function libraryPathsUsedElsewhere(
  data: LauncherData,
  except: { pageId?: string; tabId?: string }
): Set<string> {
  const used = new Set<string>();
  for (const p of data.pages) {
    for (const t of p.tabs) {
      if (except.pageId && except.tabId) {
        if (p.id === except.pageId && t.id === except.tabId) continue;
      } else if (except.pageId) {
        if (p.id === except.pageId) continue;
      }
      for (const it of t.items) {
        if (isLibraryPath(it.path)) used.add(normalizeStoredPath(it.path));
      }
    }
  }
  return used;
}

/* ------------------------------------------------------------------ */
/*                    启动器的两个开关（设置页可改）                     */
/* ------------------------------------------------------------------ */

/** 非可启动文件（图片 / 视频 / 文档）怎么打开 */
export type FileOpenMode = "system" | "internal";

/**
 * 「图标管理」里的一条：某个后缀名统一用哪张图片。
 *
 * 例：用户配了 `.dll → /user-icons/my-gear.png`，以后所有 dll 卡片都用它，
 * 而不是系统默认的齿轮图标。
 *
 * ⚠️ 优先级（从高到低）：
 *   1. 卡片自己的 icon（且 iconLocked=true）—— 用户单独改过这一张
 *   2. 这里按后缀配的图标
 *   3. 系统的默认图标 / 缩略图
 */
export interface IconRule {
  /** 扩展名，统一存小写带点，如 ".dll" */
  ext: string;
  /** 图片 URL：/user-icons/xxx.png */
  icon: string;
}

/** 刷新间隔选项（分钟）。0 = 从不刷新（纯手动） */
export const REFRESH_INTERVAL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: "从不刷新（只手动）" },
  { value: 1, label: "每 1 分钟" },
  { value: 5, label: "每 5 分钟（默认）" },
  { value: 15, label: "每 15 分钟" },
  { value: 30, label: "每 30 分钟" },
  { value: 60, label: "每 1 小时" },
  { value: 180, label: "每 3 小时" },
];

/** 备份压缩格式（和 native-bridge 的 BackupArchiveFormat 保持同一套取值） */
export type BackupFormat = "zip" | "7z";

/** 收起非法的格式值：只认 zip / 7z，其它一律回落到 zip */
export function normalizeBackupFormat(v: unknown): BackupFormat {
  return v === "7z" ? "7z" : "zip";
}

export interface LauncherPrefs {
  /** system = 交给系统默认程序；internal = 用程序内置查看器 */
  fileOpenMode: FileOpenMode;
  /** 添加时是否把文件复制进程序目录（随拷随用，可以删原文件） */
  copyOnAdd: boolean;
  /** 卡片多的分页自动切「紧凑」密度（**按大分页各自判断**，互不影响） */
  autoCompact: boolean;
  /** 超过多少张就自动切紧凑 */
  compactThreshold: number;
  /** 删除 / 重定向时自动留一份备份（可在 设置→高级 里一键回滚） */
  autoBackup: boolean;
  /**
   * 备份压缩：开启后每次备份先用压缩工具打包成 zip / 7z，压缩成功才删源文件。
   *
   * 为什么默认关：压缩几 GB 的游戏目录要几十秒甚至几分钟，
   * 而原来的「移动到 backups/」是同卷重命名、毫秒级。让需要省空间的人自己开。
   */
  backupCompress: boolean;
  /** 备份压缩格式（只在 backupCompress 开启时生效） */
  backupFormat: BackupFormat;
  /**
   * 自动刷新间隔（分钟）。默认 5 分钟；0 = 从不自动刷新，只让用户点手动按钮。
   *
   * 刷新的含义：绑定了源目录的分页，按间隔去对比目录现状，
   * 目录里多了图片就补一张图片卡、多了目录就补一张文件夹卡。
   */
  refreshIntervalMin: number;
  /**
   * 导入目录时，卡片数量超过这个值就弹黄色警告。
   * 默认 200（用户可在设置里调）。
   */
  bigDirWarnThreshold: number;
  /**
   * 超过这个值就弹红色警告 + 必须二次确认才继续。
   * 默认 1000，防止手滑生成上万个卡片把界面拖死。
   */
  bigDirHardThreshold: number;
  /**
   * 「图标管理」：按后缀名绑定自定义图标。
   * 有配置就优先用，没配就用系统默认图标。
   */
  iconRules: IconRule[];
  /**
   * 极简模式：卡片变成正方形（只有图标 + 名字），点卡片直接启动，
   * 右键弹出完整菜单；只影响非首页分页，首页保持不变。
   */
  minimalMode: boolean;
}

export const DEFAULT_PREFS: LauncherPrefs = {
  // 默认交给系统：用户第一次点开图片，期望的是它熟悉的看图软件
  fileOpenMode: "system",
  copyOnAdd: false,
  autoCompact: true,
  // 100 张是个经验值：再少就动不动整页变紧凑，再多就早该切了
  compactThreshold: 100,
  autoBackup: true,
  // 默认不压缩：同卷移动是毫秒级，压缩要牺牲时间换空间，交给用户自己选
  backupCompress: false,
  backupFormat: "zip",
  // 用户明确要求：默认 5 分钟刷新一次
  refreshIntervalMin: 5,
  bigDirWarnThreshold: 200,
  bigDirHardThreshold: 1000,
  iconRules: [],
  minimalMode: false,
};

const FILE_OPEN_MODE_STORE = "launcher_file_open_mode";
const COPY_ON_ADD_STORE = "launcher_copy_on_add";
const AUTO_COMPACT_STORE = "launcher_auto_compact";
const COMPACT_THRESHOLD_STORE = "launcher_compact_threshold";
const AUTO_BACKUP_STORE = "launcher_auto_backup";
const BACKUP_COMPRESS_STORE = "launcher_backup_compress";
const BACKUP_FORMAT_STORE = "launcher_backup_format";
const REFRESH_INTERVAL_STORE = "launcher_refresh_interval";
const BIG_DIR_WARN_STORE = "launcher_big_dir_warn";
const BIG_DIR_HARD_STORE = "launcher_big_dir_hard";
const ICON_RULES_STORE = "launcher_icon_rules";
const MINIMAL_MODE_STORE = "launcher_minimal_mode";
const PREFS_LS_KEY = "zerayui_launcher_prefs";

/** 设置页保存后通知首页（首页是常驻挂载的，不靠事件会读到旧值） */
export const LAUNCHER_PREFS_CHANGED = "launcher-prefs-changed";

/** 阈值收敛：太小会全站紧凑，太大等于关掉，限制在 10~2000 */
export function normalizeCompactThreshold(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return DEFAULT_PREFS.compactThreshold;
  return Math.min(2000, Math.max(10, Math.round(n)));
}

/** 刷新间隔收敛：只允许 0（从不）或 1~1440 分钟 */
export function normalizeRefreshInterval(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return DEFAULT_PREFS.refreshIntervalMin;
  const r = Math.round(n);
  if (r <= 0) return 0;
  return Math.min(1440, Math.max(1, r));
}

/** 后缀名规范化：去空格、转小写、补前导点（"DLL" → ".dll"） */
export function normalizeExt(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!s) return "";
  const bare = s.startsWith(".") ? s.slice(1) : s;
  // 只接受字母数字（扩展名不会含别的字符）
  if (!/^[a-z0-9]{1,16}$/.test(bare)) return "";
  return `.${bare}`;
}

/** 收敛「图标管理」规则表：丢非法项、按 ext 去重（后出现的覆盖前面的） */
export function normalizeIconRules(v: unknown): IconRule[] {
  if (!Array.isArray(v)) return [];
  const map = new Map<string, string>();
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const ext = normalizeExt(o.ext);
    const icon = typeof o.icon === "string" ? o.icon.trim() : "";
    if (!ext || !icon) continue;
    map.set(ext, icon);
  }
  return [...map.entries()].map(([ext, icon]) => ({ ext, icon }));
}

/** 查某个后缀名该用哪个自定义图标；没配返回 null */
export function iconForExt(rules: IconRule[] | undefined, pathOrExt: string): string | null {
  if (!rules?.length) return null;
  let ext = "";
  if (pathOrExt.startsWith(".")) {
    ext = pathOrExt.toLowerCase();
  } else {
    const m = pathOrExt.toLowerCase().match(/\.[a-z0-9]+$/);
    ext = m ? m[0] : "";
  }
  if (!ext) return null;
  return rules.find((r) => r.ext === ext)?.icon ?? null;
}

/** 首帧同步读（避免开关先闪一下旧值） */
export function readPrefsSync(): LauncherPrefs {
  try {
    const raw = localStorage.getItem(PREFS_LS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const o = JSON.parse(raw) as Record<string, unknown>;
    return {
      fileOpenMode: o.fileOpenMode === "internal" ? "internal" : "system",
      copyOnAdd: o.copyOnAdd === true,
      autoCompact: o.autoCompact === true,
      compactThreshold: normalizeCompactThreshold(o.compactThreshold),
      autoBackup: o.autoBackup === true,
      backupCompress: o.backupCompress === true,
      backupFormat: normalizeBackupFormat(o.backupFormat),
      refreshIntervalMin: normalizeRefreshInterval(o.refreshIntervalMin),
      bigDirWarnThreshold:
        typeof o.bigDirWarnThreshold === "number"
          ? Math.max(10, Math.round(o.bigDirWarnThreshold))
          : DEFAULT_PREFS.bigDirWarnThreshold,
      bigDirHardThreshold:
        typeof o.bigDirHardThreshold === "number"
          ? Math.max(50, Math.round(o.bigDirHardThreshold))
          : DEFAULT_PREFS.bigDirHardThreshold,
      iconRules: normalizeIconRules(o.iconRules),
      minimalMode: o.minimalMode === true,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** 以 store 为准读一次（store 不可用时退回 localStorage 镜像） */
export async function loadPrefs(): Promise<LauncherPrefs> {
  const mirror = readPrefsSync();
  try {
    const mode = await store.get<string>(FILE_OPEN_MODE_STORE);
    const copy = await store.get<boolean>(COPY_ON_ADD_STORE);
    const autoCompact = await store.get<boolean>(AUTO_COMPACT_STORE);
    const threshold = await store.get<number>(COMPACT_THRESHOLD_STORE);
    const autoBackup = await store.get<boolean>(AUTO_BACKUP_STORE);
    const backupCompress = await store.get<boolean>(BACKUP_COMPRESS_STORE);
    const backupFormat = await store.get<string>(BACKUP_FORMAT_STORE);
    const refreshInterval = await store.get<number>(REFRESH_INTERVAL_STORE);
    const bigWarn = await store.get<number>(BIG_DIR_WARN_STORE);
    const bigHard = await store.get<number>(BIG_DIR_HARD_STORE);
    const iconRules = await store.get<unknown>(ICON_RULES_STORE);
    const minimalMode = await store.get<boolean>(MINIMAL_MODE_STORE);
    return {
      fileOpenMode:
        mode === "internal" || mode === "system" ? mode : mirror.fileOpenMode,
      copyOnAdd: typeof copy === "boolean" ? copy : mirror.copyOnAdd,
      autoCompact: typeof autoCompact === "boolean" ? autoCompact : mirror.autoCompact,
      compactThreshold:
        typeof threshold === "number"
          ? normalizeCompactThreshold(threshold)
          : mirror.compactThreshold,
      autoBackup: typeof autoBackup === "boolean" ? autoBackup : mirror.autoBackup,
      backupCompress:
        typeof backupCompress === "boolean" ? backupCompress : mirror.backupCompress,
      backupFormat:
        backupFormat === "zip" || backupFormat === "7z"
          ? backupFormat
          : mirror.backupFormat,
      refreshIntervalMin:
        typeof refreshInterval === "number"
          ? normalizeRefreshInterval(refreshInterval)
          : mirror.refreshIntervalMin,
      bigDirWarnThreshold:
        typeof bigWarn === "number"
          ? Math.max(10, Math.round(bigWarn))
          : mirror.bigDirWarnThreshold,
      bigDirHardThreshold:
        typeof bigHard === "number"
          ? Math.max(50, Math.round(bigHard))
          : mirror.bigDirHardThreshold,
      iconRules: Array.isArray(iconRules)
        ? normalizeIconRules(iconRules)
        : mirror.iconRules,
      minimalMode: typeof minimalMode === "boolean" ? minimalMode : mirror.minimalMode,
    };
  } catch {
    return mirror;
  }
}

/** 保存开关：store 权威 + localStorage 镜像 + 广播事件 */
export async function savePrefs(prefs: LauncherPrefs): Promise<void> {
  const safe: LauncherPrefs = {
    ...prefs,
    compactThreshold: normalizeCompactThreshold(prefs.compactThreshold),
    refreshIntervalMin: normalizeRefreshInterval(prefs.refreshIntervalMin),
    iconRules: normalizeIconRules(prefs.iconRules),
    backupFormat: normalizeBackupFormat(prefs.backupFormat),
  };
  try {
    await store.set(FILE_OPEN_MODE_STORE, safe.fileOpenMode);
    await store.set(COPY_ON_ADD_STORE, safe.copyOnAdd);
    await store.set(AUTO_COMPACT_STORE, safe.autoCompact);
    await store.set(COMPACT_THRESHOLD_STORE, safe.compactThreshold);
    await store.set(AUTO_BACKUP_STORE, safe.autoBackup);
    await store.set(BACKUP_COMPRESS_STORE, safe.backupCompress);
    await store.set(BACKUP_FORMAT_STORE, safe.backupFormat);
    await store.set(REFRESH_INTERVAL_STORE, safe.refreshIntervalMin);
    await store.set(BIG_DIR_WARN_STORE, safe.bigDirWarnThreshold);
    await store.set(BIG_DIR_HARD_STORE, safe.bigDirHardThreshold);
    await store.set(ICON_RULES_STORE, safe.iconRules);
    await store.set(MINIMAL_MODE_STORE, safe.minimalMode);
    await store.save();
  } catch (e) {
    console.warn("[启动器] 设置写入 store 失败，已回退本地镜像：", e);
  }
  try {
    localStorage.setItem(PREFS_LS_KEY, JSON.stringify(safe));
  } catch {
    /* 配额满/隐私模式：至少 store 里已经有了 */
  }
  window.dispatchEvent(new CustomEvent(LAUNCHER_PREFS_CHANGED, { detail: safe }));
}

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

/* ------------------------------------------------------------------ */
/*                      卡片「在哪」：收藏 / 定位                       */
/* ------------------------------------------------------------------ */

/**
 * 一张卡片所在的真实位置。
 *
 * 收藏是引用不是复制，主页收藏区渲染的是**别处那张卡**，
 * 所以收藏区里做编辑 / 重定向 / 删除 / 取消收藏，都必须带上这个 owner
 * 去改原始位置，否则会改出一张「孤儿卡片」（原卡没变、收藏区凭空改了）。
 */
export interface ItemOwner {
  pageId: string;
  tabId: string;
  /** 第几张（同 id 的脏数据也能各自定位） */
  index: number;
  /**
   * 打开菜单时那张卡的 id（可选，用于**校验 owner 还新鲜**）。
   *
   * ⚠️ 为什么需要：owner 是「页码 + 标签 + 下标」三件套，下标会随 items 变化而失效。
   * 典型场景：用户点开某张卡的 ⋮ 菜单后、还没点菜单项之前，自动刷新（默认 5 分钟一次）
   * 把前面一张卡移除了 —— 后面所有卡的下标整体前移一位。
   * 这时再点「收藏」，`patchItemAt` 只按下标打补丁，**收藏标记会落到相邻的另一张卡上**；
   * 删除更危险：会删掉别人的卡。
   *
   * 带上 itemId 后，`patchItemAt` 能发现「这个下标现在不是当初那张卡」并放弃操作。
   */
  itemId?: string;
}

export interface FavoriteEntry {
  item: LauncherItem;
  owner: ItemOwner;
  /** 来源大分页名（收藏区展示「来自 A 分页」） */
  pageName: string;
  /** 来源小分页名 */
  tabName: string;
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

const RECENT_LS_KEY = "zerayui_recent_items";
/** 最近使用条数上限 */
export const MAX_RECENT = 12;

export interface RecentEntry {
  id: string;
  /** 记 path 而不是只记 id：卡片换了 id 也能对上 */
  path: string;
  at: number;
}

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
function notifyRecentChanged(): void {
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
function naturalCompare(a: string, b: string): number {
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
const SKIP_EXTS = new Set([
  ".lnk", ".url", ".tmp", ".temp", ".crdownload", ".part", ".partial",
  ".lock", ".db-shm", ".db-wal",
]);
const SKIP_NAMES = new Set(["desktop.ini", "thumbs.db", ".ds_store", "iconcache.db"]);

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
function looksLikeMachineName(stem: string): boolean {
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
function resourceKindLabel(ext: string): string {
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
