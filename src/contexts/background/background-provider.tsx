// 从 src/contexts/background-context.tsx 拆分：BackgroundProvider 状态与回调实现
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
import { WallpaperSource, WallpaperRotation, defaultWallpaperRotation, BackgroundMode, DynamicVideoRotateMode, GlassStyle, IslandGlassMode, MAX_BG_IMAGES, MAX_BG_VIDEOS, WallpaperEngineItem } from "./bg-types";
import { BackgroundContext } from "./bg-context";
import { usePersistQueue } from "./use-persist-queue";
import { loadBackgroundSettings } from "./load-settings";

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
  const [wallpaperRotations, setRotations] = useState({ engine: defaultWallpaperRotation, downloaded: defaultWallpaperRotation });
  const [carouselEnabled, setCarouselEnabled] = useState(false);
  // 兼容旧的开关和顺序设置，切换时机只影响自定义动态背景。
  const [dynamicTiming, setDynamicTiming] = useState<Pick<WallpaperRotation, "trigger" | "seconds">>({
    trigger: "seconds", seconds: 10,
  });
  const dynamicRotation = useMemo(() => ({
    ...dynamicTiming, enabled: carouselEnabled, order: dynamicVideoRotateMode,
  }), [dynamicTiming, carouselEnabled, dynamicVideoRotateMode]);
  const rotations = useMemo(() => ({
    ...wallpaperRotations, dynamic: dynamicRotation,
  }), [wallpaperRotations, dynamicRotation]);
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
    void loadBackgroundSettings({
      setRotations,
      setDynamicTiming,
      activeDownloadedIndexRef,
      activeDynamicVideoIndexRef,
      activeWallpaperEngineIndexRef,
      downloadedWallpaperEnabledRef,
      downloadedWallpapersRef,
      dynamicBgVideosRef,
      persist,
      persistDelete,
      setActiveBgIndex,
      setActiveDownloadedIndexState,
      setActiveDynamicVideoIndexState,
      setActiveWallpaperEngineIndexState,
      setBackgroundBlur,
      setBackgroundMode,
      setCarouselEnabled,
      setCustomBgImages,
      setDownloadedWallpaperEnabledState,
      setDownloadedWallpapersState,
      setDynamicBgVideos,
      setDynamicVideoRotateModeState,
      setGlassStyleState,
      setIslandGlassMode,
      setIslandLiquidGlassEnabled,
      setJellyBounceEnabled,
      setLiquidGlassBlur,
      setTimeBgActiveGroupIdState,
      setTimeBgBoundaries,
      setTimeBgGroups,
      setWallpaperEngineEnabledState,
      setWallpaperEngineInstalled,
      setWallpaperEngineItemsState,
      timeBgActiveGroupIdRef,
      timeBgBoundariesRef,
      timeBgGroupsRef,
      wallpaperEngineItemsRef,
    });
  }, []);

  // ─── 显式持久化 helper ───────────────────────────────────────────────
  // 和"能保存的"项使用完全相同的方式：store.set / store.delete + store.save。
  // 不再依赖 useEffect 批量保存，彻底消除闭包过期 / 竞态导致丢值的问题。
  //
  // 优化：按 key 合并 + 短延迟批量 flush。
  //   - 同一个 key 在 250ms 内连续修改只保留最新值（滑块拖动不会积压上百次 IPC）。
  //   - 多个不同 key 的修改会合并到同一次 store.save() 写盘。
  //   - flush 用串行链保证不会并发写盘互相覆盖。
  const { persist, persistDelete } = usePersistQueue();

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
   * 手动选定某张自定义壁纸。同样要关掉轮播（理由见 setActiveBgIndexPersist）。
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

  const setCarouselEnabledPersist = useCallback((enabled: boolean) => {
    setCarouselEnabled(enabled);
    persist("carousel-enabled", enabled);
  }, [persist]);

  const setJellyBounceEnabledPersist = useCallback((enabled: boolean) => {
    setJellyBounceEnabled(enabled);
    persist("jelly-bounce-enabled", enabled);
  }, [persist]);

  const updateRotation = useCallback((source: WallpaperSource, patch: Partial<WallpaperRotation>) => {
    const next = { ...rotations[source], ...patch };
    if (source === "dynamic") {
      if (patch.enabled !== undefined) setCarouselEnabledPersist(next.enabled);
      if (patch.order !== undefined) setDynamicVideoRotateMode(next.order);
      if (patch.trigger !== undefined || patch.seconds !== undefined) {
        const timing = { trigger: next.trigger, seconds: next.seconds };
        setDynamicTiming(timing);
        persist("dynamic-video-timing", timing);
      }
      return;
    }
    setRotations((prev) => ({ ...prev, [source]: next }));
    persist(`wallpaper-${source}-rotation`, next);
  }, [persist, rotations, setCarouselEnabledPersist, setDynamicVideoRotateMode]);

  // 移动列表项时按原对象跟踪正在播放的文件，不重新加载视频。
  const moveWallpaper = useCallback((source: WallpaperSource, index: number, offset: number) => {
    const move = <T,>(list: T[], active: number) => {
      const next = [...list];
      next.splice(index + offset, 0, ...next.splice(index, 1));
      return { next, current: Math.max(0, next.indexOf(list[active])) };
    };
    if (source === "dynamic") {
      const videos = dynamicBgVideosRef.current;
      if (index < 0 || index >= videos.length || index + offset < 0 || index + offset >= videos.length) return;
      const { next, current } = move(videos, activeDynamicVideoIndexRef.current);
      persistDynamicVideoState(next, current);
      return;
    }
    const downloaded = source === "downloaded";
    const count = downloaded ? downloadedWallpapersRef.current.length : wallpaperEngineItemsRef.current.length;
    if (index < 0 || index >= count || index + offset < 0 || index + offset >= count) return;
    if (downloaded) {
      const { next, current } = move(downloadedWallpapersRef.current, activeDownloadedIndexRef.current);
      downloadedWallpapersRef.current = next;
      activeDownloadedIndexRef.current = current;
      setDownloadedWallpapersState(next);
      setActiveDownloadedIndexState(current);
      persist("wallpaper-downloaded-items", next);
      persist("wallpaper-downloaded-active-index", current);
    } else {
      const { next, current } = move(wallpaperEngineItemsRef.current, activeWallpaperEngineIndexRef.current);
      wallpaperEngineItemsRef.current = next;
      activeWallpaperEngineIndexRef.current = current;
      setWallpaperEngineItemsState(next);
      setActiveWallpaperEngineIndexState(current);
      persist("wallpaper-engine-items", next);
      persist("wallpaper-engine-active-index", current);
    }
  }, [persist, persistDynamicVideoState]);

  // ─── 本机 Wallpaper Engine 壁纸：总开关 / 扫描结果 / 当前项 ──────────
  const setWallpaperEngineEnabledPersist = useCallback(
    (enabled: boolean) => {
      if (enabled && !wallpaperEngineInstalled) return;
      setWallpaperEngineEnabledState(enabled);
      persist("wallpaper-engine-enabled", enabled);
      if (!enabled) {
        // 上方总开关关闭：下方「使用离线版 Wallpaper 壁纸（便携）」同步取消勾选并停止播放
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
   * 下方「使用离线版 Wallpaper 壁纸（便携）」开着时优先播放已下载壁纸（使用独立轮播规则）。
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
      const prior = wallpaperEngineItemsRef.current;
      const ranks = new Map(prior.map((it, i) => [it.path.toLowerCase(), i]));
      clean.sort((a, b) => (ranks.get(a.path.toLowerCase()) ?? prior.length)
        - (ranks.get(b.path.toLowerCase()) ?? prior.length));
      const oldPath = prior[activeWallpaperEngineIndexRef.current]?.path.toLowerCase();
      const active = Math.max(0, clean.findIndex((it) => it.path.toLowerCase() === oldPath));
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
      updateRotation("engine", { enabled: false });
    },
    [persist, updateRotation, wallpaperEngineEnabled, wallpaperEngineInstalled, setBackgroundModePersist]
  );

  // ─── 已下载工坊壁纸：新开关 / 加入列表 / 选定 / 删除 ─────────────────
  /** 通知主布局：若常驻 <video>（含隐藏缓存态）正占用某视频，立刻卸载以释放 Windows 文件句柄 */
  const releaseRetainedVideo = useCallback((key: string) => {
    window.dispatchEvent(new CustomEvent("bg-video-release", { detail: { key } }));
  }, []);

  /** 勾选「使用离线版 Wallpaper 壁纸（便携）」：联动勾选上方总开关，立刻播放已下载壁纸 */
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
      updateRotation("downloaded", { enabled: false });
    },
    [persist, updateRotation, wallpaperEngineEnabled, setBackgroundModePersist]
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

  // 自动切换是临时展示，不在每次切换时写盘。
  const videoCompressActiveRef = useRef(false);
  useEffect(() => {
    const onCompressActivity = (e: Event) => {
      videoCompressActiveRef.current = (e as CustomEvent<{ active?: boolean }>).detail?.active === true;
    };
    window.addEventListener("bg-video-compress-active", onCompressActivity);
    return () => window.removeEventListener("bg-video-compress-active", onCompressActivity);
  }, []);
  const customBgImageCount = customBgImages.length;
  const dynamic = backgroundMode === "dynamic";
  const rotation = dynamic ? rotations.dynamic : wallpaperUsesDownloaded ? rotations.downloaded : rotations.engine;
  const count = dynamic ? dynamicBgVideos.length
    : wallpaperUsesDownloaded ? downloadedWallpapers.length : wallpaperEngineItems.length;
  const activeRotation = (dynamic || (backgroundMode === "wallpaper" && wallpaperEngineEnabled))
    && rotation.enabled && count > 1 ? rotation : null;
  const advanceWallpaper = useCallback(() => {
    if (!activeRotation || document.hidden || videoCompressActiveRef.current) return false;
    const ref = dynamic ? activeDynamicVideoIndexRef
      : wallpaperUsesDownloaded ? activeDownloadedIndexRef : activeWallpaperEngineIndexRef;
    const step = activeRotation.order === "random" ? 1 + Math.floor(Math.random() * (count - 1)) : 1;
    ref.current = (ref.current + step) % count;
    if (dynamic) setActiveDynamicVideoIndexState(ref.current);
    else if (wallpaperUsesDownloaded) setActiveDownloadedIndexState(ref.current);
    else setActiveWallpaperEngineIndexState(ref.current);
    return true;
  }, [activeRotation, count, dynamic, wallpaperUsesDownloaded]);

  // 图片仍用十秒定时器。所有视频由主布局按播放进度切换。
  useEffect(() => {
    if (!carouselEnabled || backgroundMode !== "image" || customBgImageCount < 2) return;
    const timer = setInterval(() => {
      if (document.hidden || videoCompressActiveRef.current) return;
      setActiveBgIndex((prev) => (prev + 1) % customBgImageCount);
    }, 10000);
    return () => clearInterval(timer);
  }, [backgroundMode, carouselEnabled, customBgImageCount]);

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
    rotations, updateRotation, moveWallpaper, activeRotation, advanceWallpaper,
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
    setCarouselEnabled: setCarouselEnabledPersist,
    setJellyBounceEnabled: setJellyBounceEnabledPersist,
  }), [rotations, updateRotation, moveWallpaper, activeRotation, advanceWallpaper, backgroundMode, customBgImages, activeBgIndex, dynamicBgVideo, dynamicBgVideos, activeDynamicVideoIndex, dynamicVideoRotateMode, timeBgGroups, timeBgActiveGroupId, timeBgBoundaries, glassStyle, liquidGlassEnabled, liquidGlassBlur, islandLiquidGlassEnabled, islandGlassMode, backgroundBlur, carouselEnabled, jellyBounceEnabled, setBackgroundModePersist, setCustomBgImagesPersist, addCustomBgImage, removeCustomBgImage, setActiveBgIndexPersist, setDynamicBgVideoPersist, addDynamicBgVideo, removeDynamicBgVideo, setActiveDynamicVideoIndex, setDynamicVideoRotateMode, wallpaperEngineEnabled, wallpaperEngineInstalled, wallpaperEngineItems, activeWallpaperEngineIndex, wallpaperEngineVideo, downloadedWallpapers, downloadedWallpaperEnabled, activeDownloadedIndex, wallpaperUsesDownloaded, setWallpaperEngineEnabledPersist, setWallpaperEngineItemsPersist, setActiveWallpaperEngineIndex, setDownloadedWallpaperEnabledPersist, addDownloadedWallpaper, setActiveDownloadedIndex, deleteDownloadedWallpaperImpl, addTimeBgGroup, renameTimeBgGroup, setTimeBgGroupVideo, removeTimeBgGroupVideo, deleteTimeBgGroup, setTimeBgActiveGroupId, setTimeBgBoundary, setGlassStylePersist, setLiquidGlassEnabledPersist, setLiquidGlassBlurPersist, setIslandLiquidGlassEnabledPersist, setIslandGlassModePersist, setBackgroundBlurPersist, setCarouselEnabledPersist, setJellyBounceEnabledPersist]);

  return (
    <BackgroundContext.Provider value={value}>
      {children}
    </BackgroundContext.Provider>
  );
}
