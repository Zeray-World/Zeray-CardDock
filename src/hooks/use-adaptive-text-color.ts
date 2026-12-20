"use client";

import { useEffect, useMemo, useState } from "react";
import { useColorMode } from "@chakra-ui/react";
import { useBackground } from "@/contexts/background-context";
import { pickActiveTimeBgGroup } from "@/lib/time-background";
import { backgroundAssetUrl } from "@/lib/native-bridge";

export interface AdaptiveTextColor {
  text: string;
  shadow: string;
}

function luma(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** 从图片「标题所在区域（上方约 65%）」采样平均亮度，返回 [0,1] */
function sampleImageLuma(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        const cw = 64;
        const ch = 40;
        const canvas = document.createElement("canvas");
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("no 2d context"));
        ctx.drawImage(img, 0, 0, iw, ih, 0, 0, cw, ch);
        const data = ctx.getImageData(0, 0, cw, ch).data;
        let sum = 0;
        let n = 0;
        const topRows = Math.floor(ch * 0.65);
        for (let y = 0; y < topRows; y++) {
          for (let x = 0; x < cw; x++) {
            const i = (y * cw + x) * 4;
            sum += luma(data[i], data[i + 1], data[i + 2]);
            n++;
          }
        }
        resolve(sum / (n || 1));
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error("background image load failed"));
    img.src = url;
  });
}

/** 找出当前真正在显示中的背景视频（跳过隐藏在 DOM 里保留缓存的常驻 <video>） */
function findDisplayedVideo(): HTMLVideoElement | null {
  const videos = document.querySelectorAll<HTMLVideoElement>("video[data-app-bg-video='1']");
  for (const v of videos) {
    const cs = window.getComputedStyle(v);
    // 背景切换时 <video> 只是被父容器 visibility: hidden 藏起来（常驻 DOM 保缓存），
    // 不能把它当成正在显示的背景来取色，否则时间变换无视频时会按旧视频取到反色。
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    return v;
  }
  return null;
}

/** 从指定的背景视频帧采样平均亮度；还没拿到可绘制帧或采样失败返回 null */
function sampleVideoLuma(v: HTMLVideoElement | null): number | null {
  try {
    if (!v || v.readyState < 2) return null;
    const cw = 64;
    const ch = 36;
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(v, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += luma(data[i], data[i + 1], data[i + 2]);
    }
    return sum / (cw * ch);
  } catch {
    return null;
  }
}

function pickColor(modeLuma: number | null): AdaptiveTextColor {
  const dark = modeLuma !== null && modeLuma > 0.5;
  return dark
    ? { text: "#141414", shadow: "0 1px 2px rgba(255,255,255,0.22)" }
    : { text: "#ffffff", shadow: "0 2px 6px rgba(0,0,0,0.45)" };
}

/** 无背景图片（none 模式）时，背景为纯主题色 */
function themeBgLuma(colorMode: "light" | "dark"): number {
  return colorMode === "dark" ? 0.02 : 0.97;
}

/**
 * 根据当前实际背景的明暗，自适应返回适合的主页标题文字颜色（黑/白 + 阴影），
 * 不再依赖主题模式切换。兼容预设图片、自定义图片、动态视频、时间变换视频与纯色背景。
 */
export function useAdaptiveTextColor(): AdaptiveTextColor {
  const {
    backgroundMode,
    customBgImages,
    activeBgIndex,
    dynamicBgVideo,
    wallpaperEngineVideo,
    presetBackgrounds,
    activePresetIndex,
    timeBgGroups,
    timeBgActiveGroupId,
  } = useBackground();
  const { colorMode } = useColorMode();
  const [imgLuma, setImgLuma] = useState<number | null>(null);
  const [videoLuma, setVideoLuma] = useState<number | null>(null);

  const mode = backgroundMode;

  const imageUrl = useMemo(() => {
    // 自定义图片存的是本地绝对路径（如 C:\...\backgrounds\xxx.png），必须经
    // backgroundAssetUrl 转成 /user-backgrounds/* URL；直接给 <img src> 会把
    // Windows 路径当相对/非法地址 → 永远加载失败 → 回退主题亮度而不是图片本身
    // 的明暗（浅色主题 + 深色壁纸时标题会变成黑字，几乎看不见）。
    if (mode === "preset") return presetBackgrounds[activePresetIndex]?.path ?? null;
    if (mode === "image") return backgroundAssetUrl(customBgImages[activeBgIndex]);
    return null;
  }, [mode, presetBackgrounds, activePresetIndex, customBgImages, activeBgIndex]);

  useEffect(() => {
    if (!imageUrl) {
      setImgLuma(null);
      return;
    }
    let cancelled = false;
    sampleImageLuma(imageUrl)
      .then((l) => {
        if (!cancelled) setImgLuma(l);
      })
      .catch(() => {
        if (!cancelled) setImgLuma(null);
      });
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const activeTimeGroup = useMemo(
    () => pickActiveTimeBgGroup(timeBgGroups, timeBgActiveGroupId),
    [timeBgGroups, timeBgActiveGroupId]
  );

  // 动态背景 / 时间变换都是视频壁纸，统一按视频画面亮度自适应。
  // 时间变换必须确认「存在完整可用的分组」才算视频模式：
  // 没有完整分组时背景会回退成主题纯色，此时不能沿用残留视频的亮度。
  const isVideoMode =
    mode === "dynamic"
      ? !!dynamicBgVideo
      : mode === "time"
        ? !!activeTimeGroup
        : mode === "wallpaper"
          ? !!wallpaperEngineVideo
          : false;
  useEffect(() => {
    if (!isVideoMode) {
      setVideoLuma(null);
      return;
    }
    let timer: ReturnType<typeof setInterval> | null = null;
    const sample = () => {
      const v = findDisplayedVideo();
      // 视频被隐藏 / 卸载（时间变换没配好、切到别的背景）→ 清掉旧亮度，回退按主题底色取色
      if (!v) {
        setVideoLuma(null);
        return;
      }
      const l = sampleVideoLuma(v);
      if (l !== null) setVideoLuma(l);
    };
    sample();
    timer = setInterval(sample, 3000);
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isVideoMode, dynamicBgVideo, wallpaperEngineVideo, activeTimeGroup]);

  return useMemo(() => {
    const themeLuma = themeBgLuma(colorMode);
    switch (mode) {
      case "dynamic":
      case "time":
      case "wallpaper":
        return pickColor(videoLuma ?? themeLuma);
      case "preset":
      case "image":
        // 采样失败时回退到主题亮度，避免出现反差不足
        return pickColor(imgLuma ?? themeLuma);
      default:
        return pickColor(themeLuma);
    }
  }, [mode, videoLuma, imgLuma, colorMode]);
}