"use client";

/**
 * 滚动流畅控制器（挂在 App 顶层，默认关闭）
 * --------------------------------
 * 由「设置 → 优化 → 滚动流畅模式」开关控制（默认 false，不改变任何滚动行为）：
 *   · 开启后：滚动进行中 → <html> 挂 `z-scrolling`，CSS 临时关闭玻璃模糊/折射/大阴影/过渡
 *   · 停手约 140ms → 移除 `z-scrolling`，恢复原样
 * 关闭状态永不添加该 class（并确保清理残留）。
 */
import { useEffect } from "react";
import {
  getOptimizationFlag,
  hydrateOptimizationSettings,
  subscribeOptimizationSettings,
} from "@/lib/optimization-settings";

const FLAG = "scroll-smooth-mode" as const;
const IDLE_MS = 140;

export function ScrollPerformanceController() {
  useEffect(() => {
    void hydrateOptimizationSettings();
    const root = document.documentElement;
    let timer = 0;
    let raf = 0;
    let active = false;

    const clearClass = () => {
      active = false;
      root.classList.remove("z-scrolling");
    };

    const isEnabled = () => getOptimizationFlag(FLAG);

    // 首帧若关闭，确保上一轮残留的类被清掉
    if (!isEnabled()) clearClass();

    const onScroll = () => {
      if (!isEnabled()) {
        if (active) clearClass();
        return;
      }
      if (!active) {
        active = true;
        root.classList.add("z-scrolling");
      }
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(clearClass, IDLE_MS);
    };

    // rAF 节流：同一帧内多个滚动事件只处理一次
    const onScrollThrottled = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        onScroll();
      });
    };

    window.addEventListener("scroll", onScrollThrottled, { capture: true, passive: true });
    window.addEventListener("wheel", onScrollThrottled, { passive: true });
    window.addEventListener("touchmove", onScrollThrottled, { passive: true });
    const unsub = subscribeOptimizationSettings(() => {
      if (!isEnabled()) {
        if (timer) window.clearTimeout(timer);
        clearClass();
      }
    });
    return () => {
      window.removeEventListener("scroll", onScrollThrottled, true);
      window.removeEventListener("wheel", onScrollThrottled);
      window.removeEventListener("touchmove", onScrollThrottled);
      if (timer) window.clearTimeout(timer);
      if (raf) window.cancelAnimationFrame(raf);
      clearClass();
      unsub();
    };
  }, []);

  return null;
}
