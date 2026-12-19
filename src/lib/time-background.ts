/**
 * 时间变换壁纸：按时间段自动切换视频壁纸的分组数据模型与工具函数。
 *
 * 一个「分组」= 一组按时间播放的视频壁纸：
 *   早晨 / 中午 / 下午 / 晚上 四个时间段，每个时间段一个视频。
 * 最低要求：必须给分组起名字，并且至少上传「早晨」「晚上」两个视频
 * （中午、下午可选，没传时自动沿用前一个时间段的视频）。
 *
 * 时间段边界支持微调（time-bg-boundaries）：每个值是「该时间段的开始时间」，
 * 结束时间是下一个时间段的开始（晚上跨到次日早晨）。默认：
 *   早晨 06:00 / 中午 12:00 / 下午 14:00 / 晚上 18:00
 */

export type TimePeriodKey = "morning" | "noon" | "afternoon" | "evening";

export interface TimePeriodDef {
  key: TimePeriodKey;
  label: string;
  /** 是否必填（早晨、晚上必填） */
  required: boolean;
}

export const TIME_PERIODS: TimePeriodDef[] = [
  { key: "morning", label: "早晨", required: true },
  { key: "noon", label: "中午", required: false },
  { key: "afternoon", label: "下午", required: false },
  { key: "evening", label: "晚上", required: true },
];

export const TIME_PERIOD_KEYS: TimePeriodKey[] = TIME_PERIODS.map((p) => p.key);

/** 时间段边界（HH:MM，每个时间段的开始时间） */
export type TimeBgBoundaries = Record<TimePeriodKey, string>;

export const DEFAULT_TIME_BG_BOUNDARIES: TimeBgBoundaries = {
  morning: "06:00",
  noon: "12:00",
  afternoon: "14:00",
  evening: "18:00",
};

/** 时间变换切换动画：旧视频淡出 1.5s + 新视频淡入 1.5s = 整个 3s */
export const TIME_SWITCH_FADE_MS = 1500;

export type TimeBgVideos = Record<TimePeriodKey, string | null>;

export interface TimeBgGroup {
  id: string;
  name: string;
  videos: TimeBgVideos;
}

export function createEmptyTimeBgVideos(): TimeBgVideos {
  return { morning: null, noon: null, afternoon: null, evening: null };
}

