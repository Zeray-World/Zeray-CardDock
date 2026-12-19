"use client";

import { createContext, useContext, useState, ReactNode, useEffect, useRef, useCallback, useMemo } from "react";
import { useColorMode } from "@chakra-ui/react";
import { store } from "@/lib/store";
import { native } from "@/lib/native-bridge";
import { isValidHexColor, normalizeHexColor } from "@/lib/color-utils";

type BackgroundMode = "none" | "preset" | "image" | "dynamic" | "mr";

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

type MrColorMode = "theme" | "custom";

interface BackgroundContextType {
  backgroundMode: BackgroundMode;
  customBgImages: string[];
  activeBgIndex: number;
  dynamicBgVideo: string | null;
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
  mrColorMode: MrColorMode;
  mrCustomColor: string;
  setBackgroundMode: (mode: BackgroundMode) => void;
  setCustomBgImages: (images: string[]) => void;
  addCustomBgImage: (image: string) => boolean;
  removeCustomBgImage: (index: number) => void;
  setActiveBgIndex: (index: number) => void;
  setDynamicBgVideo: (video: string | null) => void;
  setGlassStyle: (style: GlassStyle) => void;
  setLiquidGlassEnabled: (enabled: boolean) => void;
  setLiquidGlassBlur: (blur: number) => void;
  setIslandLiquidGlassEnabled: (enabled: boolean) => void;
  setIslandGlassMode: (mode: IslandGlassMode) => void;
  setBackgroundBlur: (blur: number) => void;
  setActivePresetIndex: (index: number) => void;
  setCarouselEnabled: (enabled: boolean) => void;
  setJellyBounceEnabled: (enabled: boolean) => void;
  setMrColorMode: (mode: MrColorMode) => void;
  setMrCustomColor: (color: string) => void;
}

const BackgroundContext = createContext<BackgroundContextType>({
  backgroundMode: "none",
  customBgImages: [],
  activeBgIndex: 0,
  dynamicBgVideo: null,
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
  mrColorMode: "theme",
  mrCustomColor: "#FF214F",
  setBackgroundMode: () => {},
  setCustomBgImages: () => {},
  addCustomBgImage: () => false,
  removeCustomBgImage: () => {},
  setActiveBgIndex: () => {},
  setDynamicBgVideo: () => {},
  setGlassStyle: () => {},
  setLiquidGlassEnabled: () => {},
  setLiquidGlassBlur: () => {},
  setIslandLiquidGlassEnabled: () => {},
  setIslandGlassMode: () => {},
  setBackgroundBlur: () => {},
  setActivePresetIndex: () => {},
  setCarouselEnabled: () => {},
  setJellyBounceEnabled: () => {},
  setMrColorMode: () => {},
  setMrCustomColor: () => {},
});

export function useBackground() {
  return useContext(BackgroundContext);
}


export const MAX_BG_IMAGES = 4;

