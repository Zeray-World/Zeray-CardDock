// 从 src/lib/native-bridge.ts 拆分：窗口置顶/全屏、托盘、热键、程序图标与运行日志接口
import { native } from "./core";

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
