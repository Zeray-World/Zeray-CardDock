"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion, useAnimationControls } from "framer-motion";
import { useColorModeValue } from "@chakra-ui/react";
import { useThemeColor } from "@/contexts/theme-color-context";
import { useBackground } from "@/contexts/background-context";
import { useLiquidGlassRefraction, ISLAND_FILTER_ID } from "@/components/special/liquid-glass-svg-filter";
import {
  Zap,
  MemoryStick,
  Globe,
  Cpu,
  Layers,
  HardDrive,
  AudioWaveform,
  Gamepad2,
  Rocket,
  Sparkles,
  ShieldCheck,
  Crosshair,
  Mouse,
  SlidersHorizontal,
  Wrench,
  Monitor,
  Download,
  Bluetooth,
  Image,
  Search,
  FileText,
  LayoutGrid,
  PanelsTopLeft,
  Gauge,
  Settings,
} from "lucide-react";
import { emit as tauriEmit } from "@tauri-apps/api/event";

export type IslandStatus = "success" | "error" | "info" | "warning" | "loading" | "blue";

/** 预设语义图标键，按页面/操作类型区分（如电源计划→闪电） */
export type IconKey =
  | "power"
  | "memory"
  | "network"
  | "cpu"
  | "layers"
  | "disk"
  | "audio"
  | "gamepad"
  | "rocket"
  | "sparkles"
  | "shield"
  | "target"
  | "mouse"
  | "gpu"
  | "filter"
  | "wrench"
  | "monitor"
  | "download"
  | "bluetooth"
  | "image"
  | "search"
  | "file"
  | "layout"
  | "panels"
  | "gauge"
  | "settings";

export interface IslandOptions {
  id?: string;
  title?: string;
  description?: string;
  status?: IslandStatus;
  duration?: number | null;
  isClosable?: boolean;
  /** 兼容 Chakra toast 传入的 variant（如 "left-accent"），灵动岛样式固定，忽略该值 */
  variant?: string;
  icon?: React.ReactNode;
  /** 预设语义图标键，优先于 status 默认图标 */
  iconKey?: IconKey;
  onCloseComplete?: () => void;
  /** 持久基线（如更新下载岛）：无自动关闭，普通提示消失后自动恢复显示 */
  persistent?: boolean;
  /** 有值时展开态渲染进度条（0-100） */
  progress?: number;
  /**
   * 进度展示方式：
   *   "bar"（默认）= 原有进度条；
   *   "text" = 不画进度条，中间只显示百分比，右侧 description 显示文件名 / 1/3。
   * 添加程序/目录的进度用 "text"（用户要求不要进度条）。
   */
  progressMode?: "bar" | "text";
  /** text 模式下右侧可选的「取消」按钮（只在主窗口灵动岛生效） */
  onCancel?: () => void;
  /** 抬到普通 Modal 之上（批量复制时界面被 Modal 挡住，但进度岛要可见） */
  elevated?: boolean;
  /** 覆盖默认点击行为（如完成态点击重启安装） */
  onClick?: () => void;
}

