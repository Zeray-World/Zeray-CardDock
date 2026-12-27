/**
 * 原生能力桥接（真实后端）
 *
 * 原 NexBox 用 Tauri 的 invoke() 调 Rust。本项目改用 pywebview，
 * 后端能力都挂在 window.pywebview.api 上，这里做统一封装。
 *
 * 用法：
 *   const r = await native.call("is_admin");
 *   const r = await native.call("check_nexbox_auto_start");
 *
 * 浏览器调试时（无 pywebview）返回 null，调用方自行降级。
 */

type NativeApi = Record<string, (...args: unknown[]) => Promise<unknown>>;

function getApi(): NativeApi | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { pywebview?: { api?: NativeApi } };
  return w.pywebview?.api ?? null;
}

/**
 * api 是否**已经填充了方法**。
 *
 * pywebview 注入分两步：先执行 api.js 建出 `window.pywebview = { api: {} }`，
 * 再由 finish.js 调 `_createApi(...)` 把 Python 方法逐个挂到 api 上。两步之间
 * api 是空对象 —— 此时只看「api 存在」会误判成「有后端」，随后
 * `native.call()` 找不到方法直接返回 null，界面给出
 * 「当前不在桌面环境」这类**假错误**（测速按钮可点但一点就报错、管理员状态判 false）。
 */
function hasApiMethods(api: NativeApi | null): api is NativeApi {
  if (!api) return false;
  try {
    return Object.keys(api).length > 0;
  } catch {
    return false;
  }
}

/** 是否运行在 pywebview 桌面环境（要求 api 方法已注入） */
export function hasNative(): boolean {
  return hasApiMethods(getApi());
}

/**
 * 等待并返回 pywebview 的 api 对象。
 *
 * pywebview 的 api 是页面加载完成后才注入的，直接读 window.pywebview.api
 * 很可能拿到 undefined，进而误判为「无后端」并回退到演示数据。
 * 所有需要真实后端的地方都应该用这个（而不是直接读 window.pywebview）。
 */
export async function getNativeApi(
  timeout = 3000
): Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> {
  const read = () => {
    if (typeof window === "undefined") return null;
    const w = window as unknown as {
      pywebview?: { api?: Record<string, (...args: unknown[]) => Promise<unknown>> };
    };
    const api = w.pywebview?.api ?? null;
    // 同 hasNative：api 空对象（_createApi 尚未跑）不能当成「已就绪」，
    // 否则调用方拿到空 api 会一路返回 null，被误判成「没有后端」。
    return hasApiMethods(api as NativeApi | null) ? api : null;
  };

  const existing = read();
  if (existing) return existing;

  return new Promise((resolve) => {
    let done = false;
    let timer = 0;
    const finish = (v: ReturnType<typeof read>) => {
      if (done) return;
      done = true;
      window.removeEventListener("pywebviewready", onReady);
      window.clearInterval(timer);
      resolve(v);
    };
    const onReady = () => finish(read());
    window.addEventListener("pywebviewready", onReady);
    // 轮询兜底：某些情况下 ready 事件早于我们的监听
    let tries = 0;
    timer = window.setInterval(() => {
      tries += 1;
      const a = read();
      if (a || tries * 100 >= timeout) finish(a);
    }, 100);
  });
}

/** 是否存在 pywebview 外壳（哪怕 api 方法还没挂上） */
function hasPywebviewShell(): boolean {
  if (typeof window === "undefined") return false;
  return !!(window as unknown as { pywebview?: unknown }).pywebview;
}

/**
 * 是否处于 WebView2 宿主里（pywebview 在 Windows 上就是用 WebView2 承载页面）。
 *
 * 为什么需要单独判断：pywebview 的注入顺序是「页面加载完成 → NavigationCompleted
 * → 起线程执行 api.js / finish.js 才出现 window.pywebview」。而前端 bundle 在
 * 缓存命中时可能在这之前就跑完了 React 首屏 effect，此时连 `window.pywebview`
 * 这个外壳都还不存在。
 *
 * 以前 getApiReady() 只看 hasPywebviewShell()，外壳不在就当成「浏览器调试」立刻
 * 返回 null —— 实测后果（用户反馈「启动第二次突然出现一堆测试卡片」）：
 *   第二次启动资源走缓存、JS 跑得更早 → 抢在注入之前调 load_app_data → 立刻
 *   返回 null → loadLaunchers 回落到 localStorage 里的旧镜像（以前测试留下的
 *   4 张垃圾卡），界面显示一堆无关卡片；更危险的是此时 healthy 仍为 true，
 *   只要用户随便点一下（切标签/收藏）就会把这堆垃圾整份写回 程序列表.json。
 *
 * WebView2 的 `window.chrome.webview` 由宿主在页面脚本执行前就注入，即使在
 * `window.pywebview` 还没出现时也能可靠判断「这是桌面外壳，不是普通浏览器」。
 */
function hasWebView2Host(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { chrome?: { webview?: unknown } };
  return !!w.chrome?.webview;
}

/** 是否运行在桌面外壳里（pywebview 对象已出现，或 WebView2 宿主已存在但 api 还没注入） */
export function isDesktopShell(): boolean {
  return hasPywebviewShell() || hasWebView2Host();
}

/**
 * 取「已就绪」的 api：
 * - 方法已注入 → 直接用
 * - 浏览器调试（压根没有 pywebview 外壳）→ 立刻返回 null，不制造无谓等待
 * - 外壳在、方法还没注入（pywebview 冷启动那几十毫秒）→ 等它注入再取
 *
 * 旧实现直接同步读 api，冷启动那次调用必然拿到空 api → 返回 null →
 * 界面报「当前不在桌面环境」，而调用方（如首页管理员状态）只跑一次，
 * 之后就再也不会纠正。
 */
/**
 * 共享的「等待 api 注入完成」in-flight promise。
 *
 * ⚠️ 为什么必须共享：`getApiReady` 以前每次调用都会自己走一遍 `getNativeApi(3000)`，
 *    各建一个轮询器、各等最多 3 秒。首屏会并发发起 loadLaunchers / dataStatus /
 *    checkPathsExist / getThumbnailCacheInfo 好几个调用 —— pywebview 的 api.js 已注入
 *    但 `_createApi` 还没跑完的那几十毫秒里，这些调用全部被推迟，而且是**各自**推迟。
 *    如果 `_createApi` 因后端异常永远不完成，每个调用都白等满 3 秒，
 *    界面像卡死却没有任何 loading 提示。共享一个 promise 后只等一次。
 */
