"use client";

/**
 * 主题化表面（卡片 / 控件 / 面板）的统一取色
 * ==========================================
 *
 * 为什么要有这个
 * --------------
 * 界面里以前到处写死「深色玻璃 + 蓝色渐变 + 紫色强调」，
 * 用户把「设置 → 外观 → 玻璃效果」切成 液态玻璃 / 毛玻璃 / 关闭 之后，
 * 或者把主题色改成别的颜色，这些地方完全不跟着变 —— 一眼就能看出是硬编码。
 *
 * 这个 hook 把「表面」统一成三种皮肤，其它组件只消费语义化 token：
 *
 *   liquid（液态玻璃）：彩色半透明 + 强饱和模糊 + 顶部高光
 *   frost （毛玻璃）  ：灰白磨砂、低饱和、无高光
 *   off   （纯色）    ：不透明底色 + 普通边框，不做任何模糊
 *
 * 强调色一律来自主题色 `config.primaryColor`，不要在业务组件里再写死颜色。
 */

import { useEffect } from "react";
import { useColorModeValue } from "@chakra-ui/react";
import { useBackground } from "@/contexts/background-context";
import { useThemeColor } from "@/contexts/theme-color-context";
import { getContrastColor, hexToRgba } from "@/lib/color-utils";

export function useThemeSurface() {
  const { glassStyle, liquidGlassBlur } = useBackground();
  const { config } = useThemeColor();

  const accent = config.primaryColor;
  const glassOn = glassStyle !== "off";
  const isLiquid = glassStyle === "liquid";
  const isFrost = glassStyle === "frost";
  const blur = glassOn ? liquidGlassBlur : 0;

  const backdropFilter = !glassOn
    ? "none"
    : isFrost
      ? `blur(${blur}px) saturate(0.72) brightness(1.06)`
      : `blur(${blur}px) saturate(1.35)`;

  // 液态玻璃才有的「玻璃反光」，毛玻璃/纯色一律没有
  const sheen = isLiquid
    ? "linear-gradient(160deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.02) 42%, rgba(255,255,255,0) 60%)"
    : "none";

  // 浅色模式下，毛玻璃和纯色都是亮底 → 文字必须用深色
  const darkInkOnLight = useColorModeValue(true, false);
  const lightSurface = darkInkOnLight && !isLiquid;

  /* ---------------- 卡片（中间的启动器卡片） ---------------- */
  // ⚠️ 液态玻璃不能只铺一层主题色：主题色一旦偏浅（青、黄、粉），
  // 半透明叠在亮色壁纸上就会变成一块发白的板子，白字直接看不清
  // （实测过一次，整屏卡片全糊）。所以在主题色渐变**下面**再垫一层
  // 深色/浅色底，保证文字永远有对比度。
  const darkBase = "linear-gradient(180deg, rgba(9,12,20,0.74) 0%, rgba(9,12,20,0.84) 100%)";
  const lightBase = "linear-gradient(180deg, rgba(255,255,255,0.82) 0%, rgba(255,255,255,0.90) 100%)";

  const cardBg = useColorModeValue(
    isLiquid
      ? `linear-gradient(135deg, ${hexToRgba(accent, 0.46)} 0%, ${hexToRgba(accent, 0.34)} 55%, ${hexToRgba(accent, 0.40)} 100%), ${lightBase}`
      : isFrost
        ? "rgba(246,247,250,0.82)"
        : "#FFFFFF",
    isLiquid
      ? `linear-gradient(135deg, ${hexToRgba(accent, 0.52)} 0%, ${hexToRgba(accent, 0.34)} 55%, ${hexToRgba(accent, 0.44)} 100%), ${darkBase}`
      : isFrost
        ? "rgba(22,23,26,0.76)"
        : "#191C22"
  );

  const cardBgHover = useColorModeValue(
    isLiquid
      ? `linear-gradient(135deg, ${hexToRgba(accent, 0.58)} 0%, ${hexToRgba(accent, 0.44)} 55%, ${hexToRgba(accent, 0.52)} 100%), ${lightBase}`
      : isFrost
        ? "rgba(246,247,250,0.92)"
        : "#FAFBFF",
    isLiquid
      ? `linear-gradient(135deg, ${hexToRgba(accent, 0.62)} 0%, ${hexToRgba(accent, 0.44)} 55%, ${hexToRgba(accent, 0.54)} 100%), ${darkBase}`
      : isFrost
        ? "rgba(30,31,36,0.82)"
        : "#21252D"
  );

  const cardBorder = useColorModeValue(
    isLiquid
      ? hexToRgba(accent, 0.45)
      : isFrost
        ? "rgba(20,32,48,0.14)"
        : "rgba(20,32,48,0.12)",
    isLiquid
      ? hexToRgba(accent, 0.50)
      : isFrost
        ? "rgba(255,255,255,0.10)"
        : "rgba(255,255,255,0.10)"
  );

  const cardBorderHover = useColorModeValue(
    isLiquid ? hexToRgba(accent, 0.72) : "rgba(20,32,48,0.26)",
    isLiquid ? hexToRgba(accent, 0.78) : "rgba(255,255,255,0.22)"
  );

  const cardShadow = useColorModeValue(
    isLiquid
      ? `0 12px 30px -20px ${hexToRgba(accent, 0.9)}, inset 0 1px 0 rgba(255,255,255,0.25)`
      : "0 8px 22px -18px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.6)",
    isLiquid
      ? `0 12px 30px -20px ${hexToRgba(accent, 0.85)}, inset 0 1px 0 rgba(255,255,255,0.20)`
      : "0 10px 24px -18px rgba(0,0,0,0.85), inset 0 1px 0 rgba(255,255,255,0.06)"
  );

  const cardShadowHover = useColorModeValue(
    isLiquid
      ? `0 22px 46px -20px ${hexToRgba(accent, 0.95)}, inset 0 1px 0 rgba(255,255,255,0.30)`
      : "0 16px 34px -18px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.7)",
    isLiquid
      ? `0 22px 46px -20px ${hexToRgba(accent, 0.9)}, inset 0 1px 0 rgba(255,255,255,0.26)`
      : "0 18px 38px -18px rgba(0,0,0,0.9), inset 0 1px 0 rgba(255,255,255,0.08)"
  );

  const cardText = useColorModeValue(lightSurface ? "#16202E" : "#FFFFFF", "#F5F8FF");
  const cardTextSub = useColorModeValue(
    lightSurface ? "rgba(22,32,46,0.66)" : "rgba(255,255,255,0.84)",
    "rgba(228,240,255,0.84)"
  );
  const cardTextMuted = useColorModeValue(
    lightSurface ? "rgba(22,32,46,0.48)" : "rgba(255,255,255,0.62)",
    "rgba(226,238,255,0.62)"
  );
  const cardTextShadow = lightSurface ? "none" : "0 1px 10px rgba(4,18,60,0.45)";
  const cardTileBg = useColorModeValue(
    lightSurface ? "rgba(20,32,48,0.06)" : "rgba(255,255,255,0.18)",
    "rgba(255,255,255,0.16)"
  );
  const cardTileBorder = useColorModeValue(
    lightSurface ? "rgba(20,32,48,0.08)" : "rgba(255,255,255,0.30)",
    "rgba(255,255,255,0.28)"
  );
  /** 卡片内部的小控件（⋮ / 勾选框 / 取消收藏）的底色 */
  const cardOverlayBg = useColorModeValue(
    lightSurface ? "rgba(20,32,48,0.06)" : "rgba(255,255,255,0.18)",
    "rgba(255,255,255,0.16)"
  );
  const cardOverlayBgHover = useColorModeValue(
    lightSurface ? "rgba(20,32,48,0.12)" : "rgba(255,255,255,0.30)",
    "rgba(255,255,255,0.28)"
  );
  const cardOverlayBorder = useColorModeValue(
    lightSurface ? "rgba(20,32,48,0.12)" : "rgba(255,255,255,0.25)",
    "rgba(255,255,255,0.22)"
  );
  const cardOverlayInk = useColorModeValue(
    lightSurface ? "#1B2534" : "#FFFFFF",
    "rgba(235,245,255,0.90)"
  );
  const cardSelectedRing = useColorModeValue(
    isLiquid ? "#FFFFFF" : "#16202E",
    "#FFFFFF"
  );
  /** 悬停扫过的高光渐变（纯色 / 毛玻璃不画） */
  const cardShine = isLiquid
    ? "linear-gradient(100deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.16) 45%, rgba(255,255,255,0) 100%)"
    : "none";

  /* ---------------- 控件（按钮 / 标签 / 输入框外壳） ---------------- */
  const controlBg = useColorModeValue(
    isFrost ? "rgba(246,247,250,0.78)" : glassOn ? "rgba(255,255,255,0.58)" : "#FFFFFF",
    isFrost ? "rgba(22,23,26,0.66)" : glassOn ? "rgba(16,18,26,0.52)" : "#20232B"
  );
  const controlBgHover = useColorModeValue(
    isFrost ? "rgba(246,247,250,0.92)" : glassOn ? "rgba(255,255,255,0.78)" : "#F4F7FC",
    isFrost ? "rgba(30,31,36,0.78)" : glassOn ? "rgba(34,37,48,0.88)" : "#2A2F39"
  );
  const controlBorder = useColorModeValue(
    isFrost ? "rgba(20,32,48,0.14)" : glassOn ? "rgba(20,32,48,0.12)" : "rgba(20,32,48,0.14)",
    isFrost ? "rgba(255,255,255,0.12)" : glassOn ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.12)"
  );
  const controlText = useColorModeValue("#16202E", "#EAF2FF");
  const controlTextHover = useColorModeValue("#0A1420", "#FFFFFF");

  /* ---------------- 强调色 / 选中态 ---------------- */
  const accentSoft = hexToRgba(accent, 0.16);
  const accentBorder = hexToRgba(accent, 0.50);
  const accentStrong = hexToRgba(accent, 0.32);
  /** 主题色实底上的文字色（浅色主题色用深字，深色用白字） */
  const onAccent = getContrastColor(accent);
  const activeBg = useColorModeValue(hexToRgba(accent, 0.22), hexToRgba(accent, 0.32));
  const activeBorder = useColorModeValue(hexToRgba(accent, 0.55), hexToRgba(accent, 0.62));
  const activeText = useColorModeValue("#16202E", "#FFFFFF");

  /* ---------------- 面板（侧边栏等大容器） ---------------- */
  const panelBg = useColorModeValue(
    isFrost ? "rgba(246,247,250,0.80)" : glassOn ? "rgba(255,255,255,0.28)" : "#FFFFFF",
    isFrost ? "rgba(22,23,26,0.66)" : glassOn ? "rgba(0,0,0,0.28)" : "#111111"
  );
  const panelBorder = useColorModeValue(
    isFrost ? "rgba(20,32,48,0.16)" : glassOn ? "rgba(255,255,255,0.22)" : "rgba(20,32,48,0.14)",
    isFrost ? "rgba(255,255,255,0.10)" : glassOn ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.10)"
  );
  /** 弹窗面板：比卡片更实一点，保证长表单也能看清 */
  const modalBg = useColorModeValue(
    isFrost ? "rgba(246,247,250,0.95)" : glassOn ? "rgba(255,255,255,0.90)" : "#FFFFFF",
    isFrost ? "rgba(22,23,26,0.94)" : glassOn ? "rgba(16,19,28,0.88)" : "#191C22"
  );

  return {
    // 状态
    glassStyle,
    glassOn,
    isLiquid,
    isFrost,
    backdropFilter,
    sheen,
    accent,
    accentSoft,
    accentBorder,
    accentStrong,
    onAccent,
    activeBg,
    activeBorder,
    activeText,
    // 卡片
    cardBg,
    cardBgHover,
    cardBorder,
    cardBorderHover,
    cardShadow,
    cardShadowHover,
    cardText,
    cardTextSub,
    cardTextMuted,
    cardTextShadow,
    cardTileBg,
    cardTileBorder,
    cardOverlayBg,
    cardOverlayBgHover,
    cardOverlayBorder,
    cardOverlayInk,
    cardSelectedRing,
    cardShine,
    // 控件
    controlBg,
    controlBgHover,
    controlBorder,
    controlText,
    controlTextHover,
    // 面板
    panelBg,
    panelBorder,
    modalBg,
  };
}