interface IslandItem {
  id: string;
  title?: string;
  description?: string;
  status: IslandStatus;
  duration: number | null;
  isClosable?: boolean;
  icon?: React.ReactNode;
  iconKey?: IconKey;
  onCloseComplete?: () => void;
  persistent?: boolean;
  progress?: number;
  progressMode?: "bar" | "text";
  onCancel?: () => void;
  elevated?: boolean;
  onClick?: () => void;
  /** onClick 是否存在（可序列化版本，供桌面岛窗口判断点击行为） */
  hasClick?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/* ------------------------------------------------------------------ */
/* 提示文案精简：灵动岛只显示核心动作短语，去掉冗长解释，保持简洁。    */
/* 例如「未找到运行中的 ACE 进程」→「未找到」，「已限制 N 个进程」→「已限制」 */
/* ------------------------------------------------------------------ */
const SHORT_VERBS = [
  "未找到",
  "未检测到",
  "未发现",
  "已限制",
  "已优化",
  "已恢复",
  "已启用",
  "已禁用",
  "已清除",
  "已清理",
  "已设置",
  "已应用",
  "已暂停",
  "已更新",
  "已重置",
  "已关闭",
  "已开启",
  "已锁定",
  "已解锁",
  "已添加",
  "已删除",
  "已保存",
  "已安装",
  "已复制",
  "已上传",
  "已下载",
  "已提升",
  "已分配",
  "导入失败",
  "应用失败",
];

function shortenMessage(text?: string): string | undefined {
  if (!text) return text;
  const t0 = text.trim();
  if (!t0) return t0;
  let t = t0;

  // 0) 盘符前缀：如 "C: 优化(TRIM)完成" → 保留盘符，精简剩余部分 → "C 已优化"
  //    （避免盘符冒号被当成句号截断，导致只显示 "C"）
  const driveMatch = t.match(/^([A-Za-z]):\s*(.*)$/);
  if (driveMatch && driveMatch[2].trim()) {
    const rest = driveMatch[2].trim();
    const shortened = shortenVerb(rest);
    if (shortened !== rest) {
      return `${driveMatch[1]} ${shortened}`;
    }
    return t;
  }

  return shortenVerb(t);
}

function shortenVerb(t: string): string {
  // 1) 已知动作动词开头 → 只保留动词本身（未找到 / 已限制 / 已优化…）
  for (const v of SHORT_VERBS) {
    if (t.startsWith(v)) return v;
  }

  // 2) 「需要管理员权限」类长句 → 统一为短提示
  if (t.includes("需要管理员权限")) return "需要管理员权限";

  // 3) 特定长句映射为短词
  if (t.includes("应用注册表强制限制")) return "已限制";
  if (t.includes("IFEO 强制优先级")) return t.includes("清除") ? "已清除" : "已应用";
  if (t.includes("分配指定核心")) return "已分配";

  // 4) 完成/成功态 → 提取动作词，如 "优化(TRIM)完成" → "已优化"、"Optimization complete" → "Optimized"
  if (/完成|成功/.test(t)) {
    if (/优化|整理/.test(t)) return "已优化";
    if (/恢复/.test(t)) return "已恢复";
    if (/清理/.test(t)) return "已清理";
    if (/清除/.test(t)) return "已清除";
    if (/更新/.test(t)) return "已更新";
    if (/安装/.test(t)) return "已安装";
    if (/下载/.test(t)) return "已下载";
    if (/上传/.test(t)) return "已上传";
    if (/应用/.test(t)) return "已应用";
    if (/保存/.test(t)) return "已保存";
    if (/复制/.test(t)) return "已复制";
    if (/重置/.test(t)) return "已重置";
  } else if (/complete|done|finished|successful/i.test(t)) {
    const lower = t.toLowerCase();
    if (/optimiz|trim|defrag/.test(lower)) return "Optimized";
    if (/restor/.test(lower)) return "Restored";
    if (/clean/.test(lower)) return "Cleaned";
    if (/clear/.test(lower)) return "Cleared";
    if (/updat/.test(lower)) return "Updated";
    if (/install/.test(lower)) return "Installed";
    if (/download/.test(lower)) return "Downloaded";
    if (/upload/.test(lower)) return "Uploaded";
    if (/appl/.test(lower)) return "Applied";
    if (/sav/.test(lower)) return "Saved";
    if (/cop/.test(lower)) return "Copied";
    if (/reset/.test(lower)) return "Reset";
  }

  // 5) 截断到第一句主干：去掉「。」/「，」后的解释、冒号后的细节、尾部括号说明
  for (const sep of ["。", "，", "：", ":", "（", "("]) {
    const idx = t.indexOf(sep);
    if (idx > 0) {
      t = t.slice(0, idx).trim();
      break;
    }
  }

  return t;
}

/* ------------------------------------------------------------------ */
/* 模块级全局 store：只保留单个灵动岛，新提示替换旧提示                */
/* ------------------------------------------------------------------ */
let current: IslandItem | null = null;
// 持久基线（如更新下载岛）：普通提示显示时被覆盖，提示关闭后自动恢复
let pending: IslandItem | null = null;
let revision = 0;
const listeners = new Set<() => void>();
let idSeed = 0;
// getSnapshot 必须返回缓存引用（仅 store 变化时替换），否则 useSyncExternalStore 会无限重渲染
let cachedSnapshot: { item: IslandItem | null; revision: number } = { item: null, revision: 0 };

/* ------------------------------------------------------------------ */
/* 跨窗口协议：把灵动岛搬到独立的桌面透明窗口（label=dynamic-island）。  */
/* 状态真源永远在主窗口（队列 / 自动关闭计时 / 持久基线一行不改），      */
/* 桌面窗口只是「纯渲染器」：                                           */
/*   主窗口 store 每次变更 → emit("island:snapshot") 推可序列化快照；    */
/*   桌面窗口的悬停 / 点击 → emit("island:cmd") 回传，由主窗口 store 执行。 */
/* ReactNode 图标与 onClick/onCloseComplete 回调无法序列化，因此：       */
/*   图标回退为 status/iconKey 渲染；回调留在主窗口按 id 查找并触发。    */
/* ------------------------------------------------------------------ */

/** 当前是否运行在桌面灵动岛独立窗口内 */
export const IS_ISLAND_WINDOW =
  typeof window !== "undefined" && window.location.pathname === "/dynamic-island";

/**
 * 外部渲染开关：由「用户意图」与「桌面窗口存活」两个信号共同决定，两者都在本模块内收敛，
 * 避免设置页与桥接组件各持一份状态互相覆盖。
 *
 * ⚠️ `externalRequested` 目前**只写不读**，这是有意的：
 *   原逻辑是 `externalRequested || islandWindowAlive`，但本项目是纯 UI 外壳版，
 *   并没有创建第二个 pywebview 窗口 —— 一拨开关就隐藏主岛、桌面窗口又不存在，
 *   结果是所有灵动岛提示彻底消失且无法自愈。
 *   现在判定只认 `islandWindowAlive`（见 applyIslandMode），
 *   `externalRequested` 保留下来只为一件事：**当作"用户想要它"的意图记录**，
 *   将来真的实现了桌面岛窗口时直接接回去。所以这里显式标注为有意保留。
 */
let externalRequested = false;
let islandWindowAlive = false;
let ignoreAliveUntil = 0;
let remoteMode = false;

function applyIslandMode() {
  // 关键：只有当「桌面岛窗口真的存活」时才隐藏主窗口内嵌岛。
  //
  // 原逻辑是 externalRequested || islandWindowAlive —— 用户一拨开关就隐藏主岛，
  // 但本项目（纯 UI 外壳版）并没有创建第二个 pywebview 窗口，
  // 结果就是「主窗口藏了、桌面窗口不存在」，所有灵动岛提示彻底消失且无法自愈。
  //
  // 现在改为只认存活信号：没有真实桌面窗口时，开关拨了也保持主岛可见，
  // 用户至少还能看到提示（设置页会提示该能力当前不可用）。
  const next = islandWindowAlive;
  // 必须「值真变了」才广播：桥接组件的 watchdog 每秒都会调 setIslandWindowAlive，
  // 无守卫会导致每秒一次重渲染 + 每秒一次快照外发（封面可能几百 KB）
  if (next === remoteMode) return;
  remoteMode = next;
  // remoteMode 是普通模块变量、不是 React 状态：内嵌岛的 visibility 在渲染期才读取它，
  // 不通知订阅者则开关拨动后不会重渲染，要等到下一次 store 变更（如鼠标悬停）才生效。
  // emit() 重建 cachedSnapshot 并通知订阅者 → 两个方向都立即生效；
  // 它内部已带「remoteMode 为真时推快照」，开启瞬间顺带把当前内容送到桌面窗口。
  emit();
}

/** 用户开关（设置页/启动恢复）：关闭时立即抹掉存活标记，
 *  并丢弃短时间内还在路上的心跳（否则主窗口要等心跳超时才重新显示提示） */
export function setIslandExternalRequested(value: boolean) {
  // 写入意图记录（当前不参与判定，见上方 externalRequested 的说明）
  externalRequested = value;
  if (!value) {
    islandWindowAlive = false;
    ignoreAliveUntil = Date.now() + 1500;
  }
  applyIslandMode();
}

/** 桌面窗口心跳状态（true 仅在刚过关闭的短暂窗口期被丢弃；false 永远立即生效） */
export function setIslandWindowAlive(value: boolean) {
  if (value && Date.now() < ignoreAliveUntil) return;
  islandWindowAlive = value;
  applyIslandMode();
}

/** 桌面窗口的「光标已离开岛体」钩子：由页面在开启鼠标穿透前调用，
 *  补上被穿透吞掉的 mouseleave（否则悬停时开启穿透 → 永远收不到 extend） */
let islandIdleHook: (() => void) | null = null;
export function setIslandIdleHook(fn: (() => void) | null) {
  islandIdleHook = fn;
}

/** 桌面窗口 → 主窗口的命令回传 */
type IslandCmd =
  | { op: "hold" | "extend" | "close"; id: string }
  | { op: "click"; id: string; shouldClose: boolean };

function sendIslandCmd(cmd: IslandCmd) {
  void tauriEmit("island:cmd", cmd).catch((e) => console.error("[Island] cmd emit failed:", e));
}

function emit() {
  cachedSnapshot = { item: current, revision };
  for (const l of listeners) l();
}

function buildItem(options: IslandOptions): IslandItem {
  const id = options.id ?? `island-${++idSeed}`;
  return {
    id,
    // 保留原始完整文案：折叠时显示精简版，悬停展开时显示详情
    title: options.title,
    description: options.description,
    status: options.status ?? "info",
    // 显式 null = 不自动关闭（如持久更新岛）；undefined 才用默认 2000ms
    duration: options.duration === null ? null : options.duration ?? 2000,
    isClosable: options.isClosable,
    icon: options.icon,
    iconKey: options.iconKey,
    onCloseComplete: options.onCloseComplete,
    persistent: options.persistent,
    progress: options.progress,
    progressMode: options.progressMode,
    onCancel: options.onCancel,
    elevated: options.elevated,
    onClick: options.onClick,
    hasClick: Boolean(options.onClick),
  };
}

function show(options: IslandOptions) {
  // 桌面岛窗口只做渲染，不接受本地写入（内容一律由主窗口快照驱动）
  if (IS_ISLAND_WINDOW) return;
  const next = buildItem(options);
  // 每次内容变更都递增：current 为 null 时也要让渲染端感知「有新内容」，
  // 否则 dismiss 交叠期新 show 会因 revision 未变被 effect 忽略 → 岛失步/消失
  revision++;
  if (current?.timer) clearTimeout(current.timer);
  current = next;
  if (typeof next.duration === "number" && next.duration > 0) {
    next.timer = setTimeout(() => close(next.id), next.duration);
  }
  emit();
}

function update(id: string, options: IslandOptions) {
  show({ ...options, id });
}

/** 显示持久基线（无自动关闭）。若当前正显示普通提示则不覆盖，等待其关闭后由 close() 恢复 */
function showPersistent(options: IslandOptions) {
  if (IS_ISLAND_WINDOW) return;
  const next = buildItem({ ...options, duration: null });
  pending = next;
  if (!current) {
    revision++;
    current = next;
    emit();
  } else if (current.id === next.id) {
    // 当前已是同 id 基线：直接换内容（触发 replace 动画）
    revision++;
    if (current.timer) clearTimeout(current.timer);
    current = next;
    emit();
  }
}

/**
 * 更新持久基线。animate=true 触发 replace 动画（状态切换：下载中→完成）；
 * animate=false 静默更新（进度实时刷新，避免每 200ms 缩→扩动画）。
 * 当前正显示普通提示时仅暂存 pending，待其关闭后恢复。
 */
function updatePersistent(id: string, options: IslandOptions, animate = true) {
  if (IS_ISLAND_WINDOW) return;
  if (!pending || pending.id !== id) return;
  const next = { ...pending, ...options, id };
  pending = next;
  if (current?.id === id) {
    if (animate) revision++;
    if (current.timer) clearTimeout(current.timer);
    current = next;
    emit();
  }
}

/** 关闭持久基线：清除 pending；若正显示基线则淡出，否则不影响当前普通提示 */
function closePersistent(id: string) {
  if (IS_ISLAND_WINDOW) return;
  if (!pending || pending.id !== id) return;
  pending = null;
  if (current?.id === id) {
    current = null;
    revision++;
    emit();
  }
}

function close(id: string) {
  // 桌面岛窗口：关闭由主窗口真源决定，这里只回传命令（改本地 current 会与快照失步）
  if (IS_ISLAND_WINDOW) {
    sendIslandCmd({ op: "close", id });
    return;
  }
  if (!current || current.id !== id) return;
  if (current.timer) clearTimeout(current.timer);
  const cb = current.onCloseComplete;
  // 若存在持久基线且被关闭的不是它 → 恢复基线显示（replace 动画）
  if (pending && pending.id !== id) {
    revision++;
    current = pending;
  } else {
    current = null;
  }
  emit();
  cb?.();
}

function closeAll() {
  if (IS_ISLAND_WINDOW) return;
  if (current?.timer) clearTimeout(current.timer);
  // 清空普通提示后恢复持久基线；当前已是基线或无变化时不重复触发动画
  if (pending && current?.id !== pending.id) {
    revision++;
    current = pending;
    emit();
  } else if (!pending && current) {
    current = null;
    revision++;
    emit();
  }
}

function isActive(id: string) {
  return current?.id === id;
}

/** 悬停展开时暂停自动关闭 */
function hold(id: string) {
  if (IS_ISLAND_WINDOW) {
    sendIslandCmd({ op: "hold", id });
    return;
  }
  if (!current || current.id !== id) return;
  if (current.timer) clearTimeout(current.timer);
  current.timer = undefined;
  // 安全网：桌面岛窗口的 extend 回传可能因鼠标穿透切换、窗口被遮挡等原因而丢失，
  // 一旦丢失提示就永远不会自己收起。这里额外挂一个充分长的兜底计时（仅普通提示）。
  if (typeof current.duration === "number" && current.duration > 0) {
    current.timer = setTimeout(() => close(current.id), current.duration + 30000);
  }
}

/** 移开后恢复自动关闭计时 */
function extend(id: string) {
  if (IS_ISLAND_WINDOW) {
    sendIslandCmd({ op: "extend", id });
    return;
  }
  if (!current || current.id !== id) return;
  if (current.timer) clearTimeout(current.timer);
  if (typeof current.duration === "number" && current.duration > 0) {
    current.timer = setTimeout(() => close(current.id), current.duration);
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot() {
  return cachedSnapshot;
}

export type DynamicIslandToast = ((options: IslandOptions) => void) & {
  update: typeof update;
  isActive: typeof isActive;
  close: typeof close;
  closeAll: typeof closeAll;
  showPersistent: typeof showPersistent;
  updatePersistent: typeof updatePersistent;
  closePersistent: typeof closePersistent;
};

/** 返回与 Chakra useToast 兼容的调用签名，旧 toast({...}) 调用体无需改动。
 *  传入 defaultIcon 后，该页面的成功/信息提示会自动带上对应语义图标。 */
export function useDynamicIsland(defaultIcon?: IconKey): DynamicIslandToast {
  return useMemo(() => makeToast(defaultIcon), [defaultIcon]);
}

function makeToast(defaultIcon?: IconKey): DynamicIslandToast {
  const resolveIcon = (options: IslandOptions): IslandOptions => {
    if (options.icon || options.iconKey) return options;
    if (defaultIcon && (options.status === "success" || options.status === "info")) {
      return { ...options, iconKey: defaultIcon };
    }
    return options;
  };
  const fn = ((options: IslandOptions) => show(resolveIcon(options))) as DynamicIslandToast;
  fn.update = (id, options) => update(id, resolveIcon(options));
  fn.isActive = isActive;
  fn.close = close;
  fn.closeAll = closeAll;
  fn.showPersistent = (options) => showPersistent(resolveIcon(options));
  fn.updatePersistent = (id, options, animate) => updatePersistent(id, resolveIcon(options), animate);
  fn.closePersistent = closePersistent;
  return fn;
}

/* ------------------------------------------------------------------ */
/* 状态图标：自绘 SVG（渐变 + 发光），info/loading 复用品牌主题色        */
/* ------------------------------------------------------------------ */
function StatusIcon({
  status,
  iconKey,
  primaryColor,
  size = 22,
}: {
  status: IslandStatus;
  iconKey?: IconKey;
  primaryColor: string;
  size?: number;
}) {
  const gid = useId().replace(/:/g, "");
  const palette: Record<IslandStatus, { from: string; to: string }> = {
    success: { from: "#34d399", to: "#10b981" },
    error: { from: "#f87171", to: "#ef4444" },
    warning: { from: "#fbbf24", to: "#f59e0b" },
    info: { from: primaryColor, to: primaryColor },
    loading: { from: primaryColor, to: primaryColor },
    blue: { from: "#3b82f6", to: "#22d3ee" },
  };
  const p = palette[status];
  const glowColor = status === "info" || status === "loading" ? `${primaryColor}55` : `${p.to}55`;

  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        borderRadius: 999,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: `0 0 14px 0 ${glowColor}, inset 0 1px 0 rgba(255,255,255,0.35)`,
      }}
    >
      <svg width={size} height={size} viewBox="0 0 36 36">
        <defs>
          <linearGradient id={`ig-${gid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={p.from} stopOpacity="0.8" />
            <stop offset="100%" stopColor={p.to} stopOpacity="1" />
          </linearGradient>
        </defs>
        <circle cx="18" cy="18" r="18" fill={`url(#ig-${gid})`} />
        {!iconKey && <StatusSymbol status={status} />}
      </svg>
      {iconKey && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <SemanticIcon iconKey={iconKey} />
        </div>
      )}
      {status === "loading" && (
        <motion.svg
          width={size * 0.55}
          height={size * 0.55}
          viewBox="0 0 24 24"
          style={{ position: "absolute", inset: 0, margin: "auto" }}
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 0.9, ease: "linear" }}
        >
          <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="2.6" />
          <path
            d="M12 3a9 9 0 0 1 8.4 5.2"
            fill="none"
            stroke="#fff"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </motion.svg>
      )}
    </div>
  );
}

