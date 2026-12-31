// 从 src/contexts/background-context.tsx 拆分：背景模式类型、上下文接口与数量上限常量
import {
  native,
  deleteBackgroundAsset,
  deleteDownloadedWallpaper,
  validateDownloadedWallpapers,
  type DownloadedWallpaper,
} from "@/lib/native-bridge";
import {
  type TimeBgBoundaries,
  type TimeBgGroup,
  type TimePeriodKey,
  DEFAULT_TIME_BG_BOUNDARIES,
  TIME_PERIOD_KEYS,
  collectTimeBgVideoPaths,
  createEmptyTimeBgVideos,
  createTimeBgGroupId,
  isTimeBgBoundariesOrdered,
  isTimeBgGroupComplete,
  minutesToTimeString,
  parseTimeToMinutes,
  sanitizeTimeBgBoundaries,
  sanitizeTimeBgGroups,
} from "@/lib/time-background";

export type BackgroundMode = "none" | "image" | "dynamic" | "time" | "wallpaper";

/** 本地 Wallpaper Engine 工坊视频壁纸条目（只读复用原文件，不复制） */
export interface WallpaperEngineItem {
  name: string;
  path: string;
  /** 文件大小（字节，扫描时带回；用于下载按钮提示 / 持久化） */
  size?: number;
}

/** 灵动岛玻璃样式：real = SVG 折射的真实液态玻璃；frosted = 毛玻璃（模糊磨砂） */
export type IslandGlassMode = "real" | "frosted";

/**
 * 全局玻璃质感：
 * - off   关闭（实心卡片）
 * - liquid 液态玻璃：高光折射边 + 饱和度提升 + 玻璃辉光
 * - frost  毛玻璃：纯模糊磨砂，无折射高光、无辉光，更柔和
 */
export type GlassStyle = "off" | "liquid" | "frost";

/** 视频壁纸的轮换规则（只支持这两种） */
export type DynamicVideoRotateMode = "sequential" | "random";

export type WallpaperSource = "engine" | "downloaded" | "dynamic";
export interface WallpaperRotation {
  enabled: boolean;
  order: DynamicVideoRotateMode;
  trigger: "seconds" | "ended";
  seconds: number;
}
export const defaultWallpaperRotation: WallpaperRotation = {
  enabled: false, order: "sequential", trigger: "seconds", seconds: 10,
};
export const maxRotationSeconds = 2147483;

