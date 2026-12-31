/**
 * 自定义问候语轮播
 * ================
 * 用户可以在设置里维护「多条」问候语，按设定的秒数自动切换。
 *
 * 设计取舍：
 * - **只有一条时不轮播**（用户明确要求），避免无意义的定时器。
 * - 存在 store（后端 JSON）里，localStorage 只做首帧镜像，
 *   这样重装/清缓存后仍能从后端恢复。
 * - 顺序模式按索引 +1 循环；随机模式保证「不连续重复同一条」，
 *   否则随机抽到同一条会看起来像卡住了。
 */

import { settingsFromFile } from "./browser-mock";
import { store } from "@/lib/store";

/** 存储键：问候语列表（string[]） */
export const GREETINGS_STORE_KEY = "zerayui_greetings";
/** 存储键：切换间隔（秒） */
export const GREETING_INTERVAL_STORE_KEY = "zerayui_greeting_interval";
/** 存储键：切换模式 */
export const GREETING_MODE_STORE_KEY = "zerayui_greeting_mode";
/** 存储键：首页问候语文字颜色（auto = 跟随背景明暗自适应） */
export const GREETING_COLOR_STORE_KEY = "zerayui_greeting_color";

/** 切换模式 */
export type GreetingRotateMode = "sequential" | "random";
/** 问候语颜色：auto 自适应（默认）/ 黑色 / 白色 / 青色 */
export type GreetingColor = "auto" | "black" | "white" | "cyan";
/** 三种预设颜色（与设置页小圆钮、首页渲染共用一处，避免两边写不一致） */
export const GREETING_COLOR_VALUES: Record<Exclude<GreetingColor, "auto">, string> = {
  black: "#141414",
  white: "#FFFFFF",
  cyan: "#22D3EE",
};

export function normalizeGreetingColor(raw: unknown): GreetingColor {
  return raw === "black" || raw === "white" || raw === "cyan" ? raw : "auto";
}

/** 默认间隔（秒） */
export const DEFAULT_GREETING_INTERVAL = 30;

/** 间隔可选值（秒） */
export const GREETING_INTERVAL_OPTIONS = [10, 30, 60, 300, 600] as const;

/** 单条问候语的最大长度（太长了首页排版会炸） */
export const MAX_GREETING_LENGTH = 80;

/** 最多维护多少条（避免设置页被塞爆） */
export const MAX_GREETINGS = 20;

/**
 * 规范化一条问候语：去首尾空格、压缩连续空白、截断超长内容。
 * 空字符串返回 null（调用方据此过滤掉）。
 */
export function normalizeGreeting(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > MAX_GREETING_LENGTH
    ? text.slice(0, MAX_GREETING_LENGTH)
    : text;
}

/** 规范化整个列表：去空、去重（保留首次出现顺序）、限制条数 */
export function normalizeGreetingList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const text = normalizeGreeting(item);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= MAX_GREETINGS) break;
  }
  return out;
}

/** 规范化间隔：只接受正数，非法值回退默认 */
export function normalizeInterval(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 5) return DEFAULT_GREETING_INTERVAL;
  return Math.min(Math.round(n), 3600);
}

/** 规范化模式 */
export function normalizeMode(raw: unknown): GreetingRotateMode {
  return raw === "random" ? "random" : "sequential";
}

/* ------------------------------------------------------------------ */
/*                         持久化（store 为准）                        */
/* ------------------------------------------------------------------ */

export interface GreetingSettings {
  list: string[];
  interval: number;
  mode: GreetingRotateMode;
  /** 首页问候语颜色；旧数据没有这个键 → auto（保持原来的自适应行为） */
  color: GreetingColor;
}

/**
 * 从 localStorage 同步读出一份镜像，供首帧渲染用
 * （避免首页先显示默认问候、异步读回后再跳一下）。
 */