let pendingNativeWait: Promise<NativeApi | null> | null = null;

async function getApiReady(): Promise<NativeApi | null> {
  const direct = getApi();
  if (hasApiMethods(direct)) return direct;
  // ⚠️ 不能只认 window.pywebview：WebView2 宿主里的 api 注入晚于页面首次执行，
  //    外壳还没出现 ≠ 浏览器调试。只要在 WebView2 宿主里就必须等 pywebviewready。
  if (!hasPywebviewShell() && !hasWebView2Host()) return null;
  if (!pendingNativeWait) {
    const p = getNativeApi(5000).then((api) => (api as NativeApi | null) ?? null);
    pendingNativeWait = p;
    // 等完之后清空，让「后端后来才起来」的场景还能重新尝试。
    // ⚠️ 必须比对 `pendingNativeWait === p`：如果这期间已经有新的等待被创建，
    //    无条件置 null 会把那个新的也清掉，下一次调用又要重新等 3 秒。
    void p.finally(() => {
      if (pendingNativeWait === p) pendingNativeWait = null;
    });
  }
  return pendingNativeWait;
}

export const native = {
  /** 调用后端方法；不存在或失败返回 null */
  async call<T = unknown>(method: string, ...args: unknown[]): Promise<T | null> {
    const api = await getApiReady();
    const fn = api?.[method];
    if (typeof fn !== "function") return null;
    try {
      return (await fn(...args)) as T;
    } catch (e) {
      console.warn(`[native] ${method} 调用失败`, e);
      return null;
    }
  },

  /** 调用后端方法，失败时返回调用方给的兜底值 */
  async callOr<T>(method: string, fallback: T, ...args: unknown[]): Promise<T> {
    const api = await getApiReady();
    const fn = api?.[method];
    if (typeof fn !== "function") return fallback;
    try {
      const r = (await fn(...args)) as T | null | undefined;
      return r === null || r === undefined ? fallback : r;
    } catch (e) {
      console.warn(`[native] ${method} 调用失败`, e);
      return fallback;
    }
  },
};

/* ------------------------------------------------------------------ */
/*                    具体能力封装（带类型）                            */
/* ------------------------------------------------------------------ */

/* ---- 自定义背景（图片 / 视频）---- */

export interface BackgroundFileResult {
  ok: boolean;
  /** 文件绝对路径（pick 时是用户原文件，copy 后是程序内副本） */
  path: string;
  name: string;
  size: number;
  /** 视频是 HEVC/H.265、已被后端自动转成 H.264 时为 true */
  converted?: boolean;
  message: string;
}

/**
 * 弹出原生对话框选一个背景图片 / 视频。
 * 只返回**用户原始文件**的信息，不复制。
 */
export async function pickBackgroundFile(
  kind: "image" | "video" = "image"
): Promise<BackgroundFileResult> {
  const r = await native.call<BackgroundFileResult>("pick_background_file", kind);
  return r ?? { ok: false, path: "", name: "", size: 0, message: "当前不在桌面环境" };
}

/**
 * 把选中的背景文件复制到程序数据目录，返回长期可用的副本路径。
 *
 * 为什么必须复制：用户选完就删原文件/移动/重命名很常见，
 * 直接引用原路径会导致「上次好好的壁纸这次打不开」。
 * 复制是纯磁盘操作，**不受浏览器 localStorage 配额限制**，
 * 所以 10MB 视频、几 GB 素材都能用（旧实现把图片转 base64 存 localStorage，最大只能 1MB）。
 */
export async function copyBackgroundAsset(
  source: string,
  kind: "image" | "video" = "image"
): Promise<BackgroundFileResult> {
  const r = await native.call<BackgroundFileResult>("copy_background_asset", source, kind);
  return r ?? { ok: false, path: "", name: "", size: 0, message: "当前不在桌面环境" };
}

/** 删除之前复制进来的背景文件（只允许删程序数据目录里的） */
export async function deleteBackgroundAsset(
  path: string
): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>(
    "delete_background_asset",
    path
  );
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

/* ---- 会话 / 设置持久化（存项目根目录的 JSON 文件）---- */
// 为什么不用 localStorage 当权威存储：
//   localStorage 埋在 项目根 .webview_data\EBWebView\Default\Local Storage\leveldb 里，
//   是个用户看不懂、也搬不走的二进制文件；而「会话」是用户最想自己掌控的数据。
//   改成项目根目录的 会话记录.json / 设置.json 之后，能直接看、直接备份、直接拷走。

export type AppDataKind = "settings" | "launchers";

/**
 * 读取会话/设置 JSON 字符串。返回 null 表示「没有数据」（首次启动）。
 * 浏览器环境（无 pywebview）直接返回 null，调用方回落到 localStorage。
 */
export async function loadAppData(kind: AppDataKind): Promise<string | null> {
  const r = await native.call<string>("load_app_data", kind);
  if (typeof r !== "string" || !r.trim()) return null;
  return r;
}

/**
 * 保存会话/设置到项目根目录。返回是否真的写成功。
 * 失败时调用方应回落到 localStorage，避免整份数据丢掉。
 */
export async function saveAppData(
  kind: AppDataKind,
  payload: string
): Promise<{ ok: boolean; path: string; bytes: number; message: string }> {
  const r = await native.call<{ ok: boolean; path: string; bytes: number; message: string }>(
    "save_app_data",
    kind,
    payload
  );
  return r ?? { ok: false, path: "", bytes: 0, message: "当前不在桌面环境" };
}

/** 数据文件健康状态（用来区分「没有文件」和「文件坏了」） */
export interface DataStatus {
  ok: boolean;
  /** 文件是否存在 */
  exists: boolean;
  bytes: number;
  /**
   * 能不能安全写盘。
   * false = 文件存在但读不出来（0 字节 / 编码坏 / JSON 坏），此时**禁止覆盖**，
   * 否则会把用户手改坏但还能抢救的内容彻底冲掉。
   */
  healthy: boolean;
  /** 坏文件已备份到哪（后端给；空串表示没备份成功） */
  quarantinePath: string;
  message: string;
}