export interface BackgroundContextType {
  rotations: Record<WallpaperSource, WallpaperRotation>;
  updateRotation: (source: WallpaperSource, patch: Partial<WallpaperRotation>) => void;
  moveWallpaper: (source: WallpaperSource, index: number, offset: number) => void;
  activeRotation: WallpaperRotation | null;
  advanceWallpaper: () => boolean;
  backgroundMode: BackgroundMode;
  customBgImages: string[];
  activeBgIndex: number;
  /** 当前生效的视频壁纸（= dynamicBgVideos[activeDynamicVideoIndex]，兼容旧调用方） */
  dynamicBgVideo: string | null;
  /** 视频壁纸列表（和图片背景一样可放多个，最多 MAX_BG_VIDEOS 个） */
  dynamicBgVideos: string[];
  activeDynamicVideoIndex: number;
  /** 轮换规则：sequential = 顺序轮换，random = 随机轮换 */
  dynamicVideoRotateMode: DynamicVideoRotateMode;
  /** 本机 Wallpaper Engine 壁纸：功能总开关（外观页最底部，默认关闭） */
  wallpaperEngineEnabled: boolean;
  /** local-wallpapers 库是否可用（启动时快速探测；false 时开关置灰并显示红字提示） */
  wallpaperEngineInstalled: boolean;
  /** 扫描到的可用工坊视频壁纸列表（只读复用） */
  wallpaperEngineItems: WallpaperEngineItem[];
  activeWallpaperEngineIndex: number;
  /** 当前生效的工坊视频壁纸标识（backgroundMode === "wallpaper" 时显示）。
   *  工坊来源 = 原始绝对路径；已下载来源 = `wpdl://<相对文件名>` */
  wallpaperEngineVideo: string | null;
  /** 已下载到程序 wallpapers/ 的工坊壁纸（新胶囊「已下载的工坊壁纸」） */
  downloadedWallpapers: DownloadedWallpaper[];
  /** 新胶囊右侧开关「启用本机 wallpaper 壁纸」：勾选 = 播放已下载的工坊壁纸 */
  downloadedWallpaperEnabled: boolean;
  activeDownloadedIndex: number;
  /** 当前播放来源是否为已下载壁纸（勾选且列表非空） */
  wallpaperUsesDownloaded: boolean;
  setWallpaperEngineEnabled: (enabled: boolean) => void;
  setWallpaperEngineItems: (items: WallpaperEngineItem[]) => void;
  setActiveWallpaperEngineIndex: (index: number) => void;
  setDownloadedWallpaperEnabled: (enabled: boolean) => void;
  /** 下载完成后把条目加入已下载列表（同文件去重） */
  addDownloadedWallpaper: (item: DownloadedWallpaper) => void;
  setActiveDownloadedIndex: (index: number) => void;
  /** 删除一个已下载壁纸：先切走/释放视频占用 → 删文件 → 更新列表与索引；失败会回滚 */
  deleteDownloadedWallpaper: (item: DownloadedWallpaper) => Promise<{ ok: boolean; message: string }>;
  /** 新增一个视频壁纸；超过上限返回 false */
  addDynamicBgVideo: (video: string) => boolean;
  /** 移除第 index 个视频壁纸（不改磁盘文件，调用方负责清理副本） */
  removeDynamicBgVideo: (index: number) => void;
  setActiveDynamicVideoIndex: (index: number) => void;
  setDynamicVideoRotateMode: (mode: DynamicVideoRotateMode) => void;
  /** 时间变换壁纸：分组列表（默认空） */
  timeBgGroups: TimeBgGroup[];
  /** 时间变换壁纸：当前选中的分组 id（为空时自动取第一个完整分组） */
  timeBgActiveGroupId: string | null;
  /** 时间变换壁纸：时间段边界（每个时间段的开始时间 HH:MM） */
  timeBgBoundaries: TimeBgBoundaries;
  /** 玻璃质感三选一 */
  glassStyle: GlassStyle;
  /** 是否启用任意玻璃质感（由 glassStyle 派生，保留旧字段以兼容既有调用方） */
  liquidGlassEnabled: boolean;
  liquidGlassBlur: number;
  islandLiquidGlassEnabled: boolean;
  islandGlassMode: IslandGlassMode;
  backgroundBlur: number;
  carouselEnabled: boolean;
  jellyBounceEnabled: boolean;
  setBackgroundMode: (mode: BackgroundMode) => void;
  setCustomBgImages: (images: string[]) => void;
  addCustomBgImage: (image: string) => boolean;
  removeCustomBgImage: (index: number) => void;
  setActiveBgIndex: (index: number) => void;
  setDynamicBgVideo: (video: string | null) => void;
  /** 新增一个空分组（名称为空，需用户填写），返回新分组 id */
  addTimeBgGroup: () => string;
  renameTimeBgGroup: (id: string, name: string) => void;
  setTimeBgGroupVideo: (id: string, period: TimePeriodKey, video: string) => void;
  removeTimeBgGroupVideo: (id: string, period: TimePeriodKey) => void;
  deleteTimeBgGroup: (id: string) => void;
  setTimeBgActiveGroupId: (id: string | null) => void;
  /** 微调某个时间段的开始时间；顺序不合法（需 早晨<中午<下午<晚上）时拒绝并返回 false */
  setTimeBgBoundary: (period: TimePeriodKey, value: string) => boolean;
  setGlassStyle: (style: GlassStyle) => void;
  setLiquidGlassEnabled: (enabled: boolean) => void;
  setLiquidGlassBlur: (blur: number) => void;
  setIslandLiquidGlassEnabled: (enabled: boolean) => void;
  setIslandGlassMode: (mode: IslandGlassMode) => void;
  setBackgroundBlur: (blur: number) => void;
  setCarouselEnabled: (enabled: boolean) => void;
  setJellyBounceEnabled: (enabled: boolean) => void;
}

export const MAX_BG_IMAGES = 4;

/** 视频壁纸最多放几个（和图片背景一致） */
export const MAX_BG_VIDEOS = 4;
