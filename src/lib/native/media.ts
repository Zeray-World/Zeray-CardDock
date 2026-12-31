// 从 src/lib/native-bridge.ts 拆分：背景、Wallpaper Engine、音频与视频压缩接口
import { native } from "./core";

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
