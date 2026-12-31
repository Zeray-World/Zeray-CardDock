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

  // 浅色模式：三套皮肤（液态玻璃/毛玻璃/纯色）都是亮底 → 文字统一用深色
  const darkInkOnLight = useColorModeValue(true, false);
  const lightSurface = darkInkOnLight;

  /* ---------------- 卡片（中间的启动器卡片） ---------------- */
  // 液态玻璃 = **中性玻璃**：深色（浅色模式白色）半透明底 + 一层很淡的反光，
  // 让壁纸透上来，但不会把卡片染成主题色。
  // 为什么不用主题色铺底：主题色偏浅时（青/黄/粉）叠在亮色壁纸上会发白，
  // 白字糊成一片；而且卡片被染成绿色/青色也不好看 —— 主题色只用在
  // 描边、选中态、强调按钮这些「点」上，面保持中性。
  const glassSheen =
    "linear-gradient(160deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.02) 45%, rgba(255,255,255,0) 70%)";
  const darkBase = "rgba(14,17,25,0.58)";
  const darkBaseHover = "rgba(20,24,33,0.68)";
  const lightBase = "rgba(255,255,255,0.50)";
  const lightBaseHover = "rgba(255,255,255,0.66)";

  const cardBg = useColorModeValue(
    isLiquid
      ? `${glassSheen}, ${lightBase}`
      : isFrost
        ? "rgba(246,247,250,0.82)"
        : "#FFFFFF",
    isLiquid
      ? `${glassSheen}, ${darkBase}`
      : isFrost
        ? "rgba(22,23,26,0.66)"
        : "#191C22"
  );

  const cardBgHover = useColorModeValue(
    isLiquid
      ? `${glassSheen}, ${lightBaseHover}`
      : isFrost
        ? "rgba(246,247,250,0.92)"
        : "#FAFBFF",
    isLiquid
      ? `${glassSheen}, ${darkBaseHover}`
      : isFrost
        ? "rgba(30,31,36,0.76)"
        : "#21252D"
  );

  const cardBorder = useColorModeValue(
    isFrost || !glassOn ? "rgba(20,32,48,0.14)" : "rgba(255,255,255,0.34)",
    isFrost || !glassOn ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.16)"
  );

  const cardBorderHover = useColorModeValue(
    isFrost || !glassOn ? "rgba(20,32,48,0.26)" : "rgba(255,255,255,0.52)",
    isFrost || !glassOn ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.30)"
  );

  const cardShadow = useColorModeValue(
    "0 10px 26px -20px rgba(10,20,40,0.35), inset 0 1px 0 rgba(255,255,255,0.65)",
    "0 12px 30px -20px rgba(0,0,0,0.70), inset 0 1px 0 rgba(255,255,255,0.10)"
  );

  const cardShadowHover = useColorModeValue(
    "0 18px 38px -20px rgba(10,20,40,0.45), inset 0 1px 0 rgba(255,255,255,0.75)",
    "0 20px 44px -20px rgba(0,0,0,0.80), inset 0 1px 0 rgba(255,255,255,0.16)"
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
  /** 弹窗面板：比卡片稍实一点（长表单要看清），但仍然是透出壁纸的玻璃 */
  const modalSolidBg = useColorModeValue("#FFFFFF", "#191C22");
  const modalBg = useColorModeValue(
    isFrost ? "rgba(246,247,250,0.88)" : glassOn ? "rgba(255,255,255,0.66)" : modalSolidBg,
    isFrost ? "rgba(22,23,26,0.74)" : glassOn ? "rgba(14,17,25,0.58)" : modalSolidBg
  );
  /** 弹窗要更「磨砂」一点：模糊半径至少 18px，否则透出来的壁纸会糊住字 */
  const modalBackdropFilter = !glassOn
    ? "none"
    : isFrost
      ? `blur(${Math.max(18, blur)}px) saturate(0.72) brightness(1.06)`
      : `blur(${Math.max(18, blur)}px) saturate(1.25)`;
  /**
   * 弹窗背后的遮罩。
   * 以前写死 `rgba(6,10,20,0.62)`：压得太黑，弹窗本身的玻璃透出的是「黑」，
   * 看起来就像一个不透明的黑框 —— 液态玻璃完全失效。
   * 现在按皮肤给不同浓度：纯色模式最重（要盖住壁纸），玻璃模式最轻（要留住壁纸）。
   */
  const overlayBg = useColorModeValue(
    isFrost || !glassOn ? "rgba(12,18,28,0.36)" : "rgba(12,18,28,0.22)",
    !glassOn ? "rgba(3,6,12,0.58)" : isFrost ? "rgba(3,6,12,0.38)" : "rgba(3,6,12,0.26)"
  );

  return {
    // 状态
    colorMode: darkInkOnLight ? "light" : "dark",
    modalSolidBg,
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
    modalBackdropFilter,
    overlayBg,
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
    const clean = t.accent.replace("#", "");
    const rgbChannels = `${parseInt(clean.slice(0, 2), 16)}, ${parseInt(clean.slice(2, 4), 16)}, ${parseInt(clean.slice(4, 6), 16)}`;
    set("--z-accent", t.accent);
    /** 主题色的 RGB 通道，供 `rgba(var(--z-accent-rgb), 0.24)` 这种任意透明度使用 */
    set("--z-accent-rgb", rgbChannels);
    set("--z-accent-2", hexToRgba(t.accent, 0.82));
    set("--z-accent-soft", t.accentSoft);
    set("--z-accent-border", t.accentBorder);
    set("--z-on-accent", t.onAccent);
    set("--z-text", t.cardText);
    set("--z-text-sub", t.cardTextSub);
    set("--z-text-muted", t.cardTextMuted);
    set("--z-panel-bg", t.modalBg);
    set("--z-panel-border", t.cardBorder);
    set("--z-backdrop", t.modalBackdropFilter);
    set("--z-field-bg", t.cardOverlayBg);
    set("--z-field-bg-hover", t.cardOverlayBgHover);
    set("--z-field-border", t.cardOverlayBorder);
    set("--z-overlay", t.overlayBg);
  }, [
    t.accent,
    t.onAccent,
    t.accentSoft,
    t.accentBorder,
    t.cardText,
    t.cardTextSub,
    t.cardTextMuted,
    t.modalBg,
    t.modalBackdropFilter,
    t.cardBorder,
    t.backdropFilter,
    t.cardOverlayBg,
    t.cardOverlayBorder,
    t.overlayBg,
  ]);
}

/** 首页搜索、工作台、极简开关及分页共用的控件皮肤。 */
export function homeControlStyle(t: ReturnType<typeof useThemeSurface>) {
  return {
    bg: t.controlBg,
    color: t.controlText,
    border: "1px solid",
    borderColor: t.controlBorder,
    backdropFilter: t.backdropFilter,
    _hover: { bg: t.controlBgHover, color: t.controlTextHover },
  };
}
