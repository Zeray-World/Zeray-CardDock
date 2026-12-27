import { useLayoutEffect } from "react";
import { useThemeSurface } from "@/hooks/use-theme-surface";
import { useThemeColor } from "@/contexts/theme-color-context";
import {
  getContrastColor,
  hexToRgba,
} from "@/lib/color-utils";
import { studioCall } from "./runtime";

/** A portal, home-page toolbar buttons and the separate WebView cannot rely on
 * variables scoped to the dialog element alone. Publish the resolved theme
 * tokens to :root as well, and keep the accent strictly on the app theme color. */
export function useStudioTheme() {
  const t = useThemeSurface();
  const { config } = useThemeColor();
  const accent = t.accent;
  const vars = {
    "--ds-mode": t.colorMode,
    "--ds-solid": t.modalSolidBg,
    "--ds-bg": t.modalBg,
    "--ds-panel": t.panelBg,
    "--ds-border": t.cardBorder,
    "--ds-border-hover": t.cardBorderHover,
    "--ds-backdrop": t.modalBackdropFilter,
    "--ds-filter": t.backdropFilter,
    "--ds-overlay": t.overlayBg,
    "--ds-shadow": t.cardShadow,
    "--ds-text": t.cardText,
    "--ds-sub": t.cardTextSub,
    "--ds-muted": t.cardTextMuted,
    "--ds-control": t.controlBg,
    "--ds-ink": t.controlText,
    "--ds-line": t.controlBorder,
    "--ds-hover": t.controlBgHover,
    "--ds-hover-ink": t.controlTextHover,
    "--ds-field": t.cardOverlayBg,
    "--ds-accent": accent,
    "--ds-on": getContrastColor(accent),
    "--ds-soft": hexToRgba(accent, config.hoverOpacity),
    "--ds-ring": hexToRgba(accent, config.borderOpacity),
    "--ds-active": hexToRgba(accent, config.activeOpacity),
    "--ds-active-ink": t.activeText,
  };
  const serialized = JSON.stringify(vars);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const tokens: Record<string, string> = JSON.parse(serialized);
    const prev: Record<string, string> = {};
    for (const [name, value] of Object.entries(tokens)) {
      prev[name] = root.style.getPropertyValue(name);
      root.style.setProperty(name, value);
    }
    const host = window as Window & { cardDockTheme?: () => typeof vars };
    const snapshot = JSON.parse(serialized);
    host.cardDockTheme = () => snapshot;
    void studioCall("theme", snapshot).catch(() => {});
    return () => {
      delete host.cardDockTheme;
      for (const [name, old] of Object.entries(prev)) {
        if (old) root.style.setProperty(name, old);
        else root.style.removeProperty(name);
      }
    };
  }, [serialized]);
  return { vars, primary: accent };
}