/**
 * 询问后端：这份数据文件健康吗？
 *
 * 为什么要单独一个接口：`loadAppData` 对「文件不存在」和「文件坏了」都返回 null，
 * 前端无法分辨。而这两者的处理方式完全相反 —— 前者该用默认值正常写盘，
 * 后者必须进只读保护模式。分不清就会出现「一次解析失败 = 整份配置被空数据覆盖」。
 *
 * 拿不到接口（老后端 / 浏览器调试）时返回 `exists:false`，调用方按"文件不存在"
 * 正常处理，保持和以前一致的宽松行为。
 *
 * ⚠️ 注意区分两种失败：
 *   · 接口不存在（native.call 返回 null）→ 用下面的兜底值，视为"没文件"
 *   · 接口存在但返回 ok:false（文件被独占、stat 失败）→ **原样透传**，
 *     调用方会看到 exists:true + healthy:false 并进保护模式。
 *     如果这里把它也兜成 healthy:true，就又开了一条覆盖真文件的路径。
 */
export async function dataStatus(kind: AppDataKind): Promise<DataStatus | null> {
  const r = await native.call<DataStatus>("data_status", kind);
  if (r && typeof r === "object") return r;
  // null = 真的问不到后端（接口不存在 / 冷启动超时）。
  // 不能返回兜底对象：调用方会误以为「状态已知且文件不存在」，
  // 桌面端冷启动等待超时时就会跳过只读保护、把旧镜像当健康数据。
  return null;
}

/**
 * 把背景文件的绝对路径转成能直接给 `<img src>` / CSS `url()` 用的 URL。
 *
 * 背景文件存在 `程序根 backgrounds\`，不在 `dist/` 里，
 * 后端专门为它开了一条 `/user-backgrounds/*` 路由（见 main.py 的 QuietHandler）。
 *
 * ⚠️ 前缀必须是 `user-backgrounds`，**不能是 `backgrounds`** ——
 * `public/backgrounds/` 是构建时静态资源目录，
 * 两者撞车时自定义背景会被劫持成 404 破图（踩过）。
 *
 * 兼容旧数据：以前存的是 `data:image/...;base64,...`（base64 内联），
 * 那种直接原样返回（浏览器自己就能渲染），不用转换。
 */
export function backgroundAssetUrl(stored: string | null | undefined): string | null {
  if (!stored) return null;
  // 旧版 base64 dataURL：直接用
  if (stored.startsWith("data:")) return stored;
  // 已经是 URL（http/https/blob）：直接用
  if (/^(https?:|blob:|file:)/.test(stored)) return stored;
  // 本地绝对路径：取文件名，走后端的 /user-backgrounds/* 路由
  const name = stored.split(/[\\/]/).pop() ?? "";
  if (!name) return null;
  return `/user-backgrounds/${encodeURIComponent(name)}`;
}

/* ---- 本地 Wallpaper Engine 壁纸（作者自发布库 local-wallpapers）---- */

export interface WorkshopWallpaperItem {
  name: string;
  /** Steam 工坊里的原视频绝对路径（只读复用，不复制） */
  path: string;
  size?: number;
}

export interface WallpaperEngineScanResult {
  ok: boolean;
  /** not_installed / scan_failed / no_backend / error */
  code?: string;
  items: WorkshopWallpaperItem[];
  skipped: number;
  total: number;
  message: string;
  install?: string;
}

/** 调用后端 local_wallpapers 库扫描本机 Wallpaper Engine 工坊视频壁纸 */
export async function scanWallpaperEngine(): Promise<WallpaperEngineScanResult> {
  const r = await native.call<WallpaperEngineScanResult>("scan_wallpaper_engine");
  if (r && typeof r === "object") {
    const items = Array.isArray(r.items)
      ? r.items
          .filter((it): it is WorkshopWallpaperItem => !!it && typeof it.path === "string" && typeof it.name === "string")
          .map((it) => ({ name: it.name, path: it.path, size: typeof it.size === "number" ? it.size : 0 }))
      : [];
    return {
      ok: !!r.ok,
      code: r.code,
      items,
      skipped: Number.isFinite(Number(r.skipped)) ? Number(r.skipped) : 0,
      total: Number.isFinite(Number(r.total)) ? Number(r.total) : items.length,
      message: typeof r.message === "string" ? r.message : "",
      install: typeof r.install === "string" ? r.install : undefined,
    };
  }
  return {
    ok: false,
    code: "no_backend",
    items: [],
    skipped: 0,
    total: 0,
    message: "当前不在桌面环境，无法扫描本机 Wallpaper Engine 壁纸。",
  };
}

/** 工坊视频壁纸路径 → 本地只读服务 URL（后端校验必须位于工坊 431960 目录内） */
export function workshopWallpaperUrl(stored: string | null | undefined): string | null {
  if (!stored) return null;
  return `/workshop-wallpapers?path=${encodeURIComponent(stored)}`;
}

/* ---- 已下载工坊壁纸（复制进程序根 wallpapers/）---- */

export interface DownloadedWallpaper {
  id: string;
  name: string;
  /** wallpapers/ 里的相对文件名（整个程序文件夹拷走 / 改名都不失效） */
  file: string;
  /** 来源：Steam 工坊原视频路径（只用于判断「这张卡片是否已下载」，可空） */
  sourcePath: string;
  size: number;
  addedAt: number;
}

export interface WallpaperDownloadStartResult {
  ok: boolean;
  code?: string;
  job_id: string;
  file: string;
  name: string;
  size: number;
  /** true = 同内容哈希文件已存在，直接复用 */
  reused: boolean;
  message: string;
}

export interface WallpaperDownloadProgress {
  ok: boolean;
  job_id: string;
  state: "copying" | "converting" | "done" | "error" | "cancelled" | "missing";
  stage: string;
  percent: number;
  bytes: number;
  total: number;
  file: string;
  name: string;
  size: number;
  message: string;
}

/** 已下载壁纸相对文件名 → 本地只读播放 URL（后端只允许 wallpapers/ 内文件） */
export function downloadedWallpaperUrl(file: string | null | undefined): string | null {
  if (!file) return null;
  return `/user-wallpapers/${encodeURIComponent(file)}`;
}

