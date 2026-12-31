// 从 src/components/ui/dynamic-island.tsx 拆分：灵动岛全局消息队列、持久岛与订阅状态机
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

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

/** 音乐常驻岛内容（灵动岛常驻）：歌名 + 播放进度，固定尺寸两行布局 */
export interface IslandMusicData {
  /** 音乐名 / 文件名（过长时从左到右无缝滚动） */
  title: string;
  /** 已播放秒数 */
  currentTime: number;
  /** 总秒数（未知为 0） */
  duration: number;
}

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
  /** 音乐常驻岛：有值时走专用固定尺寸样式（滚动歌名 + 时间 X/X + 三条杠动效） */
  music?: IslandMusicData;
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

export interface IslandItem {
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
  /** 音乐常驻岛内容（专用样式） */
  music?: IslandMusicData;
  /** onClick 是否存在（可序列化版本，供桌面岛窗口判断点击行为） */
  hasClick?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/* ------------------------------------------------------------------ */
/* 提示文案精简：灵动岛只显示核心动作短语，去掉冗长解释，保持简洁。    */
/* 例如「未找到运行中的 ACE 进程」→「未找到」，「已限制 N 个进程」→「已限制」 */
/* ------------------------------------------------------------------ */
export const SHORT_VERBS = [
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

export function shortenMessage(text?: string): string | undefined {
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

export function shortenVerb(t: string): string {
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
export let current: IslandItem | null = null;

// 持久基线（如更新下载岛）：普通提示显示时被覆盖，提示关闭后自动恢复
export let pending: IslandItem | null = null;

// 所有仍活跃的持久任务（按最近发起顺序排列）。以前只有一个 pending 槽位，
// 两个常驻任务（音乐岛 / 添加进度岛）并存时会互相覆盖 pending，导致 closePersistent
// 因 pending.id 不匹配直接 return、留下 duration:null 的永久幽灵岛。
export const persistentItems = new Map<string, IslandItem>();

export function lastPersistentItem(): IslandItem | null {
  let last: IslandItem | null = null;
  for (const item of persistentItems.values()) last = item;
  return last;
}

export let revision = 0;

export const listeners = new Set<() => void>();

export let idSeed = 0;

// getSnapshot 必须返回缓存引用（仅 store 变化时替换），否则 useSyncExternalStore 会无限重渲染
export let cachedSnapshot: { item: IslandItem | null; revision: number } = { item: null, revision: 0 };

export function emit() {
  cachedSnapshot = { item: current, revision };
  for (const l of listeners) l();
}

export function buildItem(options: IslandOptions): IslandItem {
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
    music: options.music,
    hasClick: Boolean(options.onClick),
  };
}

export function show(options: IslandOptions) {
  const next = buildItem(options);
  // 同一任务的加载进度原位刷新，不递增 revision，避免每次进度更新都重放收缩/展开动画；
  // 其余内容变更仍递增 revision 让渲染端感知新内容。
  const sameLoading =
    current?.id === next.id && current?.status === "loading" && next.status === "loading";
  if (!sameLoading) revision++;
  if (current?.timer) clearTimeout(current.timer);
  current = next;
  if (typeof next.duration === "number" && next.duration > 0) {
    next.timer = setTimeout(() => close(next.id), next.duration);
  }
  emit();
}

export function update(id: string, options: IslandOptions) {
  show({ ...options, id });
}

/** 显示持久基线（无自动关闭）。普通提示显示时不覆盖普通提示；另一个常驻岛显示时显式替换为新常驻岛 */
export function showPersistent(options: IslandOptions) {
  const next = buildItem({ ...options, duration: null });
  if (persistentItems.has(next.id)) persistentItems.delete(next.id);
  persistentItems.set(next.id, next);
  pending = next;
  if (!current || current.id === next.id || current.persistent) {
    // 空屏直接显示 / 同 id 原位换内容 / 另一常驻岛让位给新常驻任务（保证新进度可见可取消）
    revision++;
    if (current?.timer) clearTimeout(current.timer);
    current = next;
    emit();
  }
}

/**
 * 更新持久基线。animate=true 触发 replace 动画（状态切换：下载中→完成）；
 * animate=false 静默更新（进度实时刷新，避免每 200ms 缩→扩动画）。
 * 当前正显示普通提示时仅暂存基线数据，待其关闭后恢复；current 与 pending 独立匹配更新。
 */
export function updatePersistent(id: string, options: IslandOptions, animate = true) {
  const base = persistentItems.get(id) ?? (pending?.id === id ? pending : current?.id === id ? current : null);
  if (!base) return;
  const next: IslandItem = { ...base, ...options, id };
  if (next.duration === undefined) next.duration = null;
  if (persistentItems.has(id)) persistentItems.set(id, next);
  if (pending?.id === id) pending = next;
  if (current?.id === id) {
    if (animate) revision++;
    if (current.timer) clearTimeout(current.timer);
    current = next;
    emit();
  }
}

/** 关闭持久基线：独立清理 pending 与登记表；若正显示该岛则切到仍活跃的另一常驻任务或关闭 */
export function closePersistent(id: string) {
  persistentItems.delete(id);
  if (pending?.id === id) pending = null;
  if (current?.id === id) {
    if (current.timer) clearTimeout(current.timer);
    const fallback = lastPersistentItem();
    pending = fallback;
    current = fallback;
    revision++;
    emit();
  } else if (!pending) {
    // 当前显示的是普通提示：把 pending 对齐到仍存活的常驻任务，供普通提示关闭后恢复
    pending = lastPersistentItem();
  }
}

export function close(id: string) {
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

export function closeAll() {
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

export function isActive(id: string) {
  return current?.id === id;
}

/** 悬停展开时暂停自动关闭 */
export function hold(id: string) {
  if (!current || current.id !== id) return;
  if (current.timer) clearTimeout(current.timer);
  current.timer = undefined;
  // 安全网：悬停展开时暂停自动关闭，但万一 mouseleave 丢了（如窗口失焦），
  // 额外挂一个充分长的兜底计时（仅普通提示），避免提示永远不收起。
  if (typeof current.duration === "number" && current.duration > 0) {
    current.timer = setTimeout(() => close(current.id), current.duration + 30000);
  }
}

/** 移开后恢复自动关闭计时 */
export function extend(id: string) {
  if (!current || current.id !== id) return;
  if (current.timer) clearTimeout(current.timer);
  if (typeof current.duration === "number" && current.duration > 0) {
    current.timer = setTimeout(() => close(current.id), current.duration);
  }
}

export function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getSnapshot() {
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

export function makeToast(defaultIcon?: IconKey): DynamicIslandToast {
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