export function createTimeBgGroupId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* 非安全上下文没有 randomUUID，走下面的兜底 */
  }
  return `tg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** HH:MM → 自 00:00 起的分钟数；非法返回 null */
export function parseTimeToMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/** 分钟数 → HH:MM（自动对 24 小时取模） */
export function minutesToTimeString(totalMinutes: number): string {
  const t = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(t / 60);
  const m = t % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** 边界是否合法：四个时间都有效，且严格满足 早晨 < 中午 < 下午 < 晚上 */
export function isTimeBgBoundariesOrdered(boundaries: TimeBgBoundaries): boolean {
  const vals = TIME_PERIOD_KEYS.map((k) => parseTimeToMinutes(boundaries[k]));
  if (vals.some((v) => v === null)) return false;
  for (let i = 1; i < vals.length; i++) {
    if ((vals[i] as number) <= (vals[i - 1] as number)) return false;
  }
  return true;
}

/** 清洗从设置文件读出来的边界数据；无效 / 顺序不对时回退默认值 */
export function sanitizeTimeBgBoundaries(raw: unknown): TimeBgBoundaries {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_TIME_BG_BOUNDARIES };
  const obj = raw as Record<string, unknown>;
  const next: TimeBgBoundaries = { ...DEFAULT_TIME_BG_BOUNDARIES };
  for (const key of TIME_PERIOD_KEYS) {
    const mins = parseTimeToMinutes(obj[key]);
    if (mins !== null) next[key] = minutesToTimeString(mins);
  }
  return isTimeBgBoundariesOrdered(next) ? next : { ...DEFAULT_TIME_BG_BOUNDARIES };
}

function boundaryMinutes(boundaries: TimeBgBoundaries | null | undefined): [number, number, number, number] {
  const safe =
    boundaries && isTimeBgBoundariesOrdered(boundaries) ? boundaries : DEFAULT_TIME_BG_BOUNDARIES;
  return [
    parseTimeToMinutes(safe.morning) as number,
    parseTimeToMinutes(safe.noon) as number,
    parseTimeToMinutes(safe.afternoon) as number,
    parseTimeToMinutes(safe.evening) as number,
  ];
}

/** 当前时刻落在哪个时间段 */
export function getTimePeriodKey(
  date: Date = new Date(),
  boundaries: TimeBgBoundaries = DEFAULT_TIME_BG_BOUNDARIES
): TimePeriodKey {
  const [m, n, a, e] = boundaryMinutes(boundaries);
  const now = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
  if (now >= m && now < n) return "morning";
  if (now >= n && now < a) return "noon";
  if (now >= a && now < e) return "afternoon";
  return "evening";
}

/** 距离下一个时间段边界还有多少毫秒（用于精确到点触发切换） */
export function msUntilNextTimePeriodChange(
  date: Date = new Date(),
  boundaries: TimeBgBoundaries = DEFAULT_TIME_BG_BOUNDARIES
): number {
  const mins = boundaryMinutes(boundaries);
  const nowMs =
    ((date.getHours() * 60 + date.getMinutes()) * 60 + date.getSeconds()) * 1000 +
    date.getMilliseconds();
  for (const m of mins) {
    const diff = m * 60000 - nowMs;
    if (diff > 0) return diff;
  }
  return mins[0] * 60000 + 86400000 - nowMs;
}

/** 某个时间段当前的起止时间文案（晚上结束时间是次日早晨） */
export function getTimePeriodRangeLabel(
  key: TimePeriodKey,
  boundaries: TimeBgBoundaries = DEFAULT_TIME_BG_BOUNDARIES
): string {
  const safe =
    boundaries && isTimeBgBoundariesOrdered(boundaries) ? boundaries : DEFAULT_TIME_BG_BOUNDARIES;
  const idx = TIME_PERIOD_KEYS.indexOf(key);
  const nextKey = TIME_PERIOD_KEYS[(idx + 1) % TIME_PERIOD_KEYS.length];
  return `${safe[key]} - ${safe[nextKey]}`;
}

/** 分组是否满足最低要求：必须起名 + 至少上传早晨与晚上两个视频 */
export function isTimeBgGroupComplete(group: TimeBgGroup): boolean {
  return !!group.name.trim() && !!group.videos.morning && !!group.videos.evening;
}

/**
 * 取当前时刻该分组应播放的视频：
 * 优先当前时间段；该段没传视频时向前（按 早晨→中午→下午→晚上 循环）找最近一个
 * 已上传的时段，保证「中午/下午没传」时延续前一个时段的视频而不黑屏。
 */
export function resolveTimeBgVideo(
  group: TimeBgGroup,
  date: Date = new Date(),
  boundaries: TimeBgBoundaries = DEFAULT_TIME_BG_BOUNDARIES
): string | null {
  const currentKey = getTimePeriodKey(date, boundaries);
  const startIndex = TIME_PERIOD_KEYS.indexOf(currentKey);
  for (let step = 0; step < TIME_PERIOD_KEYS.length; step++) {
    const key = TIME_PERIOD_KEYS[(startIndex - step + TIME_PERIOD_KEYS.length) % TIME_PERIOD_KEYS.length];
    const v = group.videos[key];
    if (v) return v;
  }
  return null;
}

/**
 * 实际生效的分组：
 * - 指定的 activeId 存在且完整 → 用它
 * - 否则用第一个完整分组
 * - 没有完整分组 → null（时间变换模式下没有可播放的壁纸）
 */
export function pickActiveTimeBgGroup(groups: TimeBgGroup[], activeId: string | null): TimeBgGroup | null {
  if (activeId) {
    const chosen = groups.find((g) => g.id === activeId);
    if (chosen && isTimeBgGroupComplete(chosen)) return chosen;
  }
  return groups.find(isTimeBgGroupComplete) ?? null;
}

function normalizeVideoPath(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

/** 清洗从设置文件读出来的分组数据（丢弃脏数据，不抛异常） */
export function sanitizeTimeBgGroups(raw: unknown): TimeBgGroup[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TimeBgGroup[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : createTimeBgGroupId();
    if (seen.has(id)) continue; // 重复 id 只保留第一个
    seen.add(id);
    const name = typeof obj.name === "string" ? obj.name : "";
    const vidsRaw = (obj.videos && typeof obj.videos === "object" ? obj.videos : {}) as Record<string, unknown>;
    const videos = createEmptyTimeBgVideos();
    for (const key of TIME_PERIOD_KEYS) {
      videos[key] = normalizeVideoPath(vidsRaw[key]);
    }
    out.push({ id, name, videos });
  }
  return out;
}

/** 收集所有分组里用到的视频路径（用于资源校验 / 删除前检查是否仍被引用） */
export function collectTimeBgVideoPaths(groups: TimeBgGroup[]): string[] {
  const out: string[] = [];
  for (const g of groups) {
    for (const key of TIME_PERIOD_KEYS) {
      const v = g.videos[key];
      if (v) out.push(v);
    }
  }
  return out;
}