/** 开始把工坊壁纸下载（复制）进程序 wallpapers/，立刻返回任务 id，用轮询接口看进度 */
export async function startWallpaperDownload(
  source: string,
  name: string
): Promise<WallpaperDownloadStartResult> {
  const r = await native.call<WallpaperDownloadStartResult>("start_wallpaper_download", source, name);
  if (r && typeof r === "object") {
    return {
      ok: !!r.ok,
      code: r.code,
      job_id: typeof r.job_id === "string" ? r.job_id : "",
      file: typeof r.file === "string" ? r.file : "",
      name: typeof r.name === "string" ? r.name : name,
      size: Number.isFinite(Number(r.size)) ? Number(r.size) : 0,
      reused: !!r.reused,
      message: typeof r.message === "string" ? r.message : "",
    };
  }
  return {
    ok: false,
    code: "no_backend",
    job_id: "",
    file: "",
    name,
    size: 0,
    reused: false,
    message: "当前不在桌面环境，无法下载壁纸",
  };
}

export async function getWallpaperDownloadProgress(jobId: string): Promise<WallpaperDownloadProgress> {
  const r = await native.call<WallpaperDownloadProgress>("get_wallpaper_download_progress", jobId);
  if (r && typeof r === "object") {
    return {
      ok: !!r.ok,
      job_id: typeof r.job_id === "string" ? r.job_id : jobId,
      state: (r.state as WallpaperDownloadProgress["state"]) || "missing",
      stage: typeof r.stage === "string" ? r.stage : "",
      percent: Number.isFinite(Number(r.percent)) ? Number(r.percent) : 0,
      bytes: Number.isFinite(Number(r.bytes)) ? Number(r.bytes) : 0,
      total: Number.isFinite(Number(r.total)) ? Number(r.total) : 0,
      file: typeof r.file === "string" ? r.file : "",
      name: typeof r.name === "string" ? r.name : "",
      size: Number.isFinite(Number(r.size)) ? Number(r.size) : 0,
      message: typeof r.message === "string" ? r.message : "",
    };
  }
  return {
    ok: false,
    job_id: jobId,
    state: "missing",
    stage: "",
    percent: 0,
    bytes: 0,
    total: 0,
    file: "",
    name: "",
    size: 0,
    message: "当前不在桌面环境，无法查询下载进度",
  };
}

export async function cancelWallpaperDownload(jobId: string): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("cancel_wallpaper_download", jobId);
  return r && typeof r === "object" ? { ok: !!r.ok, message: r.message || "" } : { ok: false, message: "当前不在桌面环境" };
}

export async function deleteDownloadedWallpaper(fileName: string): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("delete_downloaded_wallpaper", fileName);
  return r && typeof r === "object" ? { ok: !!r.ok, message: r.message || "" } : { ok: false, message: "当前不在桌面环境" };
}

export async function validateDownloadedWallpapers(
  items: DownloadedWallpaper[]
): Promise<{ ok: boolean; items: DownloadedWallpaper[] }> {
  const r = await native.call<{ ok: boolean; items: DownloadedWallpaper[] }>("validate_downloaded_wallpapers", items);
  if (r && typeof r === "object" && r.ok && Array.isArray(r.items)) {
    return { ok: true, items: r.items };
  }
  return { ok: false, items };
}

/* ---- 候选音乐（MP3 复制到程序根 audio/）---- */

export interface AudioAddResult {
  ok: boolean;
  cancelled?: boolean;
  /** cancelled / pick_failed / bad_name / not_mp3 / not_writable / copy_failed / missing */
  code?: string;
  file?: string;
  name?: string;
  size?: number;
  message?: string;
}

export interface AudioFolderAddResult {
  ok: boolean;
  cancelled?: boolean;
  code?: string;
  items: Array<{ file: string; name: string; size: number }>;
  added: number;
  skipped_non_mp3: number;
  skipped_bad_name: Array<{ name: string; reason: string }>;
  failed: Array<{ name: string; message: string }>;
  message: string;
  folder?: string;
}

/** 一步完成：弹窗选一首 MP3 并直接复制进程序根 audio/（一次 IPC，比分开调用更快） */
export async function pickAndCopyAudioFile(): Promise<AudioAddResult> {
  const r = await native.call<AudioAddResult>("pick_and_copy_audio_file");
  return (
    r ?? {
      ok: false,
      code: "no_backend",
      message: "当前不在桌面环境，无法添加音乐",
    }
  );
}

/** 一步完成：弹窗选文件夹 + 批量把里面所有 MP3 复制进 audio/，并返回成功/跳过统计 */
export async function pickAndCopyAudioFolder(): Promise<AudioFolderAddResult> {
  const r = await native.call<AudioFolderAddResult>("pick_and_copy_audio_folder");
  return (
    r ?? {
      ok: false,
      code: "no_backend",
      items: [],
      added: 0,
      skipped_non_mp3: 0,
      skipped_bad_name: [],
      failed: [],
      message: "当前不在桌面环境，无法批量添加音乐",
    }
  );
}

export async function deleteAudioAsset(fileName: string): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("delete_audio_asset", fileName);
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

/** 候选音乐相对文件名 → 本地只读播放 URL */
export function audioAssetUrl(file: string | null | undefined): string | null {
  if (!file) return null;
  return `/user-audio/${encodeURIComponent(file)}`;
}

/* ---- 灵动岛常驻（窗口置顶） ---- */
export interface AlwaysOnTopResult {
  /** 操作是否成功（区别于「操作后的置顶状态」） */
  ok: boolean;
  /** 操作后窗口的真实置顶状态 */
  enabled: boolean;
  /** 失败原因（成功时为空） */
  message?: string;
}

/**
 * 设置窗口置顶，返回操作结果。
 *
 * 注意后端返回的是 {ok, enabled, message}，其中 enabled 是**置顶状态**：
 * 取消置顶成功时 enabled 天然是 false，不能拿它当成功标志
 * （历史 Bug：以前直接返回状态，导致每次「取消」都被判失败、开关点不动）。
 */