export function readGreetingSettingsSync(): GreetingSettings {
  try {
    const list = JSON.parse(
      localStorage.getItem(GREETINGS_STORE_KEY) || "[]"
    ) as unknown;
    return {
      list: normalizeGreetingList(list),
      interval: normalizeInterval(localStorage.getItem(GREETING_INTERVAL_STORE_KEY)),
      mode: normalizeMode(localStorage.getItem(GREETING_MODE_STORE_KEY)),
      color: normalizeGreetingColor(localStorage.getItem(GREETING_COLOR_STORE_KEY)),
    };
  } catch {
    return {
      list: [],
      interval: DEFAULT_GREETING_INTERVAL,
      mode: "sequential",
      color: "auto",
    };
  }
}

/** 从后端 store 读取权威值（localStorage 只是镜像，可能缺） */
export async function loadGreetingSettings(): Promise<GreetingSettings> {
  const sync = readGreetingSettingsSync();
  try {
    const [rawList, rawInterval, rawMode, rawColor] = await Promise.all([
      store.get<unknown>(GREETINGS_STORE_KEY),
      store.get<unknown>(GREETING_INTERVAL_STORE_KEY),
      store.get<unknown>(GREETING_MODE_STORE_KEY),
      store.get<unknown>(GREETING_COLOR_STORE_KEY),
    ]);
    if (settingsFromFile) {
      return {
        list: normalizeGreetingList(rawList),
        interval: normalizeInterval(rawInterval),
        mode: normalizeMode(rawMode),
        color: normalizeGreetingColor(rawColor),
      };
    }
    return {
      list: rawList != null ? normalizeGreetingList(rawList) : sync.list,
      interval: rawInterval != null ? normalizeInterval(rawInterval) : sync.interval,
      mode: rawMode != null ? normalizeMode(rawMode) : sync.mode,
      color: rawColor != null ? normalizeGreetingColor(rawColor) : sync.color,
    };
  } catch {
    return sync;
  }
}

/** 保存并双写（store 权威 + localStorage 镜像） */
export async function saveGreetingSettings(next: GreetingSettings): Promise<void> {
  const list = normalizeGreetingList(next.list);
  const interval = normalizeInterval(next.interval);
  const mode = normalizeMode(next.mode);
  const color = normalizeGreetingColor(next.color);

  // 先写 localStorage（快，供下一次首帧），失败不影响 store
  try {
    localStorage.setItem(GREETINGS_STORE_KEY, JSON.stringify(list));
    localStorage.setItem(GREETING_INTERVAL_STORE_KEY, String(interval));
    localStorage.setItem(GREETING_MODE_STORE_KEY, mode);
    localStorage.setItem(GREETING_COLOR_STORE_KEY, color);
  } catch {
    /* localStorage 满/被禁：store 仍会写，重启后能恢复 */
  }

  try {
    await store.set(GREETINGS_STORE_KEY, list);
    await store.set(GREETING_INTERVAL_STORE_KEY, interval);
    await store.set(GREETING_MODE_STORE_KEY, mode);
    await store.set(GREETING_COLOR_STORE_KEY, color);
    await store.save();
  } catch {
    /* 后端不可用：localStorage 已经写过了，至少本次会话内有效 */
  }
}

/**
 * 算出下一条该显示哪条。
 *
 * 顺序：index + 1 循环。
 * 随机：在「除当前这条以外」的候选里抽，避免连续两次同一条（看起来像没切换）。
 * 只有 0/1 条时返回原索引（调用方据此决定不启动定时器）。
 */
export function nextGreetingIndex(
  current: number,
  total: number,
  mode: GreetingRotateMode,
  random: () => number = Math.random
): number {
  if (total <= 1) return 0;
  const safeCurrent = current >= 0 && current < total ? current : 0;
  if (mode === "random") {
    // 从 total-1 个候选里抽，再把落在当前位之后的部分 +1，跳过自己
    const pick = Math.floor(random() * (total - 1));
    return pick >= safeCurrent ? pick + 1 : pick;
  }
  return (safeCurrent + 1) % total;
}
