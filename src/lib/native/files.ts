// 从 src/lib/native-bridge.ts 拆分：文件库复制映射、缩略图与目录扫描接口
import { native } from "./core";

export interface PathInfoResult {
  ok: boolean;
  exists: boolean;
  isDir: boolean;
  bytes: number;
  /**
   * bytes 是否只是**下限**（目录太大，后端数到时间上限就先返回了）。
   *
   * ⚠️ 必须区分「真的这么大」和「没数完」：后端给目录体积加了 2 秒上限
   *    （否则选 C:\Windows 这种目录会把 path_info 这次 IPC 拖死几分钟，
   *    弹窗永远停在「正在读目录…」）。超时时返回已经数到的字节数，
   *    并把 partial 置 true。界面应显示成「≥ X GB」，不能当成精确值去
   *    和剩余磁盘空间比较后提示「空间不足」—— 那是拿偏小的数字骗用户。
   */
  partial?: boolean;
  name: string;
  inLibrary: boolean;
  path?: string;
  /**
   * 这个路径是不是 Windows 快捷方式（.lnk）。
   *
   * 后端探测 .lnk 时会**先展开**：上面的 exists / isDir / bytes / path
   * 描述的都是它指向的目标，而不是那个 1KB 的 .lnk 文件本身。
   * 界面上要据此显示「快捷方式 → 真实目标」，否则用户会困惑
   * 「我选的明明是个快捷方式，怎么显示 454 KB / 另一个文件名」。
   */
  shortcut?: boolean;
  /** 展开出来的真实目标（只有 shortcut 为真时才有） */
  target?: string;
  /** 展开失败的原因（目标被删除 / 不是普通文件路径等） */
  linkMessage?: string;
  message: string;
}

/** 探测一个路径（重定向弹窗里显示「新路径是什么、多大」） */
export async function getPathInfo(path: string): Promise<PathInfoResult> {
  const r = await native.call<PathInfoResult>("path_info", path);
  return (
    r ?? {
      ok: false,
      exists: false,
      isDir: false,
      bytes: 0,
      partial: false,
      name: "",
      inLibrary: false,
      message: "当前不在桌面环境",
    }
  );
}

/** 批量检查卡片路径还在不在（失效卡片描红 + 全量体检） */
export async function checkPathsExist(
  paths: string[]
): Promise<{ ok: boolean; missing: string[]; offline?:string[]; checked: number; message: string }> {
  const r = await native.call<{ ok: boolean; missing: string[]; checked: number; message: string }>(
    "paths_exist",
    paths
  );
  return r ?? { ok: false, missing: [], checked: 0, message: "当前不在桌面环境" };
}

export interface DeleteLibraryResult {
  ok: boolean;
  /** 真删掉的路径（原样回传，方便前端统计） */
  removed: string[];
  /** 删失败的：路径 + 原因 */
  failed: Array<{ path: string; message: string }>;
  /** 跳过的：越界 / 已经不存在 / 参数不对 */
  skipped: string[];
  message: string;
}

/**
 * 删除 library 里的副本（删除分页时连带清理）。
 *
 * 后端只允许删 library 目录内的东西，越界路径会被跳过。
 */
export async function deleteLibraryPaths(paths: string[]): Promise<DeleteLibraryResult> {
  const r = await native.call<DeleteLibraryResult>("delete_library_paths", paths);
  return r ?? { ok: false, removed: [], failed: [], skipped: [], message: "当前不在桌面环境" };
}

export interface CopiedProgramResult {
  ok: boolean;
  /** library 里的副本绝对路径 */
  path: string;
  /**
   * 相对程序目录的路径（如 `library\tool.exe`）。
   * **卡片要存这个**：存绝对路径的话换台电脑盘符一变就全失效了。
   */
  rel: string;
  name: string;
  bytes?: number;
  /**
   * 如果传进来的是快捷方式，这里是原 .lnk 的路径。
   *
   * 后端会先把 lnk 展开成它真正指向的文件，再复制那个文件 ——
   * 所以 path / rel / name / bytes 描述的都是**展开后的真身**。
   * 界面可以据此提示「已把快捷方式展开成 xxx.exe 复制进来」。
   */
  expandedFrom?: string;
  message: string;
}

