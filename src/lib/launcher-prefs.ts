// 从 src/lib/launchers.ts 拆分：偏好设置读写与图标规则
import { settingsFromFile } from "./browser-mock";
import { store } from "@/lib/store";
import { IconRule, LauncherPrefs } from "./launcher-types";

/** 备份压缩格式（和 native-bridge 的 BackupArchiveFormat 保持同一套取值） */
export type BackupFormat = "zip" | "7z";

/** 收起非法的格式值：只认 zip / 7z，其它一律回落到 zip */
export function normalizeBackupFormat(v: unknown): BackupFormat {
  return v === "7z" ? "7z" : "zip";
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

export const FILE_OPEN_MODE_STORE = "launcher_file_open_mode";

export const COPY_ON_ADD_STORE = "launcher_copy_on_add";

export const AUTO_COMPACT_STORE = "launcher_auto_compact";

export const COMPACT_THRESHOLD_STORE = "launcher_compact_threshold";

export const AUTO_BACKUP_STORE = "launcher_auto_backup";

export const BACKUP_COMPRESS_STORE = "launcher_backup_compress";

export const BACKUP_FORMAT_STORE = "launcher_backup_format";

export const REFRESH_INTERVAL_STORE = "launcher_refresh_interval";

export const BIG_DIR_WARN_STORE = "launcher_big_dir_warn";

export const BIG_DIR_HARD_STORE = "launcher_big_dir_hard";

export const ICON_RULES_STORE = "launcher_icon_rules";

export const MINIMAL_MODE_STORE = "launcher_minimal_mode";

export const PREFS_LS_KEY = "zerayui_launcher_prefs";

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
    const mirror = settingsFromFile ? DEFAULT_PREFS : readPrefsSync();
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
    return readPrefsSync();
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
