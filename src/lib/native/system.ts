// 从 src/lib/native-bridge.ts 拆分：提权、自启、系统信息与启动统计接口
import { native } from "./core";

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