/**
 * 把程序复制进 程序根/library/。
 *
 * ⭐ 快捷方式（.lnk）现在**可以复制**：后端会先展开成真正指向的文件，
 *    再把那个文件复制进来（用户要求：「拷进来一份快捷方式，启动时用
 *    它真正代表的路径」—— 复制场景同理，复制真身才有意义）。
 *    只有展开失败（目标已删 / 指向目录）时才会返回 ok=false + 原因。
 */
export async function copyProgramToLibrary(source: string): Promise<CopiedProgramResult> {
  const r = await native.call<CopiedProgramResult>("copy_program_to_library", source);
  return r ?? { ok: false, path: "", rel: "", name: "", message: "当前不在桌面环境" };
}

export interface CopiedFolderResult {
  ok: boolean;
  dir: string;
  /** 副本目录相对程序根的路径（`library\\游戏名`） */
  rel: string;
  /** 同 rel，语义化命名：卡片靠它知道「副本根目录在哪」 */
  containerRel: string;
  name: string;
  /**
   * 入口文件在副本里的位置。传了 entryRel 且找到了才有值；
   * 整目录（entryRel 为空）时是 null。
   */
  entry: { name: string; path: string; rel: string } | null;
  /** 副本里扫到的 exe（**仅为兼容保留**，新流程用 listEntryCandidates） */
  exes: Array<{ name: string; path: string; rel: string }>;
  count: number;
  message: string;
}

/**
 * 把整个目录复制进 library，并解析出入口文件在副本里的位置。
 *
 * @param source   源目录绝对路径
 * @param entryRel 入口文件相对源目录的路径（`bin/game.exe`、`start.bat`）。
 *                 留空 = 卡片指向整个目录（资源目录走这条）。
 */
export async function copyFolderToLibrary(
  source: string,
  entryRel = ""
): Promise<CopiedFolderResult> {
  const r = await native.call<CopiedFolderResult>(
    "copy_folder_to_library",
    source,
    entryRel
  );
  return (
    r ?? {
      ok: false,
      dir: "",
      rel: "",
      containerRel: "",
      name: "",
      entry: null,
      exes: [],
      count: 0,
      message: "当前不在桌面环境",
    }
  );
}

/* ---- 扫目录里的「入口候选」（不限扩展名）--------------------------------- */

/** 一个候选入口 */
export interface EntryCandidate {
  /** 去掉扩展名的名字（`game.exe` → `game`） */
  name: string;
  /** 源目录里的绝对路径 */
  path: string;
  /** 相对源目录的路径（目前就是文件名） */
  rel: string;
  /** program = 双击能跑；script = 脚本/源码；other = 其它 */
  kind: "program" | "script" | "other";
  /** 小写扩展名（含点，如 `.exe`）；没有扩展名时空串 */
  ext: string;
  /** 字节数 */
  bytes: number;
  /**
   * 这一条是快捷方式时，它**展开后真正指向的路径**（后端解析出来的）。
   * 非快捷方式没有这个字段。界面用它显示「xxx.lnk → D:\\Games\\yyy.exe」，
   * 用户才不会挑到一个死链。
   */
  linkTarget?: string;
  /** 快捷方式的目标当前是否存在（false = 这是个死链，选中也起不来） */
  targetExists?: boolean;
  /** 展开失败的原因 */
  linkMessage?: string;
}

export interface EntryCandidatesResult {
  ok: boolean;
  items: EntryCandidate[];
  /** 目录里真实文件总数（可能远大于 items.length） */
  total: number;
  /** 因为超出 limit 没返回的数量 */
  hidden: number;
  truncated: boolean;
  message: string;
}

export const EMPTY_CANDIDATES: EntryCandidatesResult = {
  ok: false,
  items: [],
  total: 0,
  hidden: 0,
  truncated: false,
  message: "当前不在桌面环境",
};