/**
 * 把皮肤写成 CSS 变量（`--z-*`）。
 *
 * 为什么需要：`launcher-modals.tsx` 那种文件里，颜色是**模块级常量**
 * （`panelProps` / `fieldProps` 在 import 时就定死了），组件里没法用 hook。
 * 统一挂到 `:root` 上，常量写成 `var(--z-panel-bg)` 即可跟着主题变。
 *
 * 在应用根部调用一次即可。
 */
export function useThemeCssVars() {
  const t = useThemeSurface();

  useEffect(() => {
    const root = document.documentElement;
    const set = (name: string, value: string) => root.style.setProperty(name, value);
    set("--z-accent", t.accent);
    set("--z-accent-2", hexToRgba(t.accent, 0.82));
    set("--z-accent-soft", t.accentSoft);
    set("--z-accent-border", t.accentBorder);
    set("--z-on-accent", t.onAccent);
    set("--z-text", t.cardText);
    set("--z-text-sub", t.cardTextSub);
    set("--z-text-muted", t.cardTextMuted);
    set("--z-panel-bg", t.modalBg);
    set("--z-panel-border", t.cardBorder);
    set("--z-backdrop", t.backdropFilter);
    set("--z-field-bg", t.cardOverlayBg);
    set("--z-field-border", t.cardOverlayBorder);
  }, [
    t.accent,
    t.onAccent,
    t.accentSoft,
    t.accentBorder,
    t.cardText,
    t.cardTextSub,
    t.cardTextMuted,
    t.modalBg,
    t.cardBorder,
    t.backdropFilter,
    t.cardOverlayBg,
    t.cardOverlayBorder,
  ]);
}