export async function setAlwaysOnTop(enabled: boolean): Promise<AlwaysOnTopResult> {
  const r = await native.call<AlwaysOnTopResult>("set_always_on_top", enabled);
  if (!r || typeof r !== "object") {
    // 后端不存在或调用抛异常：native.call 已 console.warn，这里给出明确失败
    return { ok: false, enabled: false, message: "当前不在桌面环境，无法设置窗口置顶" };
  }
  return {
    ok: !!r.ok,
    enabled: !!r.enabled,
    message: r.message,
  };
}

/** 读取后端真实的置顶状态（用于启动时校准开关显示） */
export async function getAlwaysOnTop(): Promise<boolean> {
  const r = await native.call<boolean>("get_always_on_top");
  return !!r;
}

/* ---- 程序名（任务栏 / 托盘显示）---- */

/** 设置程序自定义名称：同步更新窗口标题（任务栏显示 / Alt-Tab）与托盘提示；传空 = 恢复默认 */
export async function setAppDisplayName(name: string): Promise<{ ok: boolean; name: string; message: string }> {
  const r = await native.call<{ ok: boolean; name: string; message: string }>("set_app_display_name", name);
  if (r && typeof r === "object") {
    return {
      ok: !!r.ok,
      name: typeof r.name === "string" ? r.name : "",
      message: typeof r.message === "string" ? r.message : "",
    };
  }
  return { ok: false, name: "", message: "当前不在桌面环境，无法设置程序名" };
}

export async function getAppDisplayName(): Promise<string> {
  const r = await native.call<string>("get_app_display_name");
  return typeof r === "string" ? r : "";
}

/* ---- 程序右键（托盘）菜单配置同步 ---- */

export interface TrayMenuEntryPayload {
  id?: string;
  name: string;
  path: string;
  kind?: string;
  args?: string;
  workDir?: string;
  admin?: boolean;
  isDir?: boolean;
}

export interface TrayMenuPayload {
  openLabel: string;
  exitLabel: string;
  showFavorites: boolean;
  favorites: TrayMenuEntryPayload[];
  showRecent: boolean;
  recent: TrayMenuEntryPayload[];
  showCustom: boolean;
  custom: TrayMenuEntryPayload[];
}

/** 把当前右键菜单配置（含解析好的收藏 / 最近 / 自定义入口条目）推给后端托盘菜单 */
export async function setTrayMenuConfig(payload: TrayMenuPayload): Promise<{ ok: boolean; groups?: number }> {
  const r = await native.call<{ ok: boolean; groups?: number; message?: string }>("set_tray_menu_config", payload);
  return r && typeof r === "object" ? { ok: !!r.ok, groups: r.groups } : { ok: false };
}

/* ---- 全屏（铺满整屏含任务栏）---- */

export interface FullscreenStateResult {
  ok: boolean;
  fullscreen: boolean;
  message: string;
}

/** 开关全屏模式：铺满整块屏幕（含任务栏区域） */
export async function setFullscreenState(enabled: boolean): Promise<FullscreenStateResult> {
  const r = await native.call<FullscreenStateResult>("set_fullscreen", enabled);
  if (r && typeof r === "object") {
    return {
      ok: !!r.ok,
      fullscreen: !!r.fullscreen,
      message: typeof r.message === "string" ? r.message : "",
    };
  }
  return { ok: false, fullscreen: false, message: "当前不在桌面环境，无法切换全屏" };
}

export async function getFullscreenState(): Promise<{ fullscreen: boolean }> {
  const r = await native.call<{ ok: boolean; fullscreen: boolean }>("get_fullscreen_state");
  if (r && typeof r === "object") return { fullscreen: !!r.fullscreen };
  return { fullscreen: false };
}

/* ---- 全局热键（设置 → 高级）---- */

export interface GlobalHotkeyResult {
  combo: string;
  ok: boolean;
  message: string;
}

export interface GlobalHotkeysResponse {
  ok: boolean;
  supported: boolean;
  combos: string[];
  results: GlobalHotkeyResult[];
  message?: string;
}

/** 读取当前全局热键绑定与各组合注册状态 */
export async function getGlobalHotkeys(): Promise<GlobalHotkeysResponse> {
  const r = await native.call<Partial<GlobalHotkeysResponse>>("get_global_hotkeys");
  if (!r || typeof r !== "object") {
    return {
      ok: false,
      supported: false,
      combos: [],
      results: [],
      message: "当前不在桌面环境，无法读取全局热键",
    };
  }
  return {
    ok: !!r.ok,
    supported: !!r.supported,
    combos: Array.isArray(r.combos) ? r.combos.filter((c): c is string => typeof c === "string") : [],
    results: Array.isArray(r.results) ? (r.results as GlobalHotkeyResult[]) : [],
    message: r.message || "",
  };
}

/** 更新全局热键绑定（只用于唤出 / 隐藏主窗口；每个组合单独返回注册结果） */
export async function setGlobalHotkeys(combos: string[]): Promise<GlobalHotkeysResponse> {
  const r = await native.call<Partial<GlobalHotkeysResponse>>("set_global_hotkeys", combos);
  if (!r || typeof r !== "object") {
    return {
      ok: false,
      supported: false,
      combos: [],
      results: [],
      message: "当前不在桌面环境，无法设置全局热键",
    };
  }
  return {
    ok: !!r.ok,
    supported: !!r.supported,
    combos: Array.isArray(r.combos) ? r.combos.filter((c): c is string => typeof c === "string") : [],
    results: Array.isArray(r.results) ? (r.results as GlobalHotkeyResult[]) : [],
    message: r.message || "",
  };
}

/** 录制热键时临时挂起 / 恢复后端全局热键触发（避免按下旧组合直接触发隐藏窗口） */
export async function setHotkeySuspended(suspended: boolean): Promise<boolean> {
  const r = await native.call<{ ok: boolean }>("set_hotkey_suspended", suspended);
  return !!r?.ok;
}

export interface MainLogReadResult {
  ok: boolean;
  text: string;
  path: string;
  size: number;
  message?: string;
}

export async function readMainLog(lines = 300): Promise<MainLogReadResult> {
  const r = await native.call<MainLogReadResult>("read_main_log", lines);
  return r ?? { ok: false, text: "", path: "", size: 0, message: "当前不在桌面环境" };
}

export async function clearMainLog(): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("clear_main_log");
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