/**
 * 扫一个目录，列出所有可以当入口的文件（**不限扩展名**）。
 *
 * 只扫一层、不递归 —— 真正的入口几乎总在根目录，递归下去会被素材文件淹没。
 * 后端按 program → script → other 排好序返回。
 */
export async function listEntryCandidates(
  dirPath: string,
  limit = 800
): Promise<EntryCandidatesResult> {
  const r = await native.call<EntryCandidatesResult>(
    "list_entry_candidates",
    dirPath,
    limit
  );
  return r ?? EMPTY_CANDIDATES;
}

/* ---- 复制进度（十几分钟的复制过程靠它显示进度条）------------------------- */

export interface CopyProgress {
  ok: boolean;
  active: boolean;
  label: string;
  doneBytes: number;
  totalBytes: number;
  doneFiles: number;
  totalFiles: number;
  /** 0~100；-1 = 总数未知（前端显示不确定进度） */
  percent: number;
  current: string;
  elapsed: number;
  /** 字节/秒 */
  speed: number;
  /** 预计剩余秒数；-1 = 算不出来 */
  eta: number;
  error: string;
}

export const EMPTY_PROGRESS: CopyProgress = {
  ok: false,
  active: false,
  label: "",
  doneBytes: 0,
  totalBytes: 0,
  doneFiles: 0,
  totalFiles: 0,
  percent: -1,
  current: "",
  elapsed: 0,
  speed: 0,
  eta: -1,
  error: "",
};

/** 读当前复制进度（前端每 500ms 左右轮询一次） */
export async function getCopyProgress(): Promise<CopyProgress> {
  const r = await native.call<CopyProgress>("get_copy_progress");
  return r ?? EMPTY_PROGRESS;
}

/* ---- 批量复制 ------------------------------------------------------------ */

export interface BatchCopyItem {
  source: string;
  entryRel: string;
  ok: boolean;
  rel: string;
  containerRel: string;
  name: string;
  entry: { name: string; path: string; rel: string } | null;
  message: string;
}

export interface BatchCopyResult {
  ok: boolean;
  items: BatchCopyItem[];
  done: number;
  failed: number;
  /** 超出一次性上限被跳过的数量 */
  skipped?: number;
  message: string;
}

/**
 * 批量复制多个目录进 library。
 *
 * 和逐个调 copyFolderToLibrary 的区别：**一项失败不中断**，
 * 失败项标 ok=false 继续下一个，最后统一返回（用户选的策略）。
 */
export async function batchCopyFolders(
  tasks: Array<{ source: string; entryRel: string; label?: string }>
): Promise<BatchCopyResult> {
  const r = await native.call<BatchCopyResult>("batch_copy_folders", tasks);
  return r ?? { ok: false, items: [], done: 0, failed: 0, message: "当前不在桌面环境" };
}

export interface CopiedFileEntry {
  /** 源文件绝对路径 */
  src: string;
  /** 副本在 library 里的相对路径（成功时非空，卡片要存这个） */
  rel: string;
  ok: boolean;
  message: string;
}

export interface CopiedFilesResult {
  ok: boolean;
  items: CopiedFileEntry[];
  copied: number;
  failed: number;
  /** 超出一次性上限而被跳过的数量 */
  skipped?: number;
  message: string;
}

/**
 * 批量把文件复制进 library（「导入目录 → 复制模式」用）。
 *
 * @param sources 文件绝对路径列表
 * @param base    这些文件的源根目录。传了它就把子目录结构一起复刻到 library 下，
 *                否则全部平铺（同名会自动加 (2)，用户会分不清哪个是哪个）。
 *
 * ⚠️ 单个文件失败不会让整批失败，失败的项在 `items` 里 `ok:false`。
 *    调用方只给 `ok:true` 的那些建卡片。
 */
export async function copyFilesToLibrary(
  sources: string[],
  base = ""
): Promise<CopiedFilesResult> {
  const r = await native.call<CopiedFilesResult>("copy_files_to_library", sources, base);
  return r ?? { ok: false, items: [], copied: 0, failed: 0, message: "当前不在桌面环境" };
}

