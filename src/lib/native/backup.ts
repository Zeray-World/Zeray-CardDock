// 从 src/lib/native-bridge.ts 拆分：应用数据读写、备份还原与压缩工具接口
import { native } from "./core";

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