export async function openMainLogFolder(): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("open_main_log_folder");
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

export async function openMainLogFile(): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("open_main_log_file");
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

/* ---- 首页「我的程序」：启动器相关 --------------------------------- */

export interface PickProgramResult {
  ok: boolean;
  path: string;
  /** 去掉扩展名的文件名，直接当默认显示名 */
  name: string;
  dir: string;
  message: string;
}

/** 弹原生对话框选一个要启动的程序 / 快捷方式；mode="any" 时放开所有文件类型 */
export async function pickProgramFile(mode: "program" | "any" = "program"): Promise<PickProgramResult> {
  const r = await native.call<PickProgramResult>("pick_program_file", mode);
  return r ?? { ok: false, path: "", name: "", dir: "", message: "当前不在桌面环境" };
}

export interface SavedIconResult {
  ok: boolean;
  /** 形如 /user-icons/xxx.png，可直接给 <img src> 用 */
  url: string;
  path: string;
  message: string;
}

/** 把选好的图片复制进程序目录 icons/，返回可在界面里加载的 URL */
export async function saveLauncherIcon(source: string): Promise<SavedIconResult> {
  const r = await native.call<SavedIconResult>("save_launcher_icon", source);
  return r ?? { ok: false, url: "", path: "", message: "当前不在桌面环境" };
}

/** 从 exe 里抽图标（后端用 PowerShell 缓存成 png）。抽不到不算错误。 */
export async function extractProgramIcon(
  program: string
): Promise<{ ok: boolean; url: string; message: string }> {
  const r = await native.call<{ ok: boolean; url: string; message: string }>(
    "extract_program_icon",
    program
  );
  return r ?? { ok: false, url: "", message: "当前不在桌面环境" };
}

export interface AppIconResult {
  ok: boolean;
  /** 当前用的是不是用户自定义图标 */
  custom?: boolean;
  /** 当前图标文件（根目录的 .ico） */
  path?: string;
  /** 96px PNG data URL，用于设置页预览 */
  preview?: string;
  message?: string;
}

