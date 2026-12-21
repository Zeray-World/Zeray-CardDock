"use client";

import { createContext, useContext, useState, ReactNode, useEffect, useRef, useCallback, useMemo } from "react";
import { useColorMode } from "@chakra-ui/react";
import { store } from "@/lib/store";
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

type BackgroundMode = "none" | "preset" | "image" | "dynamic" | "time" | "wallpaper";

/** 本地 Wallpaper Engine 工坊视频壁纸条目（只读复用原文件，不复制） */
export interface WallpaperEngineItem {
  name: string;
  path: string;
  /** 文件大小（字节，扫描时带回；用于下载按钮提示 / 持久化） */
  size?: number;
}

interface PresetBackground {
  id: number;
  name: string;
  path: string;
}

const PRESET_BACKGROUNDS: PresetBackground[] = [
  { id: 1, name: "预设1", path: "/backgrounds/preset1.webp" },
  { id: 2, name: "预设2", path: "/backgrounds/preset2.webp" },
  { id: 3, name: "预设3", path: "/backgrounds/preset3.webp" },
  { id: 4, name: "预设4", path: "/backgrounds/preset4.webp" },
];

/** 灵动岛玻璃样式：real = SVG 折射的真实液态玻璃；frosted = 毛玻璃（模糊磨砂） */
type IslandGlassMode = "real" | "frosted";

/**
 * 全局玻璃质感：
 * - off   关闭（实心卡片）
 * - liquid 液态玻璃：高光折射边 + 饱和度提升 + 玻璃辉光
 * - frost  毛玻璃：纯模糊磨砂，无折射高光、无辉光，更柔和
 */
export type GlassStyle = "off" | "liquid" | "frost";

/** 视频壁纸的轮换规则（只支持这两种） */
export type DynamicVideoRotateMode = "sequential" | "random";

interface BackgroundContextType {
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
  activePresetIndex: number;
  presetBackgrounds: PresetBackground[];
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
  setActivePresetIndex: (index: number) => void;
  setCarouselEnabled: (enabled: boolean) => void;
  setJellyBounceEnabled: (enabled: boolean) => void;
}

const BackgroundContext = createContext<BackgroundContextType>({
  backgroundMode: "none",
  customBgImages: [],
  activeBgIndex: 0,
  dynamicBgVideo: null,
  dynamicBgVideos: [],
  activeDynamicVideoIndex: 0,
  dynamicVideoRotateMode: "sequential",
  wallpaperEngineEnabled: false,
  wallpaperEngineInstalled: true,
  wallpaperEngineItems: [],
  activeWallpaperEngineIndex: 0,
  wallpaperEngineVideo: null,
  downloadedWallpapers: [],
  downloadedWallpaperEnabled: false,
  activeDownloadedIndex: 0,
  wallpaperUsesDownloaded: false,
  setWallpaperEngineEnabled: () => {},
  setWallpaperEngineItems: () => {},
  setActiveWallpaperEngineIndex: () => {},
  setDownloadedWallpaperEnabled: () => {},
  addDownloadedWallpaper: () => {},
  setActiveDownloadedIndex: () => {},
  deleteDownloadedWallpaper: async () => ({ ok: false, message: "当前不在桌面环境" }),
  addDynamicBgVideo: () => false,
  removeDynamicBgVideo: () => {},
  setActiveDynamicVideoIndex: () => {},
  setDynamicVideoRotateMode: () => {},
  timeBgGroups: [],
  timeBgActiveGroupId: null,
  timeBgBoundaries: { ...DEFAULT_TIME_BG_BOUNDARIES },
  glassStyle: "off",
  liquidGlassEnabled: false,
  liquidGlassBlur: 10,
  islandLiquidGlassEnabled: false,
  islandGlassMode: "real",
  backgroundBlur: 0,
  activePresetIndex: 0,
  presetBackgrounds: PRESET_BACKGROUNDS,
  carouselEnabled: false,
  jellyBounceEnabled: false,
  setBackgroundMode: () => {},
  setCustomBgImages: () => {},
  addCustomBgImage: () => false,
  removeCustomBgImage: () => {},
  setActiveBgIndex: () => {},
  setDynamicBgVideo: () => {},
  addTimeBgGroup: () => "",
  renameTimeBgGroup: () => {},
  setTimeBgGroupVideo: () => {},
  removeTimeBgGroupVideo: () => {},
  deleteTimeBgGroup: () => {},
  setTimeBgActiveGroupId: () => {},
  setTimeBgBoundary: () => false,
  setGlassStyle: () => {},
  setLiquidGlassEnabled: () => {},
  setLiquidGlassBlur: () => {},
  setIslandLiquidGlassEnabled: () => {},
  setIslandGlassMode: () => {},
  setBackgroundBlur: () => {},
  setActivePresetIndex: () => {},
  setCarouselEnabled: () => {},
  setJellyBounceEnabled: () => {},
});

export function useBackground() {
  return useContext(BackgroundContext);
}


export const MAX_BG_IMAGES = 4;
/** 视频壁纸最多放几个（和图片背景一致） */
export const MAX_BG_VIDEOS = 4;

