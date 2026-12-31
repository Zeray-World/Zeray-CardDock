// 从 src/components/ui/dynamic-island.tsx 拆分：灵动岛音乐滚动歌名与播放动效
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

/** 音乐常驻岛固定尺寸（两行：滚动歌名 / 时间 + 三条杠） */
export const MUSIC_WIDTH = 244;

export const MUSIC_HEIGHT = 58;

/** 音乐名滚动：超出宽度时从左到右无缝循环滚动；短名字原地显示 */
export function MusicMarquee({ text, color }: { text: string; color: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [distance, setDistance] = useState(0);

  useEffect(() => {
    const wrap = wrapRef.current;
    const measure = measureRef.current;
    if (!wrap || !measure) return;
    const check = () => {
      const textWidth = measure.scrollWidth;
      const nextOverflow = textWidth > wrap.clientWidth + 1;
      setOverflow(nextOverflow);
      setDistance(nextOverflow ? textWidth + 36 : 0);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [text]);

  // 约 42px/s 匀速滚动；长名字自动滚更久，不会快到看不清
  const duration = distance > 0 ? Math.max(4, distance / 42) : 0;

  return (
    <div
      ref={wrapRef}
      style={{
        width: "100%",
        overflow: "hidden",
        whiteSpace: "nowrap",
        position: "relative",
        height: 18,
        display: "flex",
        alignItems: "center",
      }}
    >
      {/* 隐藏的测量副本：拿文本真实宽度（不参与布局） */}
      <span
        ref={measureRef}
        aria-hidden
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          visibility: "hidden",
          pointerEvents: "none",
          fontSize: 12.5,
          fontWeight: 700,
          letterSpacing: "0.01em",
          whiteSpace: "nowrap",
        }}
      >
        {text}
      </span>
      {overflow ? (
        <div
          className="island-music-marquee"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 36,
            animationDuration: `${duration}s`,
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 700, color, letterSpacing: "0.01em", flexShrink: 0 }}>
            {text}
          </span>
          <span aria-hidden style={{ fontSize: 12.5, fontWeight: 700, color, letterSpacing: "0.01em", flexShrink: 0 }}>
            {text}
          </span>
        </div>
      ) : (
        <span style={{ fontSize: 12.5, fontWeight: 700, color, letterSpacing: "0.01em", whiteSpace: "nowrap" }}>
          {text}
        </span>
      )}
    </div>
  );
}

/** 三条杠播放动效（错峰起伏），一眼看出正在播放音乐 */
export function MusicBars({ color }: { color: string }) {
  return (
    <div
      className="island-music-bars"
      aria-hidden
      style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 14, color, flexShrink: 0 }}
    >
      <span style={{ height: 10 }} />
      <span style={{ height: 14 }} />
      <span style={{ height: 8 }} />
    </div>
  );
}

/** 已播秒数/总秒数：严格 X/X 纯数字格式，未知时长显示 0/0 */
export function formatMusicSeconds(currentTime: number, duration: number): string {
  const total = Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : 0;
  const rawCur = Number.isFinite(currentTime) && currentTime > 0 ? Math.floor(currentTime) : 0;
  const cur = total > 0 ? Math.min(rawCur, total) : rawCur;
  return `${cur}/${total}`;
}