/** 读取当前程序图标（托盘 / 任务栏） */
export async function getAppIcon(): Promise<AppIconResult> {
  const r = await native.call<AppIconResult>("get_app_icon");
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

/** 用户选了一张图片：后端转成根目录的 .ico 并立刻应用 */
export async function setAppIcon(imagePath: string): Promise<AppIconResult> {
  const r = await native.call<AppIconResult>("set_app_icon", imagePath);
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

/** 恢复默认图标（删除自定义 .ico） */
export async function resetAppIcon(): Promise<AppIconResult> {
  const r = await native.call<AppIconResult>("reset_app_icon");
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

/**
 * 删除 icons/ 里不再被任何卡片引用的图标文件。
 *
 * 从 exe 抽出来的图标会缓存成 `icons/exe_<hash>.png`；卡片删掉后没人引用，
 * 但文件会永远留在 icons/ 里。调用方负责先算出「删除后确实没人用」的那些 URL。
 */
export async function deleteIconAssets(
  urls: string[]
): Promise<{ ok: boolean; removed: string[]; failed: Array<{ url: string; message: string }>; message: string }> {
  const r = await native.call<{
    ok: boolean;
    removed: string[];
    failed: Array<{ url: string; message: string }>;
    message: string;
  }>("delete_icon_assets", urls);
  return r ?? { ok: false, removed: [], failed: [], message: "当前不在桌面环境" };
}

/** 启动程序（走 ShellExecute，.lnk / 带空格路径 / 需要 UAC 的 exe 都能起） */
export async function launchProgram(
  path: string,
  opts?: { args?: string; workDir?: string; admin?: boolean }
): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>(
    "launch_program",
    path,
    opts?.args ?? "",
    opts?.workDir ?? "",
    opts?.admin === true
  );
  return r ?? { ok: false, message: "当前不在桌面环境，无法启动程序" };
}

/** 在资源管理器里打开所在文件夹并选中该文件 */
export interface RevealInFolderResult {
  ok: boolean;
  message: string;
  /** 目标不存在、已退化成打开父目录（界面必须提示，不能当成正常成功） */
  degraded?: boolean;
  /** 实际打开的目录 */
  opened?: string;
}

export async function revealInFolder(path: string): Promise<RevealInFolderResult> {
  const r = await native.call<RevealInFolderResult>("reveal_in_folder", path);
  return r ?? { ok: false, message: "当前不在桌面环境，无法打开文件夹" };
}

/** 直接在资源管理器里打开一个目录（备份面板的「打开路径」用） */
/**
 * 在资源管理器里打开一个**目录本身**（进去看到里面）。
 *
 * ⚠️ 和 `revealInFolder` 不是一回事，别混用：
 *   openFolder(dir)       → `explorer <dir>`      直接进入 dir
 *   revealInFolder(dir)   → `explorer /select,`   停在 dir 的**父目录**并选中 dir
 *
 * 点「文件夹卡片」必须用这个：用户要的是进到那个目录里去，
 * 不是回到它的上一层去选中它（那是"在文件夹中打开"的语义）。
 */
export interface OpenFolderResult {
  ok: boolean;
  message: string;
  /** 目标不存在、已退化成打开父目录（界面必须提示，不能当成正常成功） */
  degraded?: boolean;
  /** 实际打开的目录 */
  opened?: string;
}

export async function openFolder(path: string): Promise<OpenFolderResult> {
  const r = await native.call<OpenFolderResult>("open_folder", path);
  return r ?? { ok: false, message: "当前不在桌面环境，无法打开文件夹" };
}

/* ---- 删除 / 重定向的备份（可一键回滚）---- */

export interface BackupItem {
  cards?:any[];
  id: string;
  dir: string;
  name: string;
  originalName: string;
  /** "delete" = 删除时备份；"redirect" = 重定向时备份 */
  reason: string;
  /** 毫秒时间戳 */
  createdAt: number;
  bytes: number;
  kind: "file" | "dir";
  restoreRel: string;
  /** 是不是压缩备份（zip / 7z） */
  archive?: boolean;
  archiveFormat?: string;
  /** 压缩包本体的体积（bytes 仍是原始体积） */
  archiveBytes?: number;
  archiveTool?: string;
}

export interface BackupResult {
  ok: boolean;
  id: string;
  dir: string;
  name: string;
  bytes: number;
  message: string;
  archive?: boolean;
  archiveFormat?: string;
  archiveBytes?: number;
}

/** 备份压缩格式：none = 直接移动（同卷秒完成） */
export type BackupArchiveFormat = "none" | "zip" | "7z";

/**
 * 备份 library 里的一个文件 / 目录（删除、重定向之前调用）。
 * 后端是 move 到 backups/（同卷重命名；跨卷时退化成带进度的复制，见 main.py）。
 *
 * opts.archive 传 "zip" / "7z" 时，后端会先生成压缩包再删源文件；
 * 找不到压缩工具时返回 ok=false，message 里会说明要装什么。
 *
 * reason 会原样写进备份的 backup.json，在「设置 → 高级 → 备份」里显示给用户看，
 * 所以这里放宽成字符串：多一个「删整页」之类的来源时不必再改类型。
 */
export async function backupPath(
  source: string,
  reason: "delete" | "delete-page" | "redirect",
  label = "",
  opts?: { archive?: BackupArchiveFormat;cards?:any[] }
): Promise<BackupResult> {
  const archive = opts?.archive ?? "none";
  const r = await native.call<BackupResult>("backup_path", source, reason, label, archive,opts?.cards||[]);
  return r ?? { ok: false, id: "", dir: "", name: "", bytes: 0, message: "当前不在桌面环境" };
}

/** 列出所有备份（设置 → 高级 的备份面板） */
export async function listBackups(): Promise<{ ok: boolean; items: BackupItem[]; message: string }> {
  const r = await native.call<{ ok: boolean; items: BackupItem[]; message: string }>("list_backups");
  return r ?? { ok: false, items: [], message: "当前不在桌面环境" };
}

/** 把一份备份放回 library */
export async function restoreBackup(
  backupId: string
): Promise<{ ok: boolean; path: string; rel?: string; restoreRel?: string; message: string }> {
  const r = await native.call<{
    ok: boolean;
    path: string;
    rel?: string;
    restoreRel?: string;
    message: string;
  }>("restore_backup", backupId);
  return r ?? { ok: false, path: "", message: "当前不在桌面环境" };
}

/** 删掉一份或多份备份（不可恢复） */
export async function deleteBackups(
  ids: string[]
): Promise<{ ok: boolean; removed: string[]; failed: Array<{ id: string; message: string }>; message: string }> {
  const r = await native.call<{
    ok: boolean;
    removed: string[];
    failed: Array<{ id: string; message: string }>;
    message: string;
  }>("delete_backups", ids);
  return r ?? { ok: false, removed: [], failed: [], message: "当前不在桌面环境" };
}

/* ---- 备份压缩：可用格式探测 / 安装第三方后端 -------------------------- */

export interface ArchiveFormatStatus {
  format: string;
  available: boolean;
  /** builtin = Python 内置；7z / bandizip / py7zr = 具体后端 */
  kind: string;
  tool: string;
  label: string;
  message: string;
}

export interface ArchiveToolsStatus {
  ok: boolean;
  formats: ArchiveFormatStatus[];
  message: string;
}

/** 探测系统里有哪些可用的压缩工具（设置页显示「已找到 7-Zip」之类的状态） */
export async function getArchiveTools(): Promise<ArchiveToolsStatus> {
  const r = await native.call<ArchiveToolsStatus>("archive_tools_status");
  return r ?? { ok: false, formats: [], message: "当前不在桌面环境" };
}

/** 安装 7z 的第三方后端 py7zr（可能要几十秒，调用方要显示 loading） */
export async function installArchiveBackend(): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("install_archive_backend");
  return r ?? { ok: false, message: "当前不在桌面环境" };
}

/* ---- 磁盘空间 / 路径探测 / 失效检查 --------------------------------- */

export interface DiskSpaceResult {
  ok: boolean;
  enough: boolean;
  /** -1 表示读不到 */
  free: number;
  need: number;
  message: string;
}

/** 复制前先看磁盘够不够（用户明确要求：拷 2GB 游戏前先检查） */
export async function checkDiskSpace(targetDir: string, needBytes: number): Promise<DiskSpaceResult> {
  const r = await native.call<DiskSpaceResult>("check_disk_space", targetDir, needBytes);
  // 检查本身失败时不要拦人：默认 enough=true，让复制自己去报错
  return r ?? { ok: false, enough: true, free: -1, need: needBytes, message: "当前不在桌面环境" };
}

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

/** 弹原生对话框选一个目录（「复制目录」用） */
export async function pickFolder(): Promise<{
  ok: boolean;
  path: string;
  name: string;
  message: string;
}> {
  const r = await native.call<{ ok: boolean; path: string; name: string; message: string }>(
    "pick_folder"
  );
  return r ?? { ok: false, path: "", name: "", message: "当前不在桌面环境" };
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

const EMPTY_CANDIDATES: EntryCandidatesResult = {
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

const EMPTY_PROGRESS: CopyProgress = {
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

const EMPTY_THUMB: ThumbnailResult = {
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

const EMPTY_SCAN: ScanDirResult = {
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

/* ---- 管理员权限 / 一键提权（仅 Windows） ---- */
export async function isAdmin(): Promise<boolean> {
  const r = await native.call<boolean>("is_admin");
  return !!r;
}

export interface ElevateResult {
  ok: boolean;
  already?: boolean;
  message: string;
}

/** 以管理员身份重启（会弹 UAC）。成功后当前窗口会被自动关闭。 */
export async function restartAsAdmin(): Promise<ElevateResult> {
  const r = await native.call<ElevateResult>("restart_as_admin");
  return r ?? { ok: false, message: "当前不在桌面环境，无法提权" };
}

/* ---- 开机自启（设置 → 通用） ---- */
export interface AutoStartStatus {
  ok: boolean;
  /** 当前系统是否支持（非 Windows 为 false） */
  supported: boolean;
  enabled: boolean;
  minimizedStart: boolean;
  message: string;
}

/** 查询开机自启状态；后端不可用时返回 null（前端据此禁用开关并提示「不支持」）。 */
export async function getAutoStart(): Promise<AutoStartStatus | null> {
  return native.call<AutoStartStatus>("check_nexbox_auto_start");
}

/** 写入 / 删除开机自启项；后端不可用时返回 null。 */
export async function setAutoStart(
  enable: boolean,
  minimizedStart = false
): Promise<{ ok: boolean; enabled: boolean; message: string } | null> {
  return native.call<{ ok: boolean; enabled: boolean; message: string }>(
    "set_nexbox_auto_start",
    enable,
    minimizedStart
  );
}

/* ---- 系统用户名（首页默认问候语用） ---- */
export async function getSystemUsername(): Promise<string> {
  const r = await native.call<string>("get_system_username");
  return typeof r === "string" && r.trim() ? r.trim() : "User";
}

/* ---- 启动次数 & 求 Star 弹窗（关于页 / 启动统计.json） ---- */
export interface LaunchStats {
  ok: boolean;
  /** 已启动次数（从 1 开始累加） */
  count: number;
  /** 用户点过「点过啦」：以后永远不再弹 */
  done: boolean;
  /** 用户点过蓝色项目链接：以后永远不再弹 */
  opened: boolean;
  /** 上次已弹过的里程碑（3 / 20 / 100） */
  lastMilestone: number;
  /** 本次是否应弹出求 Star 弹窗 */
  shouldShow: boolean;
  /** 本次命中的里程碑次数 */
  milestone: number;
  message: string;
}

/**
 * 读取 / 更新启动统计。
 * action: "check"（只读）| "on_launch"（本次启动 +1，命中 3/20/100 时 shouldShow=true）
 *         | "later"（下次再说）| "done"（点过啦，永久不再弹）| "opened"（点过链接，永久不再弹）
 * 后端不可用时返回 null，调用方静默跳过（浏览器调试不弹）。
 */
export async function launchStats(action: string = "check"): Promise<LaunchStats | null> {
  return native.call<LaunchStats>("launch_stats", action);
}

/** 用系统默认浏览器打开 http/https 链接（后端 os.startfile）。 */
export async function openUrl(url: string): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("open_url", url);
  return r ?? { ok: false, message: "当前不在桌面环境，无法打开链接" };
}

/* ---- 优化：背景视频压缩（1080P + 指定帧率）---- */

export interface CompressibleVideoItem {
  id: string;
  kind: "background" | "wallpaper";
  /** background: 绝对路径；wallpaper: wallpapers/ 里的相对文件名 */
  target: string;
  name: string;
  /** 该视频在前端常驻 <video> 里的标识（background = 绝对路径，wallpaper = wpdl://file） */
  playingKey: string;
  size: number;
  ext: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  compressible: boolean;
  reason: string;
}

export interface VideoCompressProgress {
  ok: boolean;
  job_id: string;
  state: "running" | "done" | "error" | "cancelled" | "missing";
  percent: number;
  name: string;
  kind: string;
  target: string;
  old_size: number;
  new_size: number;
  fps: number;
  message: string;
}

export async function scanCompressibleVideos(): Promise<{
  ok: boolean;
  ffmpeg: boolean;
  items: CompressibleVideoItem[];
  message?: string;
}> {
  const r = await native.call<{ ok: boolean; ffmpeg: boolean; items: CompressibleVideoItem[]; message?: string }>(
    "scan_compressible_videos"
  );
  if (r && typeof r === "object" && Array.isArray(r.items)) {
    return {
      ok: !!r.ok,
      ffmpeg: !!r.ffmpeg,
      items: r.items.map((it) => ({
        ...it,
        size: Number(it.size) || 0,
        width: Number(it.width) || 0,
        height: Number(it.height) || 0,
        fps: Number(it.fps) || 0,
        duration: Number(it.duration) || 0,
        compressible: !!it.compressible,
        reason: typeof it.reason === "string" ? it.reason : "",
      })),
    };
  }
  return { ok: false, ffmpeg: false, items: [], message: "当前不在桌面环境，无法扫描可压缩视频" };
}

export async function startVideoCompress(
  kind: string,
  target: string,
  fps: number
): Promise<{ ok: boolean; job_id: string; name: string; old_size: number; fps: number; message: string }> {
  const r = await native.call<{ ok: boolean; job_id: string; name: string; old_size: number; fps: number; message: string }>(
    "start_video_compress",
    kind,
    target,
    fps
  );
  if (r && typeof r === "object") {
    return {
      ok: !!r.ok,
      job_id: typeof r.job_id === "string" ? r.job_id : "",
      name: typeof r.name === "string" ? r.name : "",
      old_size: Number(r.old_size) || 0,
      fps: Number(r.fps) || fps,
      message: typeof r.message === "string" ? r.message : "",
    };
  }
  return { ok: false, job_id: "", name: "", old_size: 0, fps, message: "当前不在桌面环境，无法压缩视频" };
}

export async function getVideoCompressProgress(jobId: string): Promise<VideoCompressProgress> {
  const r = await native.call<VideoCompressProgress>("get_video_compress_progress", jobId);
  if (r && typeof r === "object") {
    return {
      ok: !!r.ok,
      job_id: typeof r.job_id === "string" ? r.job_id : jobId,
      state: (r.state as VideoCompressProgress["state"]) || "missing",
      percent: Number.isFinite(Number(r.percent)) ? Number(r.percent) : 0,
      name: typeof r.name === "string" ? r.name : "",
      kind: typeof r.kind === "string" ? r.kind : "",
      target: typeof r.target === "string" ? r.target : "",
      old_size: Number(r.old_size) || 0,
      new_size: Number(r.new_size) || 0,
      fps: Number(r.fps) || 0,
      message: typeof r.message === "string" ? r.message : "",
    };
  }
  return {
    ok: false,
    job_id: jobId,
    state: "missing",
    percent: 0,
    name: "",
    kind: "",
    target: "",
    old_size: 0,
    new_size: 0,
    fps: 0,
    message: "当前不在桌面环境，无法查询压缩进度",
  };
}

export async function cancelVideoCompress(jobId: string): Promise<{ ok: boolean; message: string }> {
  const r = await native.call<{ ok: boolean; message: string }>("cancel_video_compress", jobId);
  return r && typeof r === "object" ? { ok: !!r.ok, message: r.message || "" } : { ok: false, message: "当前不在桌面环境" };
}
