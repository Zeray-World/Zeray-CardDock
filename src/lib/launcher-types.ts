// 从 src/lib/launchers.ts 拆分：数据模型类型与工厂常量
import { extras, launchKey, type Extra } from "../studio/model";
import { BackupFormat } from "./launcher-prefs";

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

export interface RecentEntry {
  id: string;
  /** 记 path 而不是只记 id：卡片换了 id 也能对上 */
  path: string;
  at: number;
}