export interface MappedDirEntry {
  ok: boolean;
  /** 副本在 library 里的相对路径（`library\\sub\\deep`） */
  rel: string;
  /** true = 这个目录已经被前面的批量文件复制铺好了，没有重复拷任何字节 */
  existed: boolean;
  message: string;
}

/**
 * 把一批源目录**映射**成 library 里已经存在的对应目录（纯查表，不复制）。
 *
 * 用途：「文件夹里的东西 → 复制」时，`copyFilesToLibrary` 已经按源目录结构
 * 把所有文件铺进 library 了。这时子目录卡只需要一个路径，**不需要再拷一遍内容**。
 *
 * 不去调 `copyFolderToLibrary` 的原因（实测）：
 *   4 层、5MB 的目录 → library 里变成 15MB / 15 个文件（膨胀 3 倍），
 *   根目录还多出 `lv0 (2)` 这种看不懂的重复副本，而且卡片指向的是第二份，
 *   用户删掉一份另一份还在，空间清不掉。
 */
export async function mapDirsToLibrary(
  base: string,
  dirs: string[],
  /**
   * 可选：所选文件夹**副本**在 library 里的相对路径（如 `library\\游戏 (2)`）。
   * folders 复制模式同名时副本会带 (2) 后缀，映射必须按这个真实落点来，
   * 否则第二次导入的目录卡会指到第一次的副本上。
   */
  destFolder = ""
): Promise<{ ok: boolean; items: Record<string, MappedDirEntry>; message: string }> {
  const r = await native.call<{
    ok: boolean;
    items: Record<string, MappedDirEntry>;
    message: string;
  }>("map_dirs_to_library", base, dirs, destFolder);
  return r ?? { ok: false, items: {}, message: "当前不在桌面环境" };
}

/** 把 library 内的绝对路径转成可被 <img>/<video> 加载的 URL */
export async function libraryUrl(path: string): Promise<{ ok: boolean; url: string; message: string }> {
  const r = await native.call<{ ok: boolean; url: string; message: string }>("library_url", path);
  return r ?? { ok: false, url: "", message: "当前不在桌面环境" };
}

/* ---- 缩略图（卡片图标：图片预览 / 视频首帧 / 系统文件图标） ---- */

export interface ThumbnailResult {
  ok: boolean;
  /** /user-thumbs/xxx.png，成功时非空 */
  url: string;
  /** 缓存的绝对路径 */
  path: string;
  width: number;
  height: number;
  message: string;
}

export const EMPTY_THUMB: ThumbnailResult = {
  ok: false,
  url: "",
  path: "",
  width: 0,
  height: 0,
  message: "当前不在桌面环境",
};

/**
 * 给一个文件生成缩略图。
 *
 * forceIcon=true 表示「只要系统图标，不要内容预览」——
 * dll / txt / md 这类文件本来就该显示图标（和资源管理器一致）。
 */
export async function makeThumbnail(
  path: string,
  size = 96,
  forceIcon = false
): Promise<ThumbnailResult> {
  const r = await native.call<ThumbnailResult>("make_thumbnail", path, size, forceIcon);
  return r ?? EMPTY_THUMB;
}

/**
 * 批量生成缩略图。
 *
 * 为什么需要批量：导入一个目录可能有几百个文件，逐个走 pywebview 的 IPC
 * 每次都有序列化开销，几百次往返会让界面明显卡顿。批量一次过去，后端循环。
 *
 * 返回的 items 以「原路径」为键。
 */
export async function makeThumbnailsBatch(
  paths: string[],
  size = 96,
  forceIconExts: string[] = []
): Promise<{ ok: boolean; items: Record<string, ThumbnailResult>; count: number; message: string }> {
  const r = await native.call<{
    ok: boolean;
    items: Record<string, ThumbnailResult>;
    count: number;
    message: string;
  }>("make_thumbnails_batch", paths, size, forceIconExts);
  return r ?? { ok: false, items: {}, count: 0, message: "当前不在桌面环境" };
}