export function BackgroundProvider({ children }: { children: ReactNode }) {
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>("none");
  const [customBgImages, setCustomBgImages] = useState<string[]>([]);
  const [activeBgIndex, setActiveBgIndex] = useState(0);
  const [dynamicBgVideo, setDynamicBgVideo] = useState<string | null>(null);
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
  const [mrColorMode, setMrColorModeState] = useState<MrColorMode>("theme");
  const [mrCustomColor, setMrCustomColorState] = useState<string>("#FF214F");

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
        // 批量读取所有设置，减少 store IO 调用次数
        const [savedMode, savedImages, savedActiveIndex, savedDynamicVideo, savedLiquidGlass, savedLiquidGlassBlur, savedIslandLiquidGlass, savedBgBlur, savedActivePreset, savedCarousel, savedJellyBounce, savedMrColorMode, savedMrCustomColor, hasLaunched, savedIslandGlassMode, savedGlassStyle] =
          await Promise.all([
            store.get<string>("background-mode"),
            store.get<string[]>("custom-bg-images"),
            store.get<number>("active-bg-index"),
            store.get<string>("dynamic-bg-video"),
            store.get<boolean>("liquid-glass-enabled"),
            store.get<number>("liquid-glass-blur"),
            store.get<boolean>("island-liquid-glass-enabled"),
            store.get<number>("background-blur"),
            store.get<number>("active-preset-index"),
            store.get<boolean>("carousel-enabled"),
            store.get<boolean>("jelly-bounce-enabled"),
            store.get<string>("mr-color-mode"),
            store.get<string>("mr-custom-color"),
            store.get<boolean>("has-launched"),
            store.get<string>("island-glass-mode"),
            store.get<string>("glass-style"),
          ]);

        // 透明液态玻璃已移除：旧版模式 / 增强设置一律删除，统一走毛玻璃
        const [savedLiquidGlassMode, savedLiquidGlassEnhanced] = await Promise.all([
          store.get<string>("liquid-glass-mode"),
          store.get<boolean>("liquid-glass-enhanced"),
        ]);
        if (savedLiquidGlassMode !== null && savedLiquidGlassMode !== undefined) {
          persistDelete("liquid-glass-mode");
        }
        if (savedLiquidGlassEnhanced !== null && savedLiquidGlassEnhanced !== undefined) {
          persistDelete("liquid-glass-enhanced");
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
        let effectiveVideo = typeof savedDynamicVideo === "string" && savedDynamicVideo ? savedDynamicVideo : null;
        // 先按原值初始化：校验失败/无后端时必须保留原列表继续用，
        // 不能留 null（后面会走 else 清空 customBgImages，再加新图就把设置里的旧列表覆盖掉）。
        const savedImageArray = savedImages && Array.isArray(savedImages) ? savedImages : null;
        let effectiveImages: string[] | null =
          savedImageArray && savedImageArray.length > 0
            ? savedImageArray.filter((img): img is string => typeof img === "string" && !!img)
            : null;
        let videoMissing = false;
        const storedToCheck: string[] = [];
        if (effectiveVideo) storedToCheck.push(effectiveVideo);
        if (savedImages && Array.isArray(savedImages)) {
          for (const img of savedImages) {
            if (typeof img === "string" && img) storedToCheck.push(img);
          }
        }
        if (storedToCheck.length > 0) {
          try {
            const r = await native.call<{
              ok: boolean;
              results: Array<{ stored: string; exists: boolean; path: string | null; healed: boolean }>;
            }>("resolve_background_assets", storedToCheck);
            if (r?.ok && Array.isArray(r.results)) {
              const byStored = new Map(r.results.map((it) => [it.stored, it]));

              // 视频：丢了清设置；同名自愈则写回新路径
              if (effectiveVideo) {
                const res = byStored.get(effectiveVideo);
                if (!res || !res.exists) {
                  effectiveVideo = null;
                  videoMissing = true;
                  persistDelete("dynamic-bg-video");
                } else if (res.healed && res.path) {
                  effectiveVideo = res.path;
                  persist("dynamic-bg-video", res.path);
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
            }
          } catch (e) {
            // 校验失败（无后端/接口异常）就按原值继续，绝不因为校验挡住启动
            console.warn("[背景] 资源存在性校验失败（按原值继续）：", e);
          }
        }
        // 图片模式但图片全丢了：同样回退预设壁纸
        const imagesMissing =
          Array.isArray(savedImages) && savedImages.length > 0 && !!effectiveImages && effectiveImages.length === 0;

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
          if (savedMode && ["none", "preset", "image", "dynamic", "mr"].includes(savedMode)) {
            if ((savedMode === "dynamic" && videoMissing) || (savedMode === "image" && imagesMissing)) {
              // 动态视频 / 自定义图片已全部丢失：回退预设壁纸，而不是无声黑屏。
              // 回退要写盘 —— 不然下次启动又会走一遍「加载悬空模式 → 回退」的循环。
              setBackgroundMode("preset");
              persist("background-mode", "preset");
            } else {
              setBackgroundMode(savedMode as BackgroundMode);
            }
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
        if (effectiveVideo) {
          setDynamicBgVideo(effectiveVideo);
        }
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
        if (savedMrColorMode === "theme" || savedMrColorMode === "custom") {
          setMrColorModeState(savedMrColorMode);
        }
        if (savedMrCustomColor && /^#([0-9a-fA-F]{6})$/.test(savedMrCustomColor)) {
          setMrCustomColorState(savedMrCustomColor);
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

  const setDynamicBgVideoPersist = useCallback((video: string | null) => {
    setDynamicBgVideo(video);
    if (video) {
      persist("dynamic-bg-video", video);
    } else {
      persistDelete("dynamic-bg-video");
    }
  }, [persist, persistDelete]);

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

  const setMrColorModePersist = useCallback((mode: MrColorMode) => {
    setMrColorModeState(mode);
    persist("mr-color-mode", mode);
  }, [persist]);

  const setMrCustomColorPersist = useCallback((color: string) => {
    // 只接受合法色值并统一成 #RRGGBB：读取与 deriveSplashColors 都只认 6 位
    const trimmed = color.trim();
    const normalized = isValidHexColor(trimmed) ? normalizeHexColor(trimmed) : color;
    setMrCustomColorState(normalized);
    persist("mr-custom-color", normalized);
  }, [persist]);

  // 壁纸轮播定时器：预设壁纸与自定义图片共用 carouselEnabled 开关
  // 轮播是临时展示，用内部 setActivePresetIndex / setActiveBgIndex（不持久化），
  // 避免每 10 秒写一次磁盘；用户手动切换壁纸时才走对应的 *Persist 持久化。
  const carouselTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const customBgImageCount = customBgImages.length;

  useEffect(() => {
    const isPresetCarousel = backgroundMode === "preset" && carouselEnabled;
    const isImageCarousel = backgroundMode === "image" && carouselEnabled && customBgImageCount > 1;

    if (isPresetCarousel || isImageCarousel) {
      const total = isPresetCarousel ? PRESET_BACKGROUNDS.length : customBgImageCount;
      carouselTimerRef.current = setInterval(() => {
        // 窗口最小化/隐藏到托盘时暂停轮播，降低后台 CPU 占用
        if (document.hidden) return;
        if (isPresetCarousel) {
          setActivePresetIndex((prev) => (prev + 1) % total);
        } else {
          setActiveBgIndex((prev) => (prev + 1) % total);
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

  // useMemo 稳定 context value，避免每次渲染创建新对象导致所有消费者重渲染
  const value = useMemo(() => ({
    backgroundMode,
    customBgImages,
    activeBgIndex,
    dynamicBgVideo,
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
    mrColorMode,
    mrCustomColor,
    setBackgroundMode: setBackgroundModePersist,
    setCustomBgImages: setCustomBgImagesPersist,
    addCustomBgImage,
    removeCustomBgImage,
    setActiveBgIndex: setActiveBgIndexPersist,
    setDynamicBgVideo: setDynamicBgVideoPersist,
    setGlassStyle: setGlassStylePersist,
    setLiquidGlassEnabled: setLiquidGlassEnabledPersist,
    setLiquidGlassBlur: setLiquidGlassBlurPersist,
    setIslandLiquidGlassEnabled: setIslandLiquidGlassEnabledPersist,
    setIslandGlassMode: setIslandGlassModePersist,
    setBackgroundBlur: setBackgroundBlurPersist,
    setActivePresetIndex: setActivePresetIndexPersist,
    setCarouselEnabled: setCarouselEnabledPersist,
    setJellyBounceEnabled: setJellyBounceEnabledPersist,
    setMrColorMode: setMrColorModePersist,
    setMrCustomColor: setMrCustomColorPersist,
  }), [backgroundMode, customBgImages, activeBgIndex, dynamicBgVideo, glassStyle, liquidGlassEnabled, liquidGlassBlur, islandLiquidGlassEnabled, islandGlassMode, backgroundBlur, activePresetIndex, carouselEnabled, jellyBounceEnabled, mrColorMode, mrCustomColor, setBackgroundModePersist, setCustomBgImagesPersist, addCustomBgImage, removeCustomBgImage, setActiveBgIndexPersist, setDynamicBgVideoPersist, setGlassStylePersist, setLiquidGlassEnabledPersist, setLiquidGlassBlurPersist, setIslandLiquidGlassEnabledPersist, setIslandGlassModePersist, setBackgroundBlurPersist, setActivePresetIndexPersist, setCarouselEnabledPersist, setJellyBounceEnabledPersist, setMrColorModePersist, setMrCustomColorPersist]);

  return (
    <BackgroundContext.Provider value={value}>
      {children}
    </BackgroundContext.Provider>
  );
}