function StatusSymbol({ status }: { status: IslandStatus }) {
  if (status === "success")
    return <path d="M12.2 18.2 16.3 22.4 23.6 14.6" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />;
  if (status === "error")
    return <g><path d="M18 12.2v7.6" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" /><circle cx="18" cy="22.6" r="1.4" fill="#fff" /></g>;
  if (status === "warning")
    return <g><path d="M18 10.4 25.6 22.6H10.4Z" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" /><path d="M18 15.2v4.2" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /><circle cx="18" cy="21.8" r="1.3" fill="#fff" /></g>;
  if (status === "info")
    return <g><circle cx="18" cy="13.2" r="1.4" fill="#fff" /><path d="M17.1 17.4h1.8v5.4h-1.8z" fill="#fff" /></g>;
  if (status === "blue")
    return <g><circle cx="18" cy="13.2" r="1.4" fill="#fff" /><path d="M17.1 17.4h1.8v5.4h-1.8z" fill="#fff" /></g>;
  return null;
}

function SemanticIcon({ iconKey }: { iconKey: IconKey }) {
  const p = { size: 15, strokeWidth: 2.4, color: "#fff" as const, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (iconKey) {
    case "power":     return <Zap {...p} />;
    case "memory":    return <MemoryStick {...p} />;
    case "network":   return <Globe {...p} />;
    case "cpu":       return <Cpu {...p} />;
    case "layers":    return <Layers {...p} />;
    case "disk":      return <HardDrive {...p} />;
    case "audio":     return <AudioWaveform {...p} />;
    case "gamepad":   return <Gamepad2 {...p} />;
    case "rocket":    return <Rocket {...p} />;
    case "sparkles":  return <Sparkles {...p} />;
    case "shield":    return <ShieldCheck {...p} />;
    case "target":    return <Crosshair {...p} />;
    case "mouse":     return <Mouse {...p} />;
    case "gpu":       return <Cpu {...p} />;
    case "filter":    return <SlidersHorizontal {...p} />;
    case "wrench":    return <Wrench {...p} />;
    case "monitor":   return <Monitor {...p} />;
    case "download":  return <Download {...p} />;
    case "bluetooth": return <Bluetooth {...p} />;
    case "image":     return <Image {...p} />;
    case "search":    return <Search {...p} />;
    case "file":      return <FileText {...p} />;
    case "layout":    return <LayoutGrid {...p} />;
    case "panels":    return <PanelsTopLeft {...p} />;
    case "gauge":     return <Gauge {...p} />;
    case "settings":  return <Settings {...p} />;
    default: return null;
  }
}


/* ------------------------------------------------------------------ */
/* Host：单个灵动岛，置于顶部标题栏拖拽区内。                           */
/* 动画：淡化出圆形 → 向两侧扩散成胶囊 → 缩回圆形 → 淡出；             */
/*       多条触发时先缩成圆形、换内容、再扩散成胶囊。                    */
/* 交互：悬停时横向扩散成更大的圆角长矩形，显示完整详细文案，          */
/*       移开后直接收起为小胶囊（不经过圆形），悬停期间暂停自动关闭。    */
/*       展开态点击收起为小胶囊，折叠态点击关闭。                        */
/* ------------------------------------------------------------------ */
const EXPANDED_WIDTH = 320;
const COLLAPSED_HEIGHT = 30;

/** 岛体外层容器 id：桌面岛窗口轮询光标位置时据此算可交互矩形（做鼠标穿透判定） */
export const ISLAND_HOST_DOM_ID = "nexbox-dynamic-island-host";

export function DynamicIslandHost() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const { item, revision } = snapshot;
  const { config } = useThemeColor();
  const primaryColor = config.primaryColor;
  const { liquidGlassEnabled, islandLiquidGlassEnabled, islandGlassMode } = useBackground();
  const { svgSupported } = useLiquidGlassRefraction();
  // 总开关 + 灵动岛子开关（设置页液态玻璃卡片内，默认关闭）同时打开才启用玻璃。
  // 桌面岛窗口强制不用玻璃：backdrop-filter 只采样本 WebView 表面，透明窗口背后是
  // 桌面 → 采不到任何内容，只能用不透明胶囊底色（pillBg）呈现
  const islandGlassOn = !IS_ISLAND_WINDOW && liquidGlassEnabled && islandLiquidGlassEnabled;
  // 真实液态玻璃：SVG 位移折射，环境不支持时自动退化成毛玻璃
  const islandGlassReal = islandGlassOn && islandGlassMode === "real" && svgSupported;
  // 毛玻璃：纯模糊磨砂，不吃 SVG 滤镜
  const islandGlassFrosted = islandGlassOn && !islandGlassReal;
  const controls = useAnimationControls();
  const [displayed, setDisplayed] = useState<IslandItem | null>(null);
  const [textVisible, setTextVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [expandedTextVisible, setExpandedTextVisible] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);
  const [textOverflowing, setTextOverflowing] = useState(false);

  const itemRef = useRef<IslandItem | null>(item);
  const visibleRef = useRef(false);
  const expandedRef = useRef(false);
  const lastRevisionRef = useRef(revision);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const islandRef = useRef<HTMLDivElement | null>(null);
  // dismiss 动画排队/进行中标记：期间收到新内容时改走「dismiss 完成后整体重新出现」，
  // 否则 effect 三分支全不命中（visibleRef 仍 true、revision 未变）→ dismiss 跑完后岛永久消失
  const dismissQueuedRef = useRef(false);

  useEffect(() => {
    itemRef.current = item;
  }, [item]);


  // 静默实时更新（如下载进度）：同 id 时同步 displayed 内容，不触发动画
  useEffect(() => {
    if (item && displayed?.id === item.id) {
      setDisplayed(item);
    }
  }, [item, displayed?.id]);

  // 文字显示不全时用右端淡出代替省略号：实时测量是否溢出。
  // 带回差：进入阈值 +2px、退出阈值 0px，宽度临界时 maskImage 不再反复翻转闪烁
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const check = () =>
      setTextOverflowing((prev) =>
        prev ? el.scrollWidth > el.clientWidth : el.scrollWidth > el.clientWidth + 2
      );
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [displayed, textVisible, expanded]);

  const run = useCallback((fn: () => Promise<void>) => {
    // 闪烁排查日志（仅 dev 构建）：悬停应恰好 1× playExpand + 1× playCollapse，
    // 自动关闭应恰好 1× playDismiss 且其后无多余 appear/replace；验证完成后可移除
    if (import.meta.env.DEV) {
      const w = window as unknown as { __island?: { counts: Record<string, number> } };
      w.__island = w.__island || { counts: {} };
      const name = fn.name || "anonymous";
      w.__island.counts[name] = (w.__island.counts[name] || 0) + 1;
      console.debug(`[island] run: ${name}`);
    }
    chainRef.current = chainRef.current.then(fn).catch(() => {});
  }, []);

  const playAppear = useCallback(async () => {
    if (visibleRef.current) return;
    const next = itemRef.current;
    if (!next) return;
    visibleRef.current = true;
    expandedRef.current = false;
    setExpanded(false);
    setExpandedTextVisible(false);
    setDisplayed(next);
    setTextVisible(false);
    // 1. 淡化出圆形（图标已直接显示在圆形上）
    await controls.start({ opacity: 1, width: 30, height: COLLAPSED_HEIGHT });
    if (!visibleRef.current || !itemRef.current) return;
    // 2. 文字浮现，向两侧扩散成胶囊
    setTextVisible(true);
    await controls.start({ width: "auto" });
  }, [controls]);

  const playReplace = useCallback(async () => {
    const next = itemRef.current;
    if (!next) return;
    // 展开中收到新提示：直接换内容，保持展开状态
    if (expandedRef.current) {
      setDisplayed(next);
      return;
    }
    // 1. 缩成圆形（隐藏文字，图标保留在圆形上）
    setTextVisible(false);
    await controls.start({ width: 30 });
    if (!visibleRef.current || !itemRef.current) return;
    // 2. 换上新内容，再扩散成胶囊
    setDisplayed(next);
    setTextVisible(true);
    await controls.start({ width: "auto" });
  }, [controls]);

  const playDismiss = useCallback(async () => {
    // 1. 缩成圆形（图标保留在圆形上）
    expandedRef.current = false;
    setExpanded(false);
    setExpandedTextVisible(false);
    setTextVisible(false);
    await controls.start({ width: 30 });
    // 2. 淡出
    await controls.start({ opacity: 0 });
    visibleRef.current = false;
    setDisplayed(null);
  }, [controls]);

  const playExpand = useCallback(async () => {
    const next = itemRef.current;
    if (!next || expandedRef.current) return;

    expandedRef.current = true;
    setExpanded(true);
    // 横向扩散成圆角长矩形（折叠短文案保持可见，稍后交叉淡出）
    // 持久更新岛为单行长条（30px 高）；普通提示按内容行数决定高度
    const expandHeight =
      next.persistent ? COLLAPSED_HEIGHT : next.description ? 62 : 34;
    await controls.start({
      width: EXPANDED_WIDTH,
      height: expandHeight,
    });
    if (!expandedRef.current) return;
    // 详细内容淡入，短文案淡出
    setExpandedTextVisible(true);
    setTextVisible(false);
  }, [controls]);

  const playCollapse = useCallback(async () => {
    if (!expandedRef.current) return;

    expandedRef.current = false;
    // 1. 详情淡出（折叠短文案暂不显示，避免缩小过程中文字移动）
    setExpandedTextVisible(false);
    // 2. 切换回折叠内容（外层宽度仍为展开宽，overflow:hidden 使内层切换不产生可见跳变）
    setExpanded(false);
    // 3. 等一帧让折叠布局提交，避免「auto」测量到展开内容宽度的歧义
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    if (expandedRef.current) return; // 若期间被重新展开则中止
    // 4. 直接收缩回小灵动岛（胶囊），不再经过圆形
    await controls.start({ width: "auto", height: COLLAPSED_HEIGHT });
    // 5. 收缩完成后，短文案淡化浮现（纯透明度变化，无位置移动）
    setTextVisible(true);
  }, [controls]);

  const handleMouseEnter = useCallback(() => {
    const id = itemRef.current?.id;
    if (!visibleRef.current || !id || expandedRef.current) return;
    run(playExpand);
    hold(id); // 悬停期间不自动关闭
  }, [run, playExpand]);

  const handleMouseLeave = useCallback(() => {
    const id = itemRef.current?.id;
    if (!visibleRef.current || !id) return;
    if (expandedRef.current) run(playCollapse);
    // 无论是否已展开都必须恢复计时：playExpand 是排进动画队列异步执行的，
    // 光标进→出很快时 expandedRef 仍为 false，旧逻辑会只 hold 不 extend，导致永不自动关闭
    extend(id);
  }, [run, playCollapse]);

  // 兜底：展开期间监听全局鼠标移动，光标确实离开灵动岛区域（含一定边距）则自动收起。
  // 解决个别情况下 onMouseLeave/onPointerLeave 未触发导致「移走光标仍保持展开」。
  const pendingLeaveRef = useRef(false);
  useEffect(() => {
    if (!expanded) return;
    const onMove = (e: MouseEvent) => {
      if (!expandedRef.current) return;
      const el = islandRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const m = 24; // 容错边距，避免在边缘来回时误收
      const out =
        e.clientX < r.left - m ||
        e.clientX > r.right + m ||
        e.clientY < r.top - m ||
        e.clientY > r.bottom + m;
      if (out && !pendingLeaveRef.current) {
        pendingLeaveRef.current = true;
        requestAnimationFrame(() => {
          pendingLeaveRef.current = false;
          handleMouseLeave();
        });
      }
    };
    window.addEventListener("mousemove", onMove);
    return () => window.removeEventListener("mousemove", onMove);
  }, [expanded, handleMouseLeave]);

  // 点击：有自定义 onClick 直接触发（如完成态重启安装）；
  // 展开态收起为小灵动岛；持久岛折叠态点击展开（查看版本+进度）；普通提示折叠态点击关闭
  const handleClick = useCallback(() => {
    const it = itemRef.current;
    const id = it?.id;
    if (!it || !id) return;
    if (IS_ISLAND_WINDOW) {
      // 桌面岛窗口：展开/收起动画就地跑，关闭与自定义点击以命令回传给真源。
      // shouldClose：折叠态、非持久且主窗口没挂自定义 onClick 时才是「点击关闭」。
      sendIslandCmd({ op: "click", id, shouldClose: !expandedRef.current && !it.persistent && !it.hasClick });
      if (expandedRef.current) run(playCollapse);
      else if (it.persistent) run(playExpand);
      return;
    }
    if (it.onClick) {
      it.onClick();
      return;
    }
    if (expandedRef.current) {
      run(playCollapse);
      extend(id); // 收起后恢复自动关闭计时
    } else if (it.persistent) {
      run(playExpand);
      hold(id); // 持久岛无自动关闭，hold 无副作用
    } else {
      close(id);
    }
  }, [run, playCollapse, playExpand]);

  // 桌面岛窗口：开启鼠标穿透前由页面通知「光标已离开」，补上被穿透吞掉的 mouseleave，
  // 否则悬停中直接穿透 → 主窗口永远收不到 extend → 提示永不自动收起
  useEffect(() => {
    if (!IS_ISLAND_WINDOW) return;
    setIslandIdleHook(() => {
      const id = itemRef.current?.id;
      if (expandedRef.current) run(playCollapse);
      if (id) extend(id);
    });
    return () => setIslandIdleHook(null);
  }, [run, playCollapse]);

  useEffect(() => {
    if (item) {
      if (dismissQueuedRef.current) {
        // dismiss 已排队/进行中：新内容等 dismiss 跑完后整体重新出现。
        // 必须走 playAppear（自带 opacity 0→1），playReplace 只动 width 会得到「隐形岛」
        run(playAppear);
      } else if (!visibleRef.current) {
        run(playAppear);
      } else if (revision !== lastRevisionRef.current) {
        run(playReplace);
      }
      lastRevisionRef.current = revision;
    } else if (visibleRef.current) {
      dismissQueuedRef.current = true;
      run(async () => {
        try {
          await playDismiss();
        } finally {
          dismissQueuedRef.current = false;
        }
      });
    }
  }, [item, revision, run, playAppear, playReplace, playDismiss]);

  // 桌面岛窗口底下就是真实桌面：半透明底色会直接透出桌面内容（看起来像没加载完），
  // 而 CSS backdrop-filter 在透明窗口里又采不到桌面像素，所以直接用不透明实色。
  // 主窗口内嵌岛去掉 blur 后把透明度从 0.9/0.88 提到 0.96/0.95，补偿原本的通透感
  const pillBg = useColorModeValue(
    IS_ISLAND_WINDOW ? "#ffffff" : "rgba(255,255,255,0.96)",
    IS_ISLAND_WINDOW ? "#141414" : "rgba(20,20,20,0.95)"
  );
  const glassBg = useColorModeValue("rgba(255,255,255,0.10)", "rgba(12,12,12,0.22)");
  // 真实液态玻璃：SVG 位移折射 + 轻模糊 + 提饱和；折射强度/边缘带在 liquid-glass-svg-filter.tsx 顶部可调
  const glassBackdrop = `url(#${ISLAND_FILTER_ID}) blur(2px) saturate(1.35)`;
  // 毛玻璃：比真实液态玻璃更不透明 + 轻模糊，靠磨砂质感而不是折射。
  // 胶囊只有 30px 高，模糊给大了会糊成一团，10px 是「看得出磨砂但还能辨认内容」的量
  const frostBg = useColorModeValue("rgba(255,255,255,0.52)", "rgba(24,24,26,0.55)");
  const frostBackdrop = "blur(10px) saturate(1.4)";
  // 非玻璃模式不挂任何 backdrop-filter：blur(20px) 挂在每帧改 width/height 的岛体上
  // 会强制每帧重新采样模糊整层重绘，且 WebView2 透明窗口上 blur 是已知闪烁源
  // （悬停文字闪、关闭后圆圈回闪的直接元凶），去掉后由 pillBg 提高不透明度补偿通透感
  const islandBg = islandGlassReal ? glassBg : islandGlassFrosted ? frostBg : pillBg;
  const islandBackdrop = islandGlassReal
    ? glassBackdrop
    : islandGlassFrosted
      ? frostBackdrop
      : undefined;
  const islandGlassClass = islandGlassReal
    ? "real-liquid-glass"
    : islandGlassFrosted
      ? "island-frosted-glass"
      : undefined;
  const pillBorder = useColorModeValue("rgba(0,0,0,0.08)", "rgba(255,255,255,0.12)");
  const titleColor = useColorModeValue("#1a1a1a", "#ffffff");
  const descColor = useColorModeValue("rgba(0,0,0,0.62)", "rgba(255,255,255,0.66)");
  const barTrack = useColorModeValue("rgba(0,0,0,0.08)", "rgba(255,255,255,0.14)");

  // 折叠：只显示精简短文案；展开：显示完整标题 + 详细描述
  const collapsedText = displayed
    ? shortenMessage(displayed.title || displayed.description || "")
    : "";
  const detailTitle = displayed?.title || displayed?.description || "";
  const detailDesc =
    displayed?.title && displayed?.description ? displayed.description : undefined;

  // 外部桌面窗口模式下隐藏内嵌岛：用 visibility 而不是 return null。
  // 整棵树被卸载的话，隐藏期间 framer-motion 的 controls 处于未绑定状态（动画全部空跑），
  // 关掉开关重新挂回来时会停在 initial 的 opacity:0 上 → 主窗口内什么都不显示；
  // 而 visibility:hidden 保留布局（auto 宽度仍可测量）且不吃鼠标事件，切回来就是即时正确状态。
  const hiddenByRemote = remoteMode && !IS_ISLAND_WINDOW;

  return (
    <div
      id={ISLAND_HOST_DOM_ID}
      style={{
        position: "fixed",
        top: 4,
        left: "50%",
        transform: "translateX(-50%)",
        // 默认 1001（普通提示在弹窗下面）；批量复制时传 elevated 抬到 Modal 之上
        zIndex: displayed?.elevated ? 1600 : 1001,
        display: "flex",
        alignItems: "center",
        pointerEvents: "none",
        visibility: hiddenByRemote ? "hidden" : "visible",
      }}
    >
      <motion.div
        ref={islandRef}
        animate={controls}
        initial={{ opacity: 0, width: 30, height: COLLAPSED_HEIGHT }}
        role="status"
        aria-live="polite"
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={islandGlassClass}
        style={{
          borderRadius: expanded ? 20 : 999,
          background: islandBg,
          border: `1px solid ${pillBorder}`,
          backdropFilter: islandBackdrop,
          WebkitBackdropFilter: islandBackdrop,
          overflow: "hidden",
          cursor: "pointer",
          pointerEvents: displayed ? "auto" : "none",
          display: "flex",
          alignItems: "center",
          position: "relative",
        }}
      >
        <>
        {/* 图标始终显示（圆形阶段即图标），扩散/收缩时文字淡入淡出 */}
        <div style={{ padding: "0 0 0 4px", flexShrink: 0, display: "flex" }}>
          {displayed?.icon ??
            (displayed && (
              <StatusIcon
                status={displayed.status}
                iconKey={displayed.iconKey}
                primaryColor={primaryColor}
                size={22}
              />
            ))}
        </div>
        {/* 折叠状态：精简短文案（单行） */}
        <motion.div
          animate={{ opacity: textVisible && !expanded ? 1 : 0 }}
          transition={{ duration: 0.16 }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
            whiteSpace: "nowrap",
            paddingRight: 10,
            width: expanded ? 0 : "auto",
            overflow: "hidden",
          }}
        >
          {/* 中间留空 */}
          <div style={{ flex: 1, minWidth: 12 }} />
          <div
            ref={textRef}
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: titleColor,
              whiteSpace: "nowrap",
              overflow: "hidden",
              maxWidth: 120,
              minWidth: 0,
              // 溢出时右端淡出，而不是显示省略号
              maskImage: textOverflowing
                ? "linear-gradient(to right, #000 88%, transparent 100%)"
                : undefined,
              WebkitMaskImage: textOverflowing
                ? "linear-gradient(to right, #000 88%, transparent 100%)"
                : undefined,
            }}
          >
            {collapsedText}
          </div>
        </motion.div>
          {/* 展开状态：持久更新岛为单行长条（中进度条/标题 + 右版本号）；普通提示为两行标题+描述 */}
          <div
            style={{
              display: "flex",
              minWidth: 0,
              width: expanded ? "auto" : 0,
              overflow: "hidden",
              ...(displayed?.persistent
                ? { flex: expanded ? 1 : 0, alignItems: "center", padding: "0 12px 0 4px" }
                : {
                    flexDirection: "column",
                    justifyContent: "center",
                    // 无描述（如「已切换为默认」单行提示）时文字右对齐，图标在左、文字靠右
                    marginLeft: detailDesc ? undefined : "auto",
                    padding: "5px 12px 5px 4px",
                    gap: 4,
                  }),
            }}
          >
            <motion.div
              animate={{ opacity: expandedTextVisible ? 1 : 0 }}
              transition={{ duration: 0.18 }}
              style={{
                display: "flex",
                minWidth: 0,
                ...(displayed?.persistent
                  ? { flex: 1, alignItems: "center", gap: 10 }
                  : { flexDirection: "column", gap: 4 }),
              }}
            >
              {displayed?.persistent ? (
                <>
                  {/* 单行长条：中间进度条(或标题) + 百分比 + 右侧版本号 */}
                  {displayed.progress !== undefined ? (
                    displayed.progressMode === "text" ? (
                      // 文本进度：不画进度条，中间只显示整体百分比
                      <div
                        style={{
                          flex: 1,
                          textAlign: "center",
                          fontSize: 13,
                          fontWeight: 700,
                          color: titleColor,
                          fontVariantNumeric: "tabular-nums",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {Math.round(displayed.progress)}%
                      </div>
                    ) : (
                      <div
                        style={{
                          flex: 1,
                          height: 7,
                          borderRadius: 999,
                          background: barTrack,
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            height: "100%",
                            borderRadius: 999,
                            background: primaryColor,
                            width: `${Math.max(0, Math.min(100, displayed.progress))}%`,
                            transition: "width 0.2s",
                          }}
                        />
                      </div>
                    )
                  ) : (
                    <div
                      style={{
                        flex: 1,
                        fontSize: 12,
                        fontWeight: 700,
                        color: titleColor,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {detailTitle}
                    </div>
                  )}
                  {displayed.progress !== undefined && displayed.progressMode !== "text" && (
                    <div
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: titleColor,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {Math.round(displayed.progress)}%
                    </div>
                  )}
                  {detailDesc && (
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: descColor,
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        maxWidth: 150,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {detailDesc}
                    </div>
                  )}
                  {displayed.progressMode === "text" && displayed.onCancel && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        displayed.onCancel?.();
                      }}
                      style={{
                        flexShrink: 0,
                        padding: "2px 8px",
                        borderRadius: 999,
                        border: "1px solid rgba(255,255,255,0.28)",
                        background: "rgba(255,255,255,0.10)",
                        color: "#F2F6FF",
                        fontSize: 10.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      取消
                    </button>
                  )}
                </>
              ) : displayed?.progress !== undefined ? (
                <>
                  {/* 标题行：左侧标题 + 右侧版本号 */}
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: titleColor,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                      }}
                    >
                      {detailTitle}
                    </div>
                    {detailDesc && (
                      <div
                        style={{
                          fontSize: 10.5,
                          color: descColor,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                        }}
                      >
                        {detailDesc}
                      </div>
                    )}
                  </div>
                  {/* 进度条行：主题色填充 + 百分比 */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <div
                      style={{
                        flex: 1,
                        height: 6,
                        borderRadius: 999,
                        background: barTrack,
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          borderRadius: 999,
                          background: primaryColor,
                          width: `${Math.max(0, Math.min(100, displayed.progress))}%`,
                          transition: "width 0.2s",
                        }}
                      />
                    </div>
                    <div
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: titleColor,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {Math.round(displayed.progress)}%
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: titleColor,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                    }}
                  >
                    {detailTitle}
                  </div>
                  {detailDesc && (
                    <div
                      style={{
                        fontSize: 10.5,
                        lineHeight: 1.35,
                        color: descColor,
                        maxHeight: 30,
                        overflow: "hidden",
                      }}
                    >
                      {detailDesc}
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </div>
        </>
      </motion.div>
    </div>
  );
}