/** 缩略图缓存占用情况（设置页展示 / 清理用） */
export async function getThumbnailCacheInfo(): Promise<{
  dir: string;
  count: number;
  bytes: number;
}> {
  const r = await native.call<{ dir: string; count: number; bytes: number }>(
    "thumbnail_cache_info"
  );
  return r ?? { dir: "", count: 0, bytes: 0 };
}

/** 清理缩略图缓存（不传天数 = 全清） */
export async function clearThumbnailCache(
  olderThanDays?: number
): Promise<{ ok: boolean; removed: number; freed: number; message: string }> {
  const r = await native.call<{ ok: boolean; removed: number; freed: number; message: string }>(
    "clear_thumbnail_cache",
    olderThanDays ?? null
  );
  return r ?? { ok: false, removed: 0, freed: 0, message: "当前不在桌面环境" };
}

/* ---- 目录扫描 / 刷新对比（导入向导 + 分页刷新用） ---- */

/** 目录里的一个条目 */
export interface DirEntry {
  name: string;
  path: string;
  /** 这个条目本身是不是目录 */
  isDir: boolean;
  /** 文件字节数（目录为 0，用 sizeOf 查递归体积） */
  size: number;
  /** 修改时间（秒级 Unix 时间戳） */
  mtime: number;
  /** 小写扩展名，如 ".jpg"（目录为空串） */
  ext: string;
  /** 相对源目录的路径（只有 diffDir 的 added 项有） */
  rel?: string;
}

export interface ScanDirResult {
  ok: boolean;
  path: string;
  name: string;
  /** 直接子项（目录在前、名字排序） */
  entries: DirEntry[];
  /** 直接子项里的文件数 */
  fileCount: number;
  /** 直接子项里的目录数 */
  dirCount: number;
  /** 递归：所有文件数 */
  totalFiles: number;
  /** 递归：所有目录数 */
  totalDirs: number;
  /** 递归全展开一共会有多少张卡片（文件 + 目录） */
  totalCards: number;
  /** 是否因为上限（项数/深度/耗时）而截断，截断时数字不完整 */
  truncated: boolean;
  message: string;
}

export const EMPTY_SCAN: ScanDirResult = {
  ok: false,
  path: "",
  name: "",
  entries: [],
  fileCount: 0,
  dirCount: 0,
  totalFiles: 0,
  totalDirs: 0,
  totalCards: 0,
  truncated: false,
  message: "当前不在桌面环境",
};

/**
 * 扫一个目录，拿到它的内容和递归统计。
 *
 * 导入向导靠它先算「如果全展开会有多少张卡」，再决定要不要警告用户。
 */
export async function scanDir(
  path: string,
  includeDescendants = true
): Promise<ScanDirResult> {
  const r = await native.call<ScanDirResult>("scan_dir", path, includeDescendants);
  return r ?? EMPTY_SCAN;
}

export interface DiffDirResult {
  ok: boolean;
  /** 目录里有、卡片里没有的（要新增） */
  added: DirEntry[];
  /** 卡片里有、目录里没有的（要移除） */
  removed: string[];
  /** 没变化的数量 */
  unchanged: number;
  truncated: boolean;
  message: string;
}

/**
 * 对比「目录现在的内容」和「分页里已有的卡片」，算出差异。
 *
 * depth: 1=只看直接子项，2=看一层子目录，0=无限递归。
 * 刷新功能就是拿这个结果去增删卡片。
 */
export async function diffDir(
  path: string,
  existing: string[],
  depth = 1
): Promise<DiffDirResult> {
  const r = await native.call<DiffDirResult>("diff_dir", path, existing, depth);
  return r ?? { ok: false, added: [], removed: [], unchanged: 0, truncated: false, message: "当前不在桌面环境" };
}

/** 批量查路径是否存在 / 体积多大 */
export async function pathStats(
  paths: string[]
): Promise<{
  ok: boolean;
  items: Record<string, { exists: boolean; isDir: boolean; size: number; mtime: number }>;
  count: number;
}> {
  const r = await native.call<{
    ok: boolean;
    items: Record<string, { exists: boolean; isDir: boolean; size: number; mtime: number }>;
    count: number;
  }>("path_stats", paths);
  return r ?? { ok: false, items: {}, count: 0 };
}