export function BackgroundProvider({ children }: { children: ReactNode }) {
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>("none");
  const [customBgImages, setCustomBgImages] = useState<string[]>([]);
  const [activeBgIndex, setActiveBgIndex] = useState(0);
  const [dynamicBgVideos, setDynamicBgVideos] = useState<string[]>([]);
  const [activeDynamicVideoIndex, setActiveDynamicVideoIndexState] = useState(0);
  const [dynamicVideoRotateMode, setDynamicVideoRotateModeState] =
    useState<DynamicVideoRotateMode>("sequential");
  /** 当前生效的视频（兼容旧的单视频读取方：main-layout / 标题取色） */
  const dynamicBgVideo = dynamicBgVideos[activeDynamicVideoIndex] ?? dynamicBgVideos[0] ?? null;
  /** 本机 Wallpaper Engine 壁纸 */
  const [wallpaperEngineEnabled, setWallpaperEngineEnabledState] = useState(false);
  const [wallpaperEngineInstalled, setWallpaperEngineInstalled] = useState(true);
  const [wallpaperEngineItems, setWallpaperEngineItemsState] = useState<WallpaperEngineItem[]>([]);
  const [activeWallpaperEngineIndex, setActiveWallpaperEngineIndexState] = useState(0);
  /** 已下载的工坊壁纸（wallpapers/ 里的副本）：列表 / 开关 / 当前项 */
  const [downloadedWallpapers, setDownloadedWallpapersState] = useState<DownloadedWallpaper[]>([]);
  const [downloadedWallpaperEnabled, setDownloadedWallpaperEnabledState] = useState(false);
  const [activeDownloadedIndex, setActiveDownloadedIndexState] = useState(0);
  // 播放来源：新开关开着且列表非空 → 播放已下载壁纸；否则播放上方工坊列表
  const wallpaperUsesDownloaded = downloadedWallpaperEnabled && downloadedWallpapers.length > 0;
  const wallpaperDownloadedActive = downloadedWallpapers[activeDownloadedIndex] ?? downloadedWallpapers[0] ?? null;
  const wallpaperEngineVideo = wallpaperUsesDownloaded
    ? wallpaperDownloadedActive
      ? `wpdl://${wallpaperDownloadedActive.file}`
      : null
    : wallpaperEngineItems[activeWallpaperEngineIndex]?.path ?? wallpaperEngineItems[0]?.path ?? null;
  const [liquidGlassBlur, setLiquidGlassBlur] = useState(10);
  const [glassStyle, setGlassStyleState] = useState<GlassStyle>("off");
  // 由 glassStyle 派生：任何非 off 的玻璃样式都视为「启用玻璃」
  const liquidGlassEnabled = glassStyle !== "off";
  const [islandLiquidGlassEnabled, setIslandLiquidGlassEnabled] = useState(false);
  const [islandGlassMode, setIslandGlassMode] = useState<IslandGlassMode>("real");
  const [backgroundBlur, setBackgroundBlur] = useState(0);
  const [activePresetIndex, setActivePresetIndex] = useState(0);
  const [carouselEnabled, setCarouselEnabled] = useState(false);
  const [jellyBounceEnabled, setJellyBounceEnabled] = useState(false);
  const [timeBgGroups, setTimeBgGroups] = useState<TimeBgGroup[]>([]);
  const [timeBgActiveGroupId, setTimeBgActiveGroupIdState] = useState<string | null>(null);
  const [timeBgBoundaries, setTimeBgBoundaries] = useState<TimeBgBoundaries>({ ...DEFAULT_TIME_BG_BOUNDARIES });
  // 同步镜像：事件回调里需要读「最新」的分组/动态视频，避免闭包拿到旧值
  const timeBgGroupsRef = useRef<TimeBgGroup[]>([]);
  const timeBgActiveGroupIdRef = useRef<string | null>(null);
  const timeBgBoundariesRef = useRef<TimeBgBoundaries>({ ...DEFAULT_TIME_BG_BOUNDARIES });
  /** 视频壁纸列表的同步镜像（事件回调 / 快速连点防闭包过期，同 customBgImagesRef） */
  const dynamicBgVideosRef = useRef<string[]>([]);
  const activeDynamicVideoIndexRef = useRef(0);
  const wallpaperEngineItemsRef = useRef<WallpaperEngineItem[]>([]);
  const activeWallpaperEngineIndexRef = useRef(0);
  /** 已下载壁纸的同步镜像（事件回调 / 删除 / 轮换里读最新值） */
  const downloadedWallpapersRef = useRef<DownloadedWallpaper[]>([]);
  const downloadedWallpaperEnabledRef = useRef(false);
  const activeDownloadedIndexRef = useRef(0);

  const { colorMode } = useColorMode();

  // 同步 Tooltip 样式到 CSS 变量：跟随液态玻璃开关与深浅主题，由 theme.ts 的 Tooltip baseStyle 消费。
  // 液态玻璃开启 → 半透明 + 模糊；关闭 → 实心胶囊（不再是液态玻璃效果）。
  useEffect(() => {
    const root = document.documentElement;
    const glass = liquidGlassEnabled;
    const isDark = colorMode === "dark";
    const bg = glass
      ? isDark ? "rgba(28,28,32,0.66)" : "rgba(255,255,255,0.55)"
      : isDark ? "#262626" : "#ffffff";
    const fg = isDark ? "#f0f0f0" : "#1a1a1a";
    const border = glass
      ? isDark ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.5)"
      : isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.10)";
    root.style.setProperty("--nexbox-tooltip-bg", bg);
    root.style.setProperty("--nexbox-tooltip-fg", fg);
    root.style.setProperty("--nexbox-tooltip-border", border);
    root.style.setProperty("--nexbox-tooltip-blur", glass ? "blur(12px) saturate(1.4)" : "none");
  }, [liquidGlassEnabled, colorMode]);

  useEffect(() => {
    async function loadSettings() {
      try {
        // 启动时快速尝试动态导入 local-wallpapers（库缺失时把启用开关置灰并提示红字，
        // 避免用户用 AI 直接构建、没跑 安装依赖.py 时点了启用却没有任何反应）
        let wallpaperLibAvailable = true;
        try {
          const chk = await native.call<{ ok: boolean; version?: string }>("check_local_wallpapers");
          if (chk && typeof chk === "object") wallpaperLibAvailable = !!chk.ok;
        } catch {
          /* 探测失败（无后端/接口异常）按可用处理，不误伤 */
        }
        setWallpaperEngineInstalled(wallpaperLibAvailable);

        // 批量读取所有设置，减少 store IO 调用次数
        const [savedMode, savedImages, savedActiveIndex, savedDynamicVideo, savedVideosRaw, savedActiveVideoIndex, savedRotateMode, savedWallpaperEnabled, savedWallpaperItemsRaw, savedWallpaperActiveIndex, savedLiquidGlass, savedLiquidGlassBlur, savedIslandLiquidGlass, savedBgBlur, savedActivePreset, savedCarousel, savedJellyBounce, hasLaunched, savedIslandGlassMode, savedGlassStyle, savedTimeGroupsRaw, savedTimeActiveGroup, savedTimeBoundariesRaw, savedDownloadedItemsRaw, savedDownloadedEnabled, savedDownloadedActiveIndex] =
          await Promise.all([
            store.get<string>("background-mode"),
            store.get<string[]>("custom-bg-images"),
            store.get<number>("active-bg-index"),
            store.get<string>("dynamic-bg-video"),
            store.get<unknown>("dynamic-bg-videos"),
            store.get<number>("active-dynamic-video-index"),
            store.get<string>("dynamic-video-rotate-mode"),
            store.get<boolean>("wallpaper-engine-enabled"),
            store.get<unknown>("wallpaper-engine-items"),
            store.get<number>("wallpaper-engine-active-index"),
            store.get<boolean>("liquid-glass-enabled"),
            store.get<number>("liquid-glass-blur"),
            store.get<boolean>("island-liquid-glass-enabled"),
            store.get<number>("background-blur"),
            store.get<number>("active-preset-index"),
            store.get<boolean>("carousel-enabled"),
            store.get<boolean>("jelly-bounce-enabled"),
            store.get<boolean>("has-launched"),
            store.get<string>("island-glass-mode"),
            store.get<string>("glass-style"),
            store.get<unknown>("time-bg-groups"),
            store.get<string>("time-bg-active-group"),
            store.get<unknown>("time-bg-boundaries"),
            store.get<unknown>("wallpaper-downloaded-items"),
            store.get<boolean>("wallpaper-downloaded-enabled"),
            store.get<number>("wallpaper-downloaded-active-index"),
          ]);

        // 透明液态玻璃已移除：旧版模式 / 增强设置一律删除，统一走毛玻璃
        // MR 霓虹背景已替换为「时间变换」，旧的配色设置一并清掉
        const [savedLiquidGlassMode, savedLiquidGlassEnhanced, savedMrColorMode, savedMrCustomColor] = await Promise.all([
          store.get<string>("liquid-glass-mode"),
          store.get<boolean>("liquid-glass-enhanced"),
          store.get<string>("mr-color-mode"),
          store.get<string>("mr-custom-color"),
        ]);
        if (savedLiquidGlassMode !== null && savedLiquidGlassMode !== undefined) {
          persistDelete("liquid-glass-mode");
        }
        if (savedLiquidGlassEnhanced !== null && savedLiquidGlassEnhanced !== undefined) {
          persistDelete("liquid-glass-enhanced");
        }
        if (savedMrColorMode !== null && savedMrColorMode !== undefined) {
          persistDelete("mr-color-mode");
        }
        if (savedMrCustomColor !== null && savedMrCustomColor !== undefined) {
          persistDelete("mr-custom-color");
        }

        // ── 背景资源存在性校验（自愈 + 回退）────────────────────────────
        // dynamic-bg-video / custom-bg-images 存的是「复制进项目根 backgrounds/
        // 时的**绝对路径**」。项目文件夹改名 / 搬动 / 从旧项目继承设置后，这些
        // 绝对路径会悬空 —— 前端只拿文件名走 /user-backgrounds/* 路由，文件不在
        // 当前项目的 backgrounds/ 里就 404，表现为「背景无声消失」。
        // （2026-12-13 实测：设置里留着已删除的旧项目 NexBox 的视频路径，
        //   无论 exe 还是 启动.py 启动背景都是黑的，用户只能删掉重新上传。）
        //
        // 这里把所有资源一次性交给后端校验（resolve_background_assets）：
        //   · backgrounds/ 里还有同名文件 → 自愈：写回新路径（项目改名后自动接上）
        //   · 彻底丢了 → 清掉该设置；动态/图片背景丢失时回退预设壁纸，
        //     绝不再无声黑屏。写盘走统一的 persist（250ms 合并），只在校验结果
        //     有变化时才落盘，避免每次启动都写 设置.json。
        // 视频壁纸：新数据是数组 dynamic-bg-videos；老数据只有单个 dynamic-bg-video → 迁移成第一项
        const savedVideoArray =
          savedVideosRaw && Array.isArray(savedVideosRaw)
            ? savedVideosRaw.filter((v): v is string => typeof v === "string" && !!v.trim())
            : [];
        let effectiveVideos: string[] =
          savedVideoArray.length > 0
            ? [...new Set(savedVideoArray)].slice(0, MAX_BG_VIDEOS)
            : typeof savedDynamicVideo === "string" && savedDynamicVideo
              ? [savedDynamicVideo]
              : [];
        /** 老数据（只有单视频键）迁移后需要把新数组写回设置 */
        const videoListWasLegacy =
          (!savedVideosRaw || !Array.isArray(savedVideosRaw) || savedVideosRaw.length === 0) &&
          effectiveVideos.length > 0;
        let videosPersistedChanged = false;
        let effectiveActiveVideoIndex =
          typeof savedActiveVideoIndex === "number" && Number.isFinite(savedActiveVideoIndex)
            ? Math.max(0, Math.min(Math.floor(savedActiveVideoIndex), MAX_BG_VIDEOS - 1))
            : 0;
        const effectiveRotateMode: DynamicVideoRotateMode =
          savedRotateMode === "random" ? "random" : "sequential";
        // 本机 Wallpaper Engine 壁纸：清洗持久化数据；启动时交给后端校验路径是否仍有效
        // （取消订阅 / 卸载 Wallpaper Engine 后自动剔除失效项，绝不让悬空路径拖垮启动）
        let effectiveWallpaperItems: WallpaperEngineItem[] = Array.isArray(savedWallpaperItemsRaw)
          ? savedWallpaperItemsRaw
              .filter(
                (it): it is { name?: unknown; path: unknown } =>
                  !!it && typeof it === "object" && typeof (it as any).path === "string"
              )
              .map((it) => ({
                name: typeof it.name === "string" && it.name.trim() ? it.name : "",
                path: String((it as any).path),
              }))
              .filter((it) => !!it.path.trim())
          : [];
        let wallpaperItemsChanged = false;
        {
          // 同路径去重（Windows 不区分大小写）
          const seenPaths = new Set<string>();
          effectiveWallpaperItems = effectiveWallpaperItems.filter((it) => {
            const key = it.path.toLowerCase();
            if (seenPaths.has(key)) {
              wallpaperItemsChanged = true;
              return false;
            }
            seenPaths.add(key);
            return true;
          });
          if (effectiveWallpaperItems.length > 0) {
            try {
              const r = await native.call<{ ok: boolean; items: WallpaperEngineItem[] }>(
                "validate_wallpaper_engine_items",
                effectiveWallpaperItems
              );
              if (r?.ok && Array.isArray(r.items)) {
                const before = effectiveWallpaperItems.length;
                effectiveWallpaperItems = r.items.filter((it) => !!it?.path);
                if (effectiveWallpaperItems.length !== before) wallpaperItemsChanged = true;
              }
            } catch {
              // 校验失败（无后端 / 接口异常）就按原列表继续，不挡住启动
            }
          }
        }
        let effectiveWallpaperActiveIndex =
          typeof savedWallpaperActiveIndex === "number" && Number.isFinite(savedWallpaperActiveIndex)
            ? Math.max(0, Math.floor(savedWallpaperActiveIndex))
            : 0;
        if (effectiveWallpaperItems.length === 0) {
          effectiveWallpaperActiveIndex = 0;
        } else if (effectiveWallpaperActiveIndex >= effectiveWallpaperItems.length) {
          effectiveWallpaperActiveIndex = effectiveWallpaperItems.length - 1;
        }
        const wallpaperEngineEnabledEffective = savedWallpaperEnabled === true;
        // 已下载工坊壁纸：清洗持久化数据 + 启动校验 wallpapers/ 里的文件是否还在
        // （存的是相对文件名，换电脑 / 搬目录不受影响；只有文件真被外部删了才剔除并修正索引）
        let effectiveDownloaded: DownloadedWallpaper[] = Array.isArray(savedDownloadedItemsRaw)
          ? savedDownloadedItemsRaw
              .filter(
                (it): it is Record<string, unknown> =>
                  !!it && typeof it === "object" && typeof (it as any).file === "string"
              )
              .map((it) => ({
                id: typeof it.id === "string" && it.id.trim() ? it.id : String(it.file),
                name: typeof it.name === "string" && it.name.trim() ? it.name : String(it.file),
                file: String(it.file),
                sourcePath: typeof it.sourcePath === "string" ? it.sourcePath : "",
                size: typeof it.size === "number" && Number.isFinite(it.size) ? it.size : 0,
                addedAt: typeof it.addedAt === "number" && Number.isFinite(it.addedAt) ? it.addedAt : 0,
              }))
          : [];
        let downloadedItemsChanged = false;
        {
          const seenFiles = new Set<string>();
          const deduped = effectiveDownloaded.filter((it) => {
            const key = it.file.toLowerCase();
            if (seenFiles.has(key)) return false;
            seenFiles.add(key);
            return true;
          });
          if (deduped.length !== effectiveDownloaded.length) downloadedItemsChanged = true;
          effectiveDownloaded = deduped;
          if (effectiveDownloaded.length > 0) {
            try {
              const r = await validateDownloadedWallpapers(effectiveDownloaded);
              if (r.ok) {
                if (r.items.length !== effectiveDownloaded.length) downloadedItemsChanged = true;
                effectiveDownloaded = r.items;
              }
            } catch {
              // 校验异常（浏览器预览 / 无后端）按原列表继续，不挡启动
            }
          }
        }
        let effectiveDownloadedActiveIndex =
          typeof savedDownloadedActiveIndex === "number" && Number.isFinite(savedDownloadedActiveIndex)
            ? Math.max(0, Math.floor(savedDownloadedActiveIndex))
            : 0;
        if (effectiveDownloaded.length === 0) {
          effectiveDownloadedActiveIndex = 0;
        } else if (effectiveDownloadedActiveIndex >= effectiveDownloaded.length) {
          effectiveDownloadedActiveIndex = effectiveDownloaded.length - 1;
        }
        const downloadedEnabledEffective =
          savedDownloadedEnabled === true && effectiveDownloaded.length > 0;
        // 上方「启用本机 Wallpaper Engine 壁纸」与下方「启用本机 wallpaper 壁纸」联动：
        // 任一开着都算启用壁纸背景；新开关开着时优先播放已下载壁纸（不依赖 local-wallpapers 库）。
        const wallpaperWantEnabled = wallpaperEngineEnabledEffective || downloadedEnabledEffective;
        const wallpaperHasPlayable =
          (downloadedEnabledEffective && effectiveDownloaded.length > 0) ||
          (wallpaperLibAvailable && effectiveWallpaperItems.length > 0);
        const wallpaperEnabledEffective = wallpaperWantEnabled && wallpaperHasPlayable;
        // 先按原值初始化：校验失败/无后端时必须保留原列表继续用，
        // 不能留 null（后面会走 else 清空 customBgImages，再加新图就把设置里的旧列表覆盖掉）。
        const savedImageArray = savedImages && Array.isArray(savedImages) ? savedImages : null;
        let effectiveImages: string[] | null =
          savedImageArray && savedImageArray.length > 0
            ? savedImageArray.filter((img): img is string => typeof img === "string" && !!img)
            : null;
        let videoMissing = false;
        // 时间变换壁纸分组：清洗脏数据 + 校验每个视频路径（自愈 / 清空丢失项）
        let effectiveTimeGroups = sanitizeTimeBgGroups(savedTimeGroupsRaw);
        let timeActiveId =
          typeof savedTimeActiveGroup === "string" && savedTimeActiveGroup ? savedTimeActiveGroup : null;
        const storedToCheck: string[] = [];
        for (const v of effectiveVideos) storedToCheck.push(v);
        if (savedImages && Array.isArray(savedImages)) {
          for (const img of savedImages) {
            if (typeof img === "string" && img) storedToCheck.push(img);
          }
        }
        for (const p of collectTimeBgVideoPaths(effectiveTimeGroups)) storedToCheck.push(p);
        if (storedToCheck.length > 0) {
          try {
            const r = await native.call<{
              ok: boolean;
              results: Array<{ stored: string; exists: boolean; path: string | null; healed: boolean }>;
            }>("resolve_background_assets", storedToCheck);
            if (r?.ok && Array.isArray(r.results)) {
              const byStored = new Map(r.results.map((it) => [it.stored, it]));

              // 视频列表：丢失项剔除、同名自愈写回新路径；有变化才写盘
              if (effectiveVideos.length > 0) {
                const nextVideos: string[] = [];
                let changed = false;
                for (const v of effectiveVideos) {
                  const res = byStored.get(v);
                  if (!res || !res.exists) {
                    changed = true;
                    continue;
                  }
                  const finalV = res.healed && res.path ? res.path : v;
                  if (finalV !== v) changed = true;
                  nextVideos.push(finalV);
                }
                if (nextVideos.length === 0) videoMissing = true;
                effectiveVideos = nextVideos;
                if (changed) {
                  videosPersistedChanged = true;
                  if (effectiveVideos.length > 0) {
                    persist("dynamic-bg-videos", effectiveVideos);
                    const idx = Math.min(effectiveActiveVideoIndex, effectiveVideos.length - 1);
                    persist("dynamic-bg-video", effectiveVideos[idx]);
                  } else {
                    persistDelete("dynamic-bg-videos");
                    persistDelete("dynamic-bg-video");
                  }
                }
              }

              // 图片列表：过滤丢失项、替换自愈项；列表有变化才写盘
              if (savedImages && Array.isArray(savedImages)) {
                const next: string[] = [];
                let changed = false;
                for (const img of savedImages) {
                  if (typeof img !== "string" || !img) {
                    changed = true; // 脏数据直接剔除
                    continue;
                  }
                  const res = byStored.get(img);
                  if (res && !res.exists) {
                    changed = true;
                    continue;
                  }
                  const finalImg = res?.healed && res.path ? res.path : img;
                  next.push(finalImg);
                  if (finalImg !== img) changed = true;
                }
                effectiveImages = next;
                if (changed) {
                  if (next.length > 0) persist("custom-bg-images", next);
                  else persistDelete("custom-bg-images");
                }
              }

              // 时间变换分组里的视频：丢失的清空该时段；同名自愈则写回新路径
              let timeGroupsChanged = false;
              effectiveTimeGroups = effectiveTimeGroups.map((group) => {
                let changed = false;
                const videos = { ...group.videos };
                for (const key of TIME_PERIOD_KEYS) {
                  const v = videos[key];
                  if (!v) continue;
                  const res = byStored.get(v);
                  if (!res || !res.exists) {
                    videos[key] = null;
                    changed = true;
                  } else if (res.healed && res.path && res.path !== v) {
                    videos[key] = res.path;
                    changed = true;
                  }
                }
                if (!changed) return group;
                timeGroupsChanged = true;
                return { ...group, videos };
              });
              if (timeGroupsChanged) {
                if (effectiveTimeGroups.length > 0) persist("time-bg-groups", effectiveTimeGroups);
                else persistDelete("time-bg-groups");
              }
            }
          } catch (e) {
            // 校验失败（无后端/接口异常）就按原值继续，绝不因为校验挡住启动
            console.warn("[背景] 资源存在性校验失败（按原值继续）：", e);
          }
        }
        // 图片模式但图片全丢了：同样回退预设壁纸
        const imagesMissing =
          Array.isArray(savedImages) && savedImages.length > 0 && !!effectiveImages && effectiveImages.length === 0;
        // 时间变换模式但没有任何完整分组（无可用视频）：同样回退预设壁纸，避免黑屏
        const timeMissing = !effectiveTimeGroups.some(isTimeBgGroupComplete);

        // 检测是否首次启动
        if (!hasLaunched) {
          // 首次启动默认启用预设背景和自动轮播，并直接持久化
          const defaultMode: BackgroundMode = "preset";
          const defaultPresetIndex = 0;
          const defaultCarousel = true;
          setBackgroundMode(defaultMode);
          setActivePresetIndex(defaultPresetIndex);
          setCarouselEnabled(defaultCarousel);
          await store.set("background-mode", defaultMode);
          await store.set("active-preset-index", defaultPresetIndex);
          await store.set("carousel-enabled", defaultCarousel);
          await store.set("has-launched", true);
          await store.save();
        } else {
          // 非首次启动，加载保存的设置
          if (savedMode && ["none", "preset", "image", "dynamic", "time", "wallpaper"].includes(savedMode)) {
            if (
              (savedMode === "dynamic" && videoMissing) ||
              (savedMode === "image" && imagesMissing) ||
              (savedMode === "time" && timeMissing) ||
              (savedMode === "wallpaper" && !wallpaperEnabledEffective)
            ) {
              // 动态视频 / 自定义图片 / 时间变换分组已全部丢失：回退预设壁纸，而不是无声黑屏。
              // 回退要写盘 —— 不然下次启动又会走一遍「加载悬空模式 → 回退」的循环。
              setBackgroundMode("preset");
              persist("background-mode", "preset");
            } else {
              setBackgroundMode(savedMode as BackgroundMode);
            }
          } else if (savedMode === "mr") {
            // 旧版 MR 霓虹背景已替换为「时间变换」，且旧设置没有分组 → 回退预设壁纸
            setBackgroundMode("preset");
            persist("background-mode", "preset");
          }
          if (savedActivePreset !== null && savedActivePreset !== undefined) {
            setActivePresetIndex(savedActivePreset);
          }
          if (savedCarousel !== null && savedCarousel !== undefined) {
            setCarouselEnabled(savedCarousel);
          }
        }

        if (effectiveImages) {
          // 用校验/自愈后的图片列表（丢失项已剔除、悬空路径已改写）
          setCustomBgImages(effectiveImages);
          // 选中索引越界（丢失项被过滤后列表变短）就收敛到最后一张，并写回
          if (
            savedActiveIndex !== null &&
            savedActiveIndex !== undefined &&
            savedActiveIndex >= effectiveImages.length
          ) {
            const clamped = Math.max(0, effectiveImages.length - 1);
            setActiveBgIndex(clamped);
            persist("active-bg-index", clamped);
          }
        } else {
          setCustomBgImages([]);
        }
        if (savedActiveIndex !== null && savedActiveIndex !== undefined && !effectiveImages) {
          setActiveBgIndex(savedActiveIndex);
        }
        // 视频壁纸列表 + 当前选中：越界收敛；新数组键写入设置，同时同步旧的单视频键（兼容旧读取方）
        if (effectiveVideos.length > 0) {
          const clamped = Math.max(0, Math.min(effectiveActiveVideoIndex, effectiveVideos.length - 1));
          const needsWrite = videoListWasLegacy || videosPersistedChanged || clamped !== effectiveActiveVideoIndex;
          effectiveActiveVideoIndex = clamped;
          if (needsWrite) {
            persist("dynamic-bg-videos", effectiveVideos);
            persist("dynamic-bg-video", effectiveVideos[clamped]);
            persist("active-dynamic-video-index", clamped);
          }
        } else {
          effectiveActiveVideoIndex = 0;
        }
        dynamicBgVideosRef.current = effectiveVideos;
        activeDynamicVideoIndexRef.current = effectiveActiveVideoIndex;
        setDynamicBgVideos(effectiveVideos);
        setActiveDynamicVideoIndexState(effectiveActiveVideoIndex);
        setDynamicVideoRotateModeState(effectiveRotateMode);
        // 本机 Wallpaper Engine 壁纸：写入状态与镜像；校验把失效项剔掉了就同步写回设置
        wallpaperEngineItemsRef.current = effectiveWallpaperItems;
        activeWallpaperEngineIndexRef.current = effectiveWallpaperActiveIndex;
        // 没有可用壁纸 / 库缺失时不能保持“已启用”：wallpaperEnabledEffective 已在上面按
        // 「工坊开关 / 已下载开关联动 + 是否有可播资源」算好
        setWallpaperEngineEnabledState(wallpaperEnabledEffective);
        setWallpaperEngineItemsState(effectiveWallpaperItems);
        setActiveWallpaperEngineIndexState(effectiveWallpaperActiveIndex);
        if (wallpaperEngineEnabledEffective && !wallpaperEnabledEffective) {
          persist("wallpaper-engine-enabled", false);
        }
        if (wallpaperEnabledEffective && !wallpaperEngineEnabledEffective) {
          // 新开关单独开着（启动恢复）：补勾上方开关，保持联动状态一致
          persist("wallpaper-engine-enabled", true);
        }
        if (wallpaperItemsChanged) {
          if (effectiveWallpaperItems.length > 0) persist("wallpaper-engine-items", effectiveWallpaperItems);
          else persistDelete("wallpaper-engine-items");
        }
        // 已下载工坊壁纸：写入状态与镜像；失效项被剔除 / 越界索引修正时同步写回
        downloadedWallpapersRef.current = effectiveDownloaded;
        downloadedWallpaperEnabledRef.current = downloadedEnabledEffective;
        activeDownloadedIndexRef.current = effectiveDownloadedActiveIndex;
        setDownloadedWallpapersState(effectiveDownloaded);
        setDownloadedWallpaperEnabledState(downloadedEnabledEffective);
        setActiveDownloadedIndexState(effectiveDownloadedActiveIndex);
        if (savedDownloadedEnabled === true && !downloadedEnabledEffective) {
          persist("wallpaper-downloaded-enabled", false);
        }
        if (downloadedItemsChanged || (savedDownloadedActiveIndex ?? 0) !== effectiveDownloadedActiveIndex) {
          if (effectiveDownloaded.length > 0) {
            if (downloadedItemsChanged) persist("wallpaper-downloaded-items", effectiveDownloaded);
            persist("wallpaper-downloaded-active-index", effectiveDownloadedActiveIndex);
          } else {
            persistDelete("wallpaper-downloaded-items");
            persistDelete("wallpaper-downloaded-active-index");
          }
        }
        // 时间变换分组：写入状态与镜像，选中的分组不存在时清掉
        if (timeActiveId && !effectiveTimeGroups.some((g) => g.id === timeActiveId)) {
          timeActiveId = null;
          persistDelete("time-bg-active-group");
        }
        timeBgGroupsRef.current = effectiveTimeGroups;
        setTimeBgGroups(effectiveTimeGroups);
        timeBgActiveGroupIdRef.current = timeActiveId;
        setTimeBgActiveGroupIdState(timeActiveId);
        // 时间段边界：清洗非法数据；旧数据有误时顺带写回规范化后的值
        const effectiveBoundaries = sanitizeTimeBgBoundaries(savedTimeBoundariesRaw);
        if (
          savedTimeBoundariesRaw !== null &&
          savedTimeBoundariesRaw !== undefined &&
          JSON.stringify(effectiveBoundaries) !== JSON.stringify(savedTimeBoundariesRaw)
        ) {
          persist("time-bg-boundaries", effectiveBoundaries);
        }
        timeBgBoundariesRef.current = effectiveBoundaries;
        setTimeBgBoundaries(effectiveBoundaries);
        // 玻璃质感：优先读新的 glass-style；旧版只有 liquid-glass-enabled 布尔值，做一次迁移
        if (savedGlassStyle === "off" || savedGlassStyle === "liquid" || savedGlassStyle === "frost") {
          setGlassStyleState(savedGlassStyle);
        } else if (savedLiquidGlass !== null && savedLiquidGlass !== undefined) {
          setGlassStyleState(savedLiquidGlass ? "liquid" : "off");
        }
        if (savedLiquidGlassBlur !== null && savedLiquidGlassBlur !== undefined) {
          setLiquidGlassBlur(savedLiquidGlassBlur);
        }
        if (savedIslandLiquidGlass !== null && savedIslandLiquidGlass !== undefined) {
          setIslandLiquidGlassEnabled(savedIslandLiquidGlass);
        }
        if (savedIslandGlassMode === "real" || savedIslandGlassMode === "frosted") {
          setIslandGlassMode(savedIslandGlassMode);
        }
        if (savedBgBlur !== null && savedBgBlur !== undefined) {
          setBackgroundBlur(savedBgBlur);
        }
        if (savedJellyBounce !== null && savedJellyBounce !== undefined) {
          setJellyBounceEnabled(savedJellyBounce);
        }
      } catch (error) {
        console.error("Failed to load background settings:", error);
      }
    }

    loadSettings();
  }, []);

  // ─── 显式持久化 helper ───────────────────────────────────────────────
  // 和"能保存的"项使用完全相同的方式：store.set / store.delete + store.save。
  // 不再依赖 useEffect 批量保存，彻底消除闭包过期 / 竞态导致丢值的问题。
  //
  // 优化：按 key 合并 + 短延迟批量 flush。
  //   - 同一个 key 在 250ms 内连续修改只保留最新值（滑块拖动不会积压上百次 IPC）。
  //   - 多个不同 key 的修改会合并到同一次 store.save() 写盘。
  //   - flush 用串行链保证不会并发写盘互相覆盖。
  const pendingValuesRef = useRef<Record<string, unknown>>({});
  const pendingDeleteKeysRef = useRef<Set<string>>(new Set());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushChainRef = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback(() => {
    const values = pendingValuesRef.current;
    const deletes = pendingDeleteKeysRef.current;
    pendingValuesRef.current = {};
    pendingDeleteKeysRef.current = new Set();
    flushChainRef.current = flushChainRef.current.then(async () => {
      try {
        for (const [key, value] of Object.entries(values)) {
          await store.set(key, value);
        }
        for (const key of deletes) {
          await store.delete(key);
        }
        await store.save();
      } catch (e) {
        console.error("[Persist] flush failed:", e);
      }
    });
  }, []);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      flush();
    }, 250);
  }, [flush]);

  const persist = useCallback((key: string, value: unknown) => {
    pendingValuesRef.current[key] = value;
    pendingDeleteKeysRef.current.delete(key);
    scheduleFlush();
  }, [scheduleFlush]);

  const persistDelete = useCallback((key: string) => {
    pendingDeleteKeysRef.current.add(key);
    delete pendingValuesRef.current[key];
    scheduleFlush();
  }, [scheduleFlush]);

  // ─── 对外暴露的 setter：更新 state + 立即持久化 ──────────────────────
  const setBackgroundModePersist = useCallback((mode: BackgroundMode) => {
    setBackgroundMode(mode);
    persist("background-mode", mode);
  }, [persist]);

  const setCustomBgImagesPersist = useCallback((images: string[]) => {
    setCustomBgImages(images);
    if (images.length > 0) {
      persist("custom-bg-images", images);
    } else {
      persistDelete("custom-bg-images");
    }
  }, [persist, persistDelete]);

  /**
   * 手动选定某张自定义壁纸。同样要关掉轮播（理由见 setActivePresetIndexPersist）。
   */
  const setActiveBgIndexPersist = useCallback(
    (index: number) => {
      setActiveBgIndex(index);
      persist("active-bg-index", index);
      if (carouselEnabled) {
        setCarouselEnabled(false);
        persist("carousel-enabled", false);
      }
    },
    [persist, carouselEnabled]
  );

  /**
   * 视频壁纸列表/当前选中项的统一切换入口：同步 ref + state + 写设置。
   * 列表为空时清掉三个键；非空时同时写旧的单视频键 `dynamic-bg-video`（= 当前生效视频），
   * 让旧读取方（以及旧版本回退）仍能看到当前视频。
   */
  const persistDynamicVideoState = useCallback((videos: string[], activeIndex: number) => {
    const safeIdx = videos.length ? Math.max(0, Math.min(activeIndex, videos.length - 1)) : 0;
    dynamicBgVideosRef.current = videos;
    activeDynamicVideoIndexRef.current = safeIdx;
    setDynamicBgVideos(videos);
    setActiveDynamicVideoIndexState(safeIdx);
    if (videos.length > 0) {
      persist("dynamic-bg-videos", videos);
      persist("dynamic-bg-video", videos[safeIdx]);
      persist("active-dynamic-video-index", safeIdx);
    } else {
      persistDelete("dynamic-bg-videos");
      persistDelete("dynamic-bg-video");
      persistDelete("active-dynamic-video-index");
    }
  }, [persist, persistDelete]);

  /** 添加一个视频壁纸（最多 MAX_BG_VIDEOS 个）；满了返回 false */
  const addDynamicBgVideo = useCallback((video: string): boolean => {
    const cur = dynamicBgVideosRef.current;
    if (!video) return false;
    // 同一源文件转码后的副本路径相同：不重复占槽位（否则删其中一项会把共用文件删掉），
    // 直接切到已存在的那一项即可。⚠️ 必须先于上限判断：列表满了时重复上传也不该返回
    // false（调用方会以为没加入而删掉刚复制的副本 —— 那正是别的槽位在用的同一个文件）。
    const existing = cur.indexOf(video);
    if (existing >= 0) {
      activeDynamicVideoIndexRef.current = existing;
      setActiveDynamicVideoIndexState(existing);
      persist("active-dynamic-video-index", existing);
      persist("dynamic-bg-video", video);
      return true;
    }
    if (cur.length >= MAX_BG_VIDEOS) return false;
    persistDynamicVideoState([...cur, video], activeDynamicVideoIndexRef.current);
    return true;
  }, [persist, persistDynamicVideoState]);

  /** 移除第 index 个视频壁纸；当前索引跟着被删位置前移/收敛（同图片背景的索引修正） */
  const removeDynamicBgVideo = useCallback((index: number) => {
    const cur = dynamicBgVideosRef.current;
    if (index < 0 || index >= cur.length) return;
    const next = cur.filter((_, i) => i !== index);
    let active = activeDynamicVideoIndexRef.current;
    if (index < active) {
      active -= 1;
    } else if (index === active && active >= next.length) {
      active = Math.max(0, next.length - 1);
    }
    persistDynamicVideoState(next, active);
  }, [persistDynamicVideoState]);

  /** 手动选定某个视频壁纸（同时关掉轮播，规则同图片/预设） */
  const setActiveDynamicVideoIndex = useCallback((index: number) => {
    const cur = dynamicBgVideosRef.current;
    if (!cur.length || index < 0 || index >= cur.length) return;
    activeDynamicVideoIndexRef.current = index;
    setActiveDynamicVideoIndexState(index);
    persist("active-dynamic-video-index", index);
    persist("dynamic-bg-video", cur[index]);
    if (carouselEnabled) {
      setCarouselEnabled(false);
      persist("carousel-enabled", false);
    }
  }, [persist, carouselEnabled]);

  /** 轮换规则：只接受 sequential / random */
  const setDynamicVideoRotateMode = useCallback((mode: DynamicVideoRotateMode) => {
    const next: DynamicVideoRotateMode = mode === "random" ? "random" : "sequential";
    setDynamicVideoRotateModeState(next);
    persist("dynamic-video-rotate-mode", next);
  }, [persist]);

  /** 兼容旧接口：传 null 清空全部；传路径则替换当前生效视频（列表为空时即新增第一项） */
  const setDynamicBgVideoPersist = useCallback((video: string | null) => {
    if (!video) {
      persistDynamicVideoState([], 0);
      return;
    }
    const cur = dynamicBgVideosRef.current;
    if (!cur.length) {
      persistDynamicVideoState([video], 0);
      return;
    }
    const active = Math.min(activeDynamicVideoIndexRef.current, cur.length - 1);
    const next = cur.map((v, i) => (i === active ? video : v));
    persistDynamicVideoState(next, active);
  }, [persistDynamicVideoState]);

  const setGlassStylePersist = useCallback((style: GlassStyle) => {
    setGlassStyleState(style);
    persist("glass-style", style);
  }, [persist]);

  // 兼容旧接口：true → 液态玻璃，false → 关闭
  const setLiquidGlassEnabledPersist = useCallback((enabled: boolean) => {
    const next: GlassStyle = enabled ? "liquid" : "off";
    setGlassStyleState(next);
    persist("glass-style", next);
  }, [persist]);

  const setLiquidGlassBlurPersist = useCallback((blur: number) => {
    setLiquidGlassBlur(blur);
    persist("liquid-glass-blur", blur);
  }, [persist]);

  const setIslandLiquidGlassEnabledPersist = useCallback((enabled: boolean) => {
    setIslandLiquidGlassEnabled(enabled);
    persist("island-liquid-glass-enabled", enabled);
  }, [persist]);

  const setIslandGlassModePersist = useCallback((mode: IslandGlassMode) => {
    setIslandGlassMode(mode);
    persist("island-glass-mode", mode);
  }, [persist]);

  const setBackgroundBlurPersist = useCallback((blur: number) => {
    setBackgroundBlur(blur);
    persist("background-blur", blur);
  }, [persist]);

  /**
   * 手动选定某张预设壁纸（用户点缩略图）。
   *
   * ⚠️ 必须**同时关掉自动轮播**：否则用户点了一张壁纸，10 秒后轮播
   * 又把它切走 —— 用户看到的现象是「点了没用 / 点了变成别的壁纸」。
   * 轮播是"放着不管时自动换"，手动挑选就意味着用户要固定这一张。
   */
  const setActivePresetIndexPersist = useCallback(
    (index: number) => {
      setActivePresetIndex(index);
      persist("active-preset-index", index);
      if (carouselEnabled) {
        setCarouselEnabled(false);
        persist("carousel-enabled", false);
      }
    },
    [persist, carouselEnabled]
  );

  const setCarouselEnabledPersist = useCallback((enabled: boolean) => {
    setCarouselEnabled(enabled);
    persist("carousel-enabled", enabled);
  }, [persist]);

  const setJellyBounceEnabledPersist = useCallback((enabled: boolean) => {
    setJellyBounceEnabled(enabled);
    persist("jelly-bounce-enabled", enabled);
  }, [persist]);

  // ─── 本机 Wallpaper Engine 壁纸：总开关 / 扫描结果 / 当前项 ──────────
  const setWallpaperEngineEnabledPersist = useCallback(
    (enabled: boolean) => {
      if (enabled && !wallpaperEngineInstalled) return;
      setWallpaperEngineEnabledState(enabled);
      persist("wallpaper-engine-enabled", enabled);
      if (!enabled) {
        // 上方总开关关闭：下方「启用本机 wallpaper 壁纸」同步取消勾选并停止播放
        if (downloadedWallpaperEnabledRef.current) {
          downloadedWallpaperEnabledRef.current = false;
          setDownloadedWallpaperEnabledState(false);
          persist("wallpaper-downloaded-enabled", false);
        }
        if (backgroundMode === "wallpaper") {
          // 取消勾选时停用工坊壁纸背景，回到纯色底
          setBackgroundModePersist("none");
        }
        return;
      }
      // 勾选时若还没有可用壁纸但当前开着自定义背景：先把它关掉（勾选状态立即可见），
      // 等扫描到壁纸后由下面的 effect 自动切到 wallpaper 模式
      const hasPlayable =
        (downloadedWallpaperEnabledRef.current && downloadedWallpapersRef.current.length > 0) ||
        wallpaperEngineItemsRef.current.length > 0;
      if (!hasPlayable && backgroundMode !== "none" && backgroundMode !== "wallpaper") {
        setBackgroundModePersist("none");
      }
    },
    [persist, backgroundMode, wallpaperEngineInstalled, setBackgroundModePersist]
  );

  /**
   * 勾选「启用本机 Wallpaper Engine 壁纸」且已有可用壁纸时直接开始播放：
   * 没选过卡片就播第 1 个；不关闭自动轮播（关着就是单视频无限循环，开着按下方规则轮换）。
   * 下方「启用本机 wallpaper 壁纸」开着时优先播放已下载壁纸（沿用同一套轮播规则）。
   * 没有任何可用壁纸时不切换背景（保持原有状态），等扫描到壁纸后自动开始播放。
   */
  useEffect(() => {
    if (!wallpaperEngineEnabled) return;
    if (backgroundMode === "wallpaper") return;
    const useDownloaded = downloadedWallpaperEnabled && downloadedWallpapers.length > 0;
    const total = useDownloaded ? downloadedWallpapers.length : wallpaperEngineItems.length;
    if (total === 0) return;
    if (useDownloaded) {
      const idx = Math.max(0, Math.min(activeDownloadedIndexRef.current, total - 1));
      activeDownloadedIndexRef.current = idx;
      setActiveDownloadedIndexState(idx);
      persist("wallpaper-downloaded-active-index", idx);
    } else {
      if (!wallpaperEngineInstalled) return;
      const idx = Math.max(0, Math.min(activeWallpaperEngineIndexRef.current, total - 1));
      activeWallpaperEngineIndexRef.current = idx;
      setActiveWallpaperEngineIndexState(idx);
      persist("wallpaper-engine-active-index", idx);
    }
    setBackgroundModePersist("wallpaper");
  }, [
    wallpaperEngineInstalled,
    wallpaperEngineEnabled,
    wallpaperEngineItems.length,
    downloadedWallpaperEnabled,
    downloadedWallpapers.length,
    backgroundMode,
    setBackgroundModePersist,
    persist,
  ]);

  const setWallpaperEngineItemsPersist = useCallback(
    (items: WallpaperEngineItem[]) => {
      const clean: WallpaperEngineItem[] = [];
      const seen = new Set<string>();
      for (const it of items) {
        if (!it || typeof it.path !== "string" || !it.path.trim()) continue;
        const key = it.path.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        clean.push({
          name: it.name || it.path.split(/[\\/]/).pop() || it.path,
          path: it.path,
          ...(typeof it.size === "number" && it.size > 0 ? { size: it.size } : {}),
        });
      }
      const active = clean.length
        ? Math.max(0, Math.min(activeWallpaperEngineIndexRef.current, clean.length - 1))
        : 0;
      wallpaperEngineItemsRef.current = clean;
      activeWallpaperEngineIndexRef.current = active;
      setWallpaperEngineItemsState(clean);
      setActiveWallpaperEngineIndexState(active);
      if (clean.length > 0) {
        persist("wallpaper-engine-items", clean);
        persist("wallpaper-engine-active-index", active);
      } else {
        persistDelete("wallpaper-engine-items");
        persistDelete("wallpaper-engine-active-index");
        // 正在播放已下载壁纸时，工坊列表清空不影响播放（两个列表相互独立）
        if (downloadedWallpaperEnabledRef.current && downloadedWallpapersRef.current.length > 0) {
          return;
        }
        if (backgroundMode === "wallpaper") {
          setBackgroundModePersist("none");
        }
        // 列表清空（扫描为空 / 壁纸全部失效）时自动取消勾选，避免开关一直卡在启用态
        if (wallpaperEngineEnabled) {
          setWallpaperEngineEnabledState(false);
          persist("wallpaper-engine-enabled", false);
        }
      }
    },
    [persist, persistDelete, backgroundMode, wallpaperEngineEnabled, setBackgroundModePersist]
  );

  /** 手动选定某个工坊壁纸：设为当前背景（同时关掉自动轮播，规则同动态视频/图片） */
  const setActiveWallpaperEngineIndex = useCallback(
    (index: number) => {
      if (!wallpaperEngineInstalled) return;
      const cur = wallpaperEngineItemsRef.current;
      if (!cur.length || index < 0 || index >= cur.length) return;
      // 当前开着已下载壁纸开关 → 点工坊卡片即切回工坊来源（新开关同步取消勾选，上方总开关保持开启）
      if (downloadedWallpaperEnabledRef.current) {
        downloadedWallpaperEnabledRef.current = false;
        setDownloadedWallpaperEnabledState(false);
        persist("wallpaper-downloaded-enabled", false);
      }
      activeWallpaperEngineIndexRef.current = index;
      setActiveWallpaperEngineIndexState(index);
      if (!wallpaperEngineEnabled) {
        setWallpaperEngineEnabledState(true);
        persist("wallpaper-engine-enabled", true);
      }
      setBackgroundModePersist("wallpaper");
      persist("wallpaper-engine-active-index", index);
      if (carouselEnabled) {
        setCarouselEnabled(false);
        persist("carousel-enabled", false);
      }
    },
    [persist, carouselEnabled, wallpaperEngineEnabled, wallpaperEngineInstalled, setBackgroundModePersist]
  );

  // ─── 已下载工坊壁纸：新开关 / 加入列表 / 选定 / 删除 ─────────────────
  /** 通知主布局：若常驻 <video>（含隐藏缓存态）正占用某视频，立刻卸载以释放 Windows 文件句柄 */
  const releaseRetainedVideo = useCallback((key: string) => {
    window.dispatchEvent(new CustomEvent("bg-video-release", { detail: { key } }));
  }, []);

  /** 勾选「启用本机 wallpaper 壁纸」：联动勾选上方总开关，立刻播放已下载壁纸 */
  const setDownloadedWallpaperEnabledPersist = useCallback(
    (enabled: boolean) => {
      if (enabled) {
        const dl = downloadedWallpapersRef.current;
        if (dl.length === 0) return; // 空列表不允许启用（界面会提示先下载）
        if (!downloadedWallpaperEnabledRef.current) {
          downloadedWallpaperEnabledRef.current = true;
          setDownloadedWallpaperEnabledState(true);
          persist("wallpaper-downloaded-enabled", true);
        }
        if (!wallpaperEngineEnabled) {
          setWallpaperEngineEnabledState(true);
          persist("wallpaper-engine-enabled", true);
        }
        const idx = Math.max(0, Math.min(activeDownloadedIndexRef.current, dl.length - 1));
        activeDownloadedIndexRef.current = idx;
        setActiveDownloadedIndexState(idx);
        persist("wallpaper-downloaded-active-index", idx);
        // 切到 wallpaper 模式：上方「启用自定义背景」按现有互斥规则自动变为未勾选
        // （上次自定义模式仍记在 last-custom-bg-mode，取消后按原逻辑恢复）
        setBackgroundModePersist("wallpaper");
        return;
      }
      if (!downloadedWallpaperEnabledRef.current) return;
      downloadedWallpaperEnabledRef.current = false;
      setDownloadedWallpaperEnabledState(false);
      persist("wallpaper-downloaded-enabled", false);
      if (backgroundMode === "wallpaper") {
        if (wallpaperEngineEnabled && wallpaperEngineItemsRef.current.length > 0) {
          // 回退上方工坊壁纸
          const idx = Math.max(
            0,
            Math.min(activeWallpaperEngineIndexRef.current, wallpaperEngineItemsRef.current.length - 1)
          );
          activeWallpaperEngineIndexRef.current = idx;
          setActiveWallpaperEngineIndexState(idx);
          persist("wallpaper-engine-active-index", idx);
        } else {
          setBackgroundModePersist("none");
          if (wallpaperEngineEnabled) {
            setWallpaperEngineEnabledState(false);
            persist("wallpaper-engine-enabled", false);
          }
        }
      }
    },
    [persist, backgroundMode, wallpaperEngineEnabled, setBackgroundModePersist]
  );

  const addDownloadedWallpaper = useCallback(
    (item: DownloadedWallpaper) => {
      if (!item || !item.file) return;
      const cur = downloadedWallpapersRef.current;
      if (cur.some((it) => it.file.toLowerCase() === item.file.toLowerCase())) return;
      const next = [...cur, item];
      downloadedWallpapersRef.current = next;
      setDownloadedWallpapersState(next);
      persist("wallpaper-downloaded-items", next);
    },
    [persist]
  );

  /** 点已下载卡片：设为当前背景并打开新开关（同时关掉自动轮播，规则同上方工坊卡片） */
  const setActiveDownloadedIndex = useCallback(
    (index: number) => {
      const cur = downloadedWallpapersRef.current;
      if (!cur.length || index < 0 || index >= cur.length) return;
      activeDownloadedIndexRef.current = index;
      setActiveDownloadedIndexState(index);
      persist("wallpaper-downloaded-active-index", index);
      if (!downloadedWallpaperEnabledRef.current) {
        downloadedWallpaperEnabledRef.current = true;
        setDownloadedWallpaperEnabledState(true);
        persist("wallpaper-downloaded-enabled", true);
      }
      if (!wallpaperEngineEnabled) {
        setWallpaperEngineEnabledState(true);
        persist("wallpaper-engine-enabled", true);
      }
      setBackgroundModePersist("wallpaper");
      if (carouselEnabled) {
        setCarouselEnabled(false);
        persist("carousel-enabled", false);
      }
    },
    [persist, carouselEnabled, wallpaperEngineEnabled, setBackgroundModePersist]
  );

  /**
   * 删除已下载壁纸（右上角删除框）：
   *  1) 正在播放 → 先把状态切到下一张/上一张（或回退工坊/纯色底），并通知主布局释放 <video> 句柄；
   *  2) 调后端删除文件（后端对「刚切走还没释放」的占用会短重试）；
   *  3) 删除失败（被占用 / 权限）→ 回滚列表 / 索引 / 开关 / 背景模式，交还界面提示重试；
   *  4) 删除成功 → 列表与索引按删除位置修正（删到 0 张时清键并取消勾选）。
   * 轮播用的是同一份列表与索引，索引修正后定时器下一次跳转绝不会指到已删项。
   */
  const deleteDownloadedWallpaperImpl = useCallback(
    async (item: DownloadedWallpaper): Promise<{ ok: boolean; message: string }> => {
      const cur = downloadedWallpapersRef.current;
      const index = cur.findIndex((it) => it.file === item.file);
      if (index < 0) return { ok: true, message: "" };
      const snapshot = {
        list: cur,
        activeIdx: activeDownloadedIndexRef.current,
        enabled: downloadedWallpaperEnabledRef.current,
        mode: backgroundMode,
        upperEnabled: wallpaperEngineEnabled,
        workshopIdx: activeWallpaperEngineIndexRef.current,
        carousel: carouselEnabled,
      };
      const nextList = cur.filter((_, i) => i !== index);
      let nextActive = activeDownloadedIndexRef.current;
      if (nextList.length === 0) {
        nextActive = 0;
      } else {
        if (index < nextActive) nextActive -= 1;
        else if (index === nextActive) nextActive = Math.min(index, nextList.length - 1);
        nextActive = Math.max(0, Math.min(nextActive, nextList.length - 1));
      }
      const wasEnabled = snapshot.enabled;
      const wasWallpaperMode = backgroundMode === "wallpaper";
      // 先切走：正在播的若是这一张，视频源立刻变成下一张 / 其它来源，不会黑屏或 404
      downloadedWallpapersRef.current = nextList;
      activeDownloadedIndexRef.current = nextActive;
      setDownloadedWallpapersState(nextList);
      setActiveDownloadedIndexState(nextActive);
      if (nextList.length > 0) {
        persist("wallpaper-downloaded-items", nextList);
        persist("wallpaper-downloaded-active-index", nextActive);
      } else {
        persistDelete("wallpaper-downloaded-items");
        persistDelete("wallpaper-downloaded-active-index");
      }
      if (nextList.length === 0 && wasEnabled) {
        downloadedWallpaperEnabledRef.current = false;
        setDownloadedWallpaperEnabledState(false);
        persist("wallpaper-downloaded-enabled", false);
        if (wasWallpaperMode) {
          if (wallpaperEngineEnabled && wallpaperEngineItemsRef.current.length > 0) {
            const wIdx = Math.max(
              0,
              Math.min(activeWallpaperEngineIndexRef.current, wallpaperEngineItemsRef.current.length - 1)
            );
            activeWallpaperEngineIndexRef.current = wIdx;
            setActiveWallpaperEngineIndexState(wIdx);
            persist("wallpaper-engine-active-index", wIdx);
          } else {
            setBackgroundModePersist("none");
            if (wallpaperEngineEnabled) {
              setWallpaperEngineEnabledState(false);
              persist("wallpaper-engine-enabled", false);
            }
          }
        }
      }
      // 释放 <video> 对文件的占用（含切到静态背景后仍隐藏缓存的常驻视频）
      releaseRetainedVideo(`wpdl://${item.file}`);
      await new Promise<void>((r) => setTimeout(r, 160));
      let result: { ok: boolean; message: string };
      try {
        result = await deleteDownloadedWallpaper(item.file);
      } catch (e) {
        result = { ok: false, message: `删除失败：${e instanceof Error ? e.message : String(e)}` };
      }
      if (!result.ok) {
        // 回滚：恢复删除前的列表 / 索引 / 开关 / 背景模式（文件没删掉，条目必须还在）
        downloadedWallpapersRef.current = snapshot.list;
        activeDownloadedIndexRef.current = snapshot.activeIdx;
        setDownloadedWallpapersState(snapshot.list);
        setActiveDownloadedIndexState(snapshot.activeIdx);
        downloadedWallpaperEnabledRef.current = snapshot.enabled;
        setDownloadedWallpaperEnabledState(snapshot.enabled);
        persist("wallpaper-downloaded-items", snapshot.list);
        persist("wallpaper-downloaded-active-index", snapshot.activeIdx);
        persist("wallpaper-downloaded-enabled", snapshot.enabled);
        if (wallpaperEngineEnabled !== snapshot.upperEnabled) {
          setWallpaperEngineEnabledState(snapshot.upperEnabled);
          persist("wallpaper-engine-enabled", snapshot.upperEnabled);
        }
        if (activeWallpaperEngineIndexRef.current !== snapshot.workshopIdx) {
          activeWallpaperEngineIndexRef.current = snapshot.workshopIdx;
          setActiveWallpaperEngineIndexState(snapshot.workshopIdx);
          persist("wallpaper-engine-active-index", snapshot.workshopIdx);
        }
        if (backgroundMode !== snapshot.mode) setBackgroundModePersist(snapshot.mode);
        if (carouselEnabled !== snapshot.carousel) {
          setCarouselEnabled(snapshot.carousel);
          persist("carousel-enabled", snapshot.carousel);
        }
      }
      return result;
    },
    [backgroundMode, carouselEnabled, persist, persistDelete, releaseRetainedVideo, setBackgroundModePersist, wallpaperEngineEnabled]
  );

  // 壁纸轮播定时器：预设壁纸 / 自定义图片 / 多个动态视频 / 多个工坊视频共用 carouselEnabled 开关
  // 轮播是临时展示，用内部 setActivePresetIndex / setActiveBgIndex / setActiveDynamicVideoIndexState /
  // setActiveWallpaperEngineIndexState（不持久化），避免每 10 秒写一次磁盘；
  // 用户手动切换壁纸时才走对应的 *Persist 持久化。
  const carouselTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const customBgImageCount = customBgImages.length;
  const dynamicBgVideoCount = dynamicBgVideos.length;
  const wallpaperEngineCount = wallpaperEngineItems.length;
  const downloadedWallpaperCount = downloadedWallpapers.length;
  // 轮换规则复用：上方工坊壁纸与已下载壁纸共用「自动轮播 + 顺序/随机 + 10 秒间隔」，
  // 只是轮换的列表随来源切换（新开关开着且已下载列表非空 → 轮换已下载列表）。
  const wallpaperUsesDownloadedList = downloadedWallpaperEnabled && downloadedWallpaperCount > 0;
  const activeWallpaperCount = wallpaperUsesDownloadedList ? downloadedWallpaperCount : wallpaperEngineCount;

  useEffect(() => {
    const isPresetCarousel = backgroundMode === "preset" && carouselEnabled;
    const isImageCarousel = backgroundMode === "image" && carouselEnabled && customBgImageCount > 1;
    const isVideoCarousel = backgroundMode === "dynamic" && carouselEnabled && dynamicBgVideoCount > 1;
    const isWallpaperCarousel =
      backgroundMode === "wallpaper" &&
      wallpaperEngineEnabled &&
      carouselEnabled &&
      activeWallpaperCount > 1;

    if (isPresetCarousel || isImageCarousel || isVideoCarousel || isWallpaperCarousel) {
      const total = isPresetCarousel
        ? PRESET_BACKGROUNDS.length
        : isVideoCarousel
          ? dynamicBgVideoCount
          : isWallpaperCarousel
            ? activeWallpaperCount
            : customBgImageCount;
      carouselTimerRef.current = setInterval(() => {
        // 窗口最小化/隐藏到托盘时暂停轮播，降低后台 CPU 占用
        if (document.hidden) return;
        if (isPresetCarousel) {
          setActivePresetIndex((prev) => (prev + 1) % total);
        } else if (isImageCarousel) {
          setActiveBgIndex((prev) => (prev + 1) % total);
        } else if (isWallpaperCarousel) {
          // 工坊 / 已下载壁纸轮换：沿用与动态视频相同的顺序 / 随机规则，随机不连续重复
          const cur = Math.max(
            0,
            Math.min(
              wallpaperUsesDownloadedList
                ? activeDownloadedIndexRef.current
                : activeWallpaperEngineIndexRef.current,
              total - 1
            )
          );
          const next =
            dynamicVideoRotateMode === "random"
              ? (cur + 1 + Math.floor(Math.random() * (total - 1))) % total
              : (cur + 1) % total;
          if (wallpaperUsesDownloadedList) {
            activeDownloadedIndexRef.current = next;
            setActiveDownloadedIndexState(next);
          } else {
            activeWallpaperEngineIndexRef.current = next;
            setActiveWallpaperEngineIndexState(next);
          }
        } else {
          // 视频壁纸轮换：顺序 = +1 循环；随机 = 在「除当前项以外」的候选里抽，绝不连续重复
          const cur = Math.max(0, Math.min(activeDynamicVideoIndexRef.current, total - 1));
          const next =
            dynamicVideoRotateMode === "random"
              ? (cur + 1 + Math.floor(Math.random() * (total - 1))) % total
              : (cur + 1) % total;
          activeDynamicVideoIndexRef.current = next;
          setActiveDynamicVideoIndexState(next);
        }
      }, 10000);
    } else {
      if (carouselTimerRef.current) {
        clearInterval(carouselTimerRef.current);
        carouselTimerRef.current = null;
      }
    }

    return () => {
      if (carouselTimerRef.current) {
        clearInterval(carouselTimerRef.current);
        carouselTimerRef.current = null;
      }
    };
  }, [
    backgroundMode,
    carouselEnabled,
    customBgImageCount,
    dynamicBgVideoCount,
    wallpaperEngineEnabled,
    activeWallpaperCount,
    wallpaperUsesDownloadedList,
    downloadedWallpaperCount,
    dynamicVideoRotateMode,
  ]);

  /**
   * 添加一张自定义壁纸。
   *
   * ⚠️ 必须用**函数式更新**拼数组：以前是 `[...customBgImages, image]`，
   *    而 customBgImages 是闭包里的旧数组。用户快速选择两张图时（第二次点击
   *    发生在重渲染之前），第二次的展开结果不含第一张 →
   *    persist 把只含第二张的数组写进 设置.json，第一张静默消失。
   *
   * ⚠️⚠️ 但 side effect（persist）**不能**放进 updater 函数里：
   *    React 可以把 updater 推迟到 render 阶段才执行（同批里有其它挂起更新时），
   *    于是函数返回时 `accepted` 还是 false —— 而 SettingsPage 用这个返回值
   *    决定要不要把刚复制进 backgrounds/ 的图**删掉**（提示"最多4张"）。
   *    结果：图被删了，updater 稍后却仍把路径写进 custom-bg-images，
   *    设置里留下一个指向已删除文件的壁纸（破图，且重试还会再删一次）。
   *
   *    正确做法：用 ref 做同步镜像读最新值 → 同步判断 → setState → persist，
   *    全程在同一个同步块里完成，返回值可靠。
   */
  const customBgImagesRef = useRef<string[]>(customBgImages);
  useEffect(() => {
    customBgImagesRef.current = customBgImages;
  }, [customBgImages]);

  const addCustomBgImage = useCallback((image: string): boolean => {
    const cur = customBgImagesRef.current;
    if (cur.length >= MAX_BG_IMAGES) {
      return false;
    }
    const next = [...cur, image];
    // 先更新 ref，保证同一次事件里连调两次也能正确累加
    customBgImagesRef.current = next;
    setCustomBgImages(next);
    persist("custom-bg-images", next);
    return true;
  }, [persist]);

  const removeCustomBgImage = useCallback((index: number) => {
    const newImages = customBgImages.filter((_, i) => i !== index);
    setCustomBgImages(newImages);
    if (newImages.length > 0) {
      persist("custom-bg-images", newImages);
    } else {
      persistDelete("custom-bg-images");
    }
    // 选中索引必须跟着被删的位置一起挪：
    // 删除的是「当前选中图之前」的图时，后面的图整体前移一位，
    // 索引不减 1 就会静默指向下一张 —— 表现为「删掉别的壁纸，当前壁纸自己变了」。
    if (index < activeBgIndex) {
      const newIdx = activeBgIndex - 1;
      setActiveBgIndex(newIdx);
      persist("active-bg-index", newIdx);
    } else if (activeBgIndex >= newImages.length) {
      const newIdx = Math.max(0, newImages.length - 1);
      setActiveBgIndex(newIdx);
      persist("active-bg-index", newIdx);
    }
  }, [customBgImages, activeBgIndex, persist, persistDelete]);

  // ─── 时间变换壁纸：分组增删改 + 持久化 ──────────────────────────────
  const persistTimeBgState = useCallback((groups: TimeBgGroup[], activeId: string | null) => {
    if (groups.length > 0) persist("time-bg-groups", groups);
    else persistDelete("time-bg-groups");
    if (activeId) persist("time-bg-active-group", activeId);
    else persistDelete("time-bg-active-group");
  }, [persist, persistDelete]);

  const applyTimeGroups = useCallback((next: TimeBgGroup[], activeId: string | null) => {
    timeBgGroupsRef.current = next;
    setTimeBgGroups(next);
    timeBgActiveGroupIdRef.current = activeId;
    setTimeBgActiveGroupIdState(activeId);
    persistTimeBgState(next, activeId);
  }, [persistTimeBgState]);

  // 某个视频文件是否还被别处引用（动态背景 / 自定义图片 / 其它时间段）
  const isVideoAssetReferenced = useCallback((path: string, groups: TimeBgGroup[]) => {
    // 注意要查整个视频壁纸列表，不只是当前正在播的那个
    if (dynamicBgVideosRef.current.includes(path)) return true;
    if (customBgImagesRef.current.includes(path)) return true;
    for (const g of groups) {
      for (const key of TIME_PERIOD_KEYS) {
        if (g.videos[key] === path) return true;
      }
    }
    return false;
  }, []);

  // 移除/替换时间段视频后，清理不再被引用的程序内副本（只删复制进来的本地文件）
  const cleanupUnusedVideoAsset = useCallback((path: string | null, groups: TimeBgGroup[]) => {
    if (!path) return;
    if (!/^[A-Za-z]:[\\/]/.test(path)) return; // 旧版 base64 / 网络地址不是程序内文件
    if (isVideoAssetReferenced(path, groups)) return;
    void deleteBackgroundAsset(path);
  }, [isVideoAssetReferenced]);

  const addTimeBgGroup = useCallback((): string => {
    const id = createTimeBgGroupId();
    const next = [...timeBgGroupsRef.current, { id, name: "", videos: createEmptyTimeBgVideos() }];
    applyTimeGroups(next, timeBgActiveGroupIdRef.current);
    return id;
  }, [applyTimeGroups]);

  const renameTimeBgGroup = useCallback((id: string, name: string) => {
    const cur = timeBgGroupsRef.current;
    if (!cur.some((g) => g.id === id)) return;
    const next = cur.map((g) => (g.id === id ? { ...g, name } : g));
    applyTimeGroups(next, timeBgActiveGroupIdRef.current);
  }, [applyTimeGroups]);

  const setTimeBgGroupVideo = useCallback((id: string, period: TimePeriodKey, video: string) => {
    const cur = timeBgGroupsRef.current;
    const target = cur.find((g) => g.id === id);
    if (!target) return;
    const oldPath = target.videos[period];
    const next = cur.map((g) =>
      g.id === id ? { ...g, videos: { ...g.videos, [period]: video } } : g
    );
    applyTimeGroups(next, timeBgActiveGroupIdRef.current);
    if (oldPath && oldPath !== video) cleanupUnusedVideoAsset(oldPath, next);
  }, [applyTimeGroups, cleanupUnusedVideoAsset]);

  const removeTimeBgGroupVideo = useCallback((id: string, period: TimePeriodKey) => {
    const cur = timeBgGroupsRef.current;
    const target = cur.find((g) => g.id === id);
    if (!target) return;
    const oldPath = target.videos[period];
    const next = cur.map((g) =>
      g.id === id ? { ...g, videos: { ...g.videos, [period]: null } } : g
    );
    applyTimeGroups(next, timeBgActiveGroupIdRef.current);
    cleanupUnusedVideoAsset(oldPath, next);
  }, [applyTimeGroups, cleanupUnusedVideoAsset]);

  const deleteTimeBgGroup = useCallback((id: string) => {
    const cur = timeBgGroupsRef.current;
    const target = cur.find((g) => g.id === id);
    if (!target) return;
    const next = cur.filter((g) => g.id !== id);
    let activeId = timeBgActiveGroupIdRef.current === id ? null : timeBgActiveGroupIdRef.current;
    // 选中的分组被删后，自动切到下一个完整分组（没有就留空，由界面提示去补全）
    if (!activeId) {
      const fallback = next.find(isTimeBgGroupComplete);
      activeId = fallback ? fallback.id : null;
    }
    applyTimeGroups(next, activeId);
    for (const key of TIME_PERIOD_KEYS) cleanupUnusedVideoAsset(target.videos[key], next);
  }, [applyTimeGroups, cleanupUnusedVideoAsset]);

  const setTimeBgActiveGroupId = useCallback((id: string | null) => {
    // 只接受存在的分组 id
    const valid = id && timeBgGroupsRef.current.some((g) => g.id === id) ? id : null;
    timeBgActiveGroupIdRef.current = valid;
    setTimeBgActiveGroupIdState(valid);
    if (valid) persist("time-bg-active-group", valid);
    else persistDelete("time-bg-active-group");
  }, [persist, persistDelete]);

  const setTimeBgBoundary = useCallback((period: TimePeriodKey, value: string): boolean => {
    const mins = parseTimeToMinutes(value);
    if (mins === null) return false;
    const normalized = minutesToTimeString(mins);
    const next: TimeBgBoundaries = { ...timeBgBoundariesRef.current, [period]: normalized };
    // 必须保持 早晨 < 中午 < 下午 < 晚上，否则时间段会重叠 / 倒挂
    if (!isTimeBgBoundariesOrdered(next)) return false;
    timeBgBoundariesRef.current = next;
    setTimeBgBoundaries(next);
    persist("time-bg-boundaries", next);
    return true;
  }, [persist]);

  // useMemo 稳定 context value，避免每次渲染创建新对象导致所有消费者重渲染
  const value = useMemo(() => ({
    backgroundMode,
    customBgImages,
    activeBgIndex,
    dynamicBgVideo,
    dynamicBgVideos,
    activeDynamicVideoIndex,
    dynamicVideoRotateMode,
    wallpaperEngineEnabled,
    wallpaperEngineInstalled,
    wallpaperEngineItems,
    activeWallpaperEngineIndex,
    wallpaperEngineVideo,
    downloadedWallpapers,
    downloadedWallpaperEnabled,
    activeDownloadedIndex,
    wallpaperUsesDownloaded,
    timeBgGroups,
    timeBgActiveGroupId,
    timeBgBoundaries,
    glassStyle,
    liquidGlassEnabled,
    liquidGlassBlur,
    islandLiquidGlassEnabled,
    islandGlassMode,
    backgroundBlur,
    activePresetIndex,
    presetBackgrounds: PRESET_BACKGROUNDS,
    carouselEnabled,
    jellyBounceEnabled,
    setBackgroundMode: setBackgroundModePersist,
    setCustomBgImages: setCustomBgImagesPersist,
    addCustomBgImage,
    removeCustomBgImage,
    setActiveBgIndex: setActiveBgIndexPersist,
    setDynamicBgVideo: setDynamicBgVideoPersist,
    addDynamicBgVideo,
    removeDynamicBgVideo,
    setActiveDynamicVideoIndex,
    setDynamicVideoRotateMode,
    setWallpaperEngineEnabled: setWallpaperEngineEnabledPersist,
    setWallpaperEngineItems: setWallpaperEngineItemsPersist,
    setActiveWallpaperEngineIndex,
    setDownloadedWallpaperEnabled: setDownloadedWallpaperEnabledPersist,
    addDownloadedWallpaper,
    setActiveDownloadedIndex,
    deleteDownloadedWallpaper: deleteDownloadedWallpaperImpl,
    addTimeBgGroup,
    renameTimeBgGroup,
    setTimeBgGroupVideo,
    removeTimeBgGroupVideo,
    deleteTimeBgGroup,
    setTimeBgActiveGroupId,
    setTimeBgBoundary,
    setGlassStyle: setGlassStylePersist,
    setLiquidGlassEnabled: setLiquidGlassEnabledPersist,
    setLiquidGlassBlur: setLiquidGlassBlurPersist,
    setIslandLiquidGlassEnabled: setIslandLiquidGlassEnabledPersist,
    setIslandGlassMode: setIslandGlassModePersist,
    setBackgroundBlur: setBackgroundBlurPersist,
    setActivePresetIndex: setActivePresetIndexPersist,
    setCarouselEnabled: setCarouselEnabledPersist,
    setJellyBounceEnabled: setJellyBounceEnabledPersist,
  }), [backgroundMode, customBgImages, activeBgIndex, dynamicBgVideo, dynamicBgVideos, activeDynamicVideoIndex, dynamicVideoRotateMode, timeBgGroups, timeBgActiveGroupId, timeBgBoundaries, glassStyle, liquidGlassEnabled, liquidGlassBlur, islandLiquidGlassEnabled, islandGlassMode, backgroundBlur, activePresetIndex, carouselEnabled, jellyBounceEnabled, setBackgroundModePersist, setCustomBgImagesPersist, addCustomBgImage, removeCustomBgImage, setActiveBgIndexPersist, setDynamicBgVideoPersist, addDynamicBgVideo, removeDynamicBgVideo, setActiveDynamicVideoIndex, setDynamicVideoRotateMode, wallpaperEngineEnabled, wallpaperEngineInstalled, wallpaperEngineItems, activeWallpaperEngineIndex, wallpaperEngineVideo, downloadedWallpapers, downloadedWallpaperEnabled, activeDownloadedIndex, wallpaperUsesDownloaded, setWallpaperEngineEnabledPersist, setWallpaperEngineItemsPersist, setActiveWallpaperEngineIndex, setDownloadedWallpaperEnabledPersist, addDownloadedWallpaper, setActiveDownloadedIndex, deleteDownloadedWallpaperImpl, addTimeBgGroup, renameTimeBgGroup, setTimeBgGroupVideo, removeTimeBgGroupVideo, deleteTimeBgGroup, setTimeBgActiveGroupId, setTimeBgBoundary, setGlassStylePersist, setLiquidGlassEnabledPersist, setLiquidGlassBlurPersist, setIslandLiquidGlassEnabledPersist, setIslandGlassModePersist, setBackgroundBlurPersist, setActivePresetIndexPersist, setCarouselEnabledPersist, setJellyBounceEnabledPersist]);

  return (
    <BackgroundContext.Provider value={value}>
      {children}
    </BackgroundContext.Provider>
  );
}
