// 从 src/components/ui/dynamic-island.tsx 拆分：灵动岛图标、形态尺寸与宿主渲染组件
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion, useAnimationControls } from "framer-motion";
import { useColorModeValue } from "@chakra-ui/react";
import { useThemeColor } from "@/contexts/theme-color-context";
import { useBackground } from "@/contexts/background-context";
import { useLiquidGlassRefraction, ISLAND_FILTER_ID } from "@/components/special/liquid-glass-svg-filter";
import {
  Zap,
  MemoryStick,
  Globe,
  Cpu,
  Layers,
  HardDrive,
  AudioWaveform,
  Gamepad2,
  Rocket,
  Sparkles,
  ShieldCheck,
  Crosshair,
  Mouse,
  SlidersHorizontal,
  Wrench,
  Monitor,
  Download,
  Bluetooth,
  Image,
  Search,
  FileText,
  LayoutGrid,
  PanelsTopLeft,
  Gauge,
  Settings,
} from "lucide-react";
import { IconKey, IslandItem, IslandStatus, close, extend, getSnapshot, hold, revision, shortenMessage, subscribe } from "./island-store";
import { MUSIC_HEIGHT, MUSIC_WIDTH, MusicBars, MusicMarquee, formatMusicSeconds } from "./island-music";

/* ------------------------------------------------------------------ */
/* 状态图标：自绘 SVG（渐变 + 发光），info/loading 复用品牌主题色        */
/* ------------------------------------------------------------------ */
export function StatusIcon({
  status,
  iconKey,
  primaryColor,
  size = 22,
}: {
  status: IslandStatus;
  iconKey?: IconKey;
  primaryColor: string;
  size?: number;
}) {
  const gid = useId().replace(/:/g, "");
  const palette: Record<IslandStatus, { from: string; to: string }> = {
    success: { from: "#34d399", to: "#10b981" },
    error: { from: "#f87171", to: "#ef4444" },
    warning: { from: "#fbbf24", to: "#f59e0b" },
    info: { from: primaryColor, to: primaryColor },
    loading: { from: primaryColor, to: primaryColor },
    blue: { from: "#3b82f6", to: "#22d3ee" },
  };
  const p = palette[status];
  const glowColor = status === "info" || status === "loading" ? `${primaryColor}55` : `${p.to}55`;

  return (
    <div
      style={{
        position: "relative",
        width: size,
        height: size,
        borderRadius: 999,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: `0 0 14px 0 ${glowColor}, inset 0 1px 0 rgba(255,255,255,0.35)`,
      }}
    >
      <svg width={size} height={size} viewBox="0 0 36 36">
        <defs>
          <linearGradient id={`ig-${gid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={p.from} stopOpacity="0.8" />
            <stop offset="100%" stopColor={p.to} stopOpacity="1" />
          </linearGradient>
        </defs>
        <circle cx="18" cy="18" r="18" fill={`url(#ig-${gid})`} />
        {!iconKey && <StatusSymbol status={status} />}
      </svg>
      {iconKey && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <SemanticIcon iconKey={iconKey} />
        </div>
      )}
      {status === "loading" && (
        <motion.svg
          width={size * 0.55}
          height={size * 0.55}
          viewBox="0 0 24 24"
          style={{ position: "absolute", inset: 0, margin: "auto" }}
          animate={{ rotate: 360 }}
          transition={{ repeat: Infinity, duration: 0.9, ease: "linear" }}
        >
          <circle cx="12" cy="12" r="9" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="2.6" />
          <path
            d="M12 3a9 9 0 0 1 8.4 5.2"
            fill="none"
            stroke="#fff"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </motion.svg>
      )}
    </div>
  );
}

export function StatusSymbol({ status }: { status: IslandStatus }) {
  if (status === "success")
    return <path d="M12.2 18.2 16.3 22.4 23.6 14.6" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />;
  if (status === "error")
    return <g><path d="M18 12.2v7.6" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" /><circle cx="18" cy="22.6" r="1.4" fill="#fff" /></g>;
  if (status === "warning")
    return <g><path d="M18 10.4 25.6 22.6H10.4Z" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" /><path d="M18 15.2v4.2" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /><circle cx="18" cy="21.8" r="1.3" fill="#fff" /></g>;
  if (status === "info")
    return <g><circle cx="18" cy="13.2" r="1.4" fill="#fff" /><path d="M17.1 17.4h1.8v5.4h-1.8z" fill="#fff" /></g>;
  if (status === "blue")
    return <g><circle cx="18" cy="13.2" r="1.4" fill="#fff" /><path d="M17.1 17.4h1.8v5.4h-1.8z" fill="#fff" /></g>;
  return null;
}

export function SemanticIcon({ iconKey }: { iconKey: IconKey }) {
  const p = { size: 15, strokeWidth: 2.4, color: "#fff" as const, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (iconKey) {
    case "power":     return <Zap {...p} />;
    case "memory":    return <MemoryStick {...p} />;
    case "network":   return <Globe {...p} />;
    case "cpu":       return <Cpu {...p} />;
    case "layers":    return <Layers {...p} />;
    case "disk":      return <HardDrive {...p} />;
    case "audio":     return <AudioWaveform {...p} />;
    case "gamepad":   return <Gamepad2 {...p} />;
    case "rocket":    return <Rocket {...p} />;
    case "sparkles":  return <Sparkles {...p} />;
    case "shield":    return <ShieldCheck {...p} />;
    case "target":    return <Crosshair {...p} />;
    case "mouse":     return <Mouse {...p} />;
    case "gpu":       return <Cpu {...p} />;
    case "filter":    return <SlidersHorizontal {...p} />;
    case "wrench":    return <Wrench {...p} />;
    case "monitor":   return <Monitor {...p} />;
    case "download":  return <Download {...p} />;
    case "bluetooth": return <Bluetooth {...p} />;
    case "image":     return <Image {...p} />;
    case "search":    return <Search {...p} />;
    case "file":      return <FileText {...p} />;
    case "layout":    return <LayoutGrid {...p} />;
    case "panels":    return <PanelsTopLeft {...p} />;
    case "gauge":     return <Gauge {...p} />;
    case "settings":  return <Settings {...p} />;
    default: return null;
  }
}

/* ------------------------------------------------------------------ */
/* Host：单个灵动岛，置于顶部标题栏拖拽区内。                           */
/* 动画：淡化出圆形 → 向两侧扩散成胶囊 → 缩回圆形 → 淡出；             */
/*       多条触发时先缩成圆形、换内容、再扩散成胶囊。                    */
/* 交互：悬停时横向扩散成更大的圆角长矩形，显示完整详细文案，          */
/*       移开后直接收起为小胶囊（不经过圆形），悬停期间暂停自动关闭。    */
/*       展开态点击收起为小胶囊，折叠态点击关闭。                        */
/* ------------------------------------------------------------------ */
export const EXPANDED_WIDTH = 320;

export const COLLAPSED_HEIGHT = 30;

/** 岛体外层容器 id（自动化测试与调试定位用） */
export const ISLAND_HOST_DOM_ID = "nexbox-dynamic-island-host";

export function DynamicIslandHost() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const { item, revision } = snapshot;
  const { config } = useThemeColor();
  const primaryColor = config.primaryColor;
  const { glassStyle, liquidGlassEnabled, islandLiquidGlassEnabled, islandGlassMode } = useBackground();
  const { svgSupported } = useLiquidGlassRefraction();
  const controls = useAnimationControls();
  const [displayed, setDisplayed] = useState<IslandItem | null>(null);
  const [textVisible, setTextVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [expandedTextVisible, setExpandedTextVisible] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);
  const [textOverflowing, setTextOverflowing] = useState(false);

  const itemRef = useRef<IslandItem | null>(item);
  const visibleRef = useRef(false);
  const expandedRef = useRef(false);
  const lastRevisionRef = useRef(revision);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const islandRef = useRef<HTMLDivElement | null>(null);
  // dismiss 动画排队/进行中标记：期间收到新内容时改走「dismiss 完成后整体重新出现」，
  // 否则 effect 三分支全不命中（visibleRef 仍 true、revision 未变）→ dismiss 跑完后岛永久消失
  const dismissQueuedRef = useRef(false);
  // 切歌动画代次：连续快速点上一首/下一首时，让排队中的旧切歌动画在中途立刻让位给最新一次
  const musicSwitchEpochRef = useRef(0);

  useEffect(() => {
    itemRef.current = item;
  }, [item]);


  // 静默实时更新（如下载进度）：同 id 时同步 displayed 内容，不触发动画。
  // 音乐岛切歌时先不换 displayed：等收回小圆点后再换上 NEW 歌名并整体展开，
  // 否则新歌名会在收缩前闪现一下。
  useEffect(() => {
    if (!item || displayed?.id !== item.id) return;
    if (item.music && displayed.music && item.music.title !== displayed.music.title) return;
    setDisplayed(item);
  }, [item, displayed?.id, displayed?.music]);

  // 文字显示不全时用右端淡出代替省略号：实时测量是否溢出。
  // 带回差：进入阈值 +2px、退出阈值 0px，宽度临界时 maskImage 不再反复翻转闪烁
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const check = () =>
      setTextOverflowing((prev) =>
        prev ? el.scrollWidth > el.clientWidth : el.scrollWidth > el.clientWidth + 2
      );
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [displayed, textVisible, expanded]);

  const run = useCallback((fn: () => Promise<void>) => {
    // 闪烁排查日志（仅 dev 构建）：悬停应恰好 1× playExpand + 1× playCollapse，
    // 自动关闭应恰好 1× playDismiss 且其后无多余 appear/replace；验证完成后可移除
    if (import.meta.env.DEV) {
      const w = window as unknown as { __island?: { counts: Record<string, number> } };
      w.__island = w.__island || { counts: {} };
      const name = fn.name || "anonymous";
      w.__island.counts[name] = (w.__island.counts[name] || 0) + 1;
      console.debug(`[island] run: ${name}`);
    }
    chainRef.current = chainRef.current.then(fn).catch(() => {});
  }, []);

  const playAppear = useCallback(async () => {
    if (visibleRef.current) return;
    const next = itemRef.current;
    if (!next) return;
    visibleRef.current = true;
    expandedRef.current = false;
    setExpanded(false);
    setExpandedTextVisible(false);
    setDisplayed(next);
    setTextVisible(false);
    // 1. 淡化出圆形（图标已直接显示在圆形上）
    await controls.start({ opacity: 1, width: 30, height: COLLAPSED_HEIGHT });
    if (!visibleRef.current || !itemRef.current) return;
    // 2. 文字浮现，向两侧扩散成胶囊；音乐常驻岛用固定尺寸（滚动歌名 / 时间 / 三条杠）
    setTextVisible(true);
    if (itemRef.current?.music) {
      await controls.start({ width: MUSIC_WIDTH, height: MUSIC_HEIGHT });
      return;
    }
    await controls.start({ width: "auto" });
  }, [controls]);

  const playReplace = useCallback(async () => {
    const next = itemRef.current;
    if (!next) return;
    // 展开中收到新提示：直接换内容，保持展开状态
    if (expandedRef.current) {
      setDisplayed(next);
      return;
    }
    // 1. 缩成圆形（隐藏文字，图标保留在圆形上；音乐常驻岛高度也一并收回 30）
    setTextVisible(false);
    await controls.start({ width: 30, height: COLLAPSED_HEIGHT });
    if (!visibleRef.current || !itemRef.current) return;
    // 2. 换上新内容，再扩散成胶囊
    setDisplayed(next);
    setTextVisible(true);
    if (next.music) {
      await controls.start({ width: MUSIC_WIDTH, height: MUSIC_HEIGHT });
      return;
    }
    // 从音乐常驻岛切回普通提示时高度要收回 30，否则残留 58 的高胶囊
    await controls.start({ width: "auto", height: COLLAPSED_HEIGHT });
  }, [controls]);

  /**
   * 音乐岛切歌专用动画：
   *   1. 像暂停一样收回成 30px 小圆点（文字先淡出，旧歌名保留到这一步）；
   *   2. 小圆点淡到快消失（opacity 0.12，不真的消失）；
   *   3. 就在快消失的瞬间换成新歌名 / 新进度，按 playAppear 的完整展开动画重新展开。
   * 用 epoch 让连续点上一首/下一首时旧动画快速让位，不积压。
   */
  const playMusicSwitch = useCallback(async (epoch: number) => {
    const stale = () => epoch !== musicSwitchEpochRef.current || !visibleRef.current || !itemRef.current?.music;
    if (stale()) return;
    expandedRef.current = false;
    setExpanded(false);
    setExpandedTextVisible(false);
    setTextVisible(false);
    // 1. 收回小圆点与淡到快消失合成同一段动画：收缩过程中一边变淡，
    //    不在小圆点形态上停留等待（之前先收成点再淡出会看起来顿一下）。
    await controls.start(
      { width: 30, height: COLLAPSED_HEIGHT, opacity: 0.12, scale: 0.86 },
      { duration: 0.34, ease: [0.4, 0, 0.2, 1] }
    );
    if (stale()) return;
    // 2. 刚到最淡的一瞬间立刻换上新歌名 / 进度，回亮与展开同时进行，
    //    从前后两段直接相接，中间没有停顿。
    const next = itemRef.current;
    if (!next || !next.music) return;
    setDisplayed(next);
    setTextVisible(true);
    await controls.start(
      {
        opacity: 1,
        scale: 1,
        width: MUSIC_WIDTH,
        height: MUSIC_HEIGHT,
      },
      { duration: 0.5, ease: [0.28, 0.28, 0.32, 1] }
    );
  }, [controls]);

  const playDismiss = useCallback(async () => {
    // 1. 缩成圆形（图标保留在圆形上；音乐常驻岛同时收回高度）
    expandedRef.current = false;
    setExpanded(false);
    setExpandedTextVisible(false);
    setTextVisible(false);
    await controls.start({ width: 30, height: COLLAPSED_HEIGHT });
    // 2. 淡出
    await controls.start({ opacity: 0 });
    visibleRef.current = false;
    setDisplayed(null);
  }, [controls]);

  const playExpand = useCallback(async () => {
    const next = itemRef.current;
    if (!next || expandedRef.current) return;

    expandedRef.current = true;
    setExpanded(true);
    // 横向扩散成圆角长矩形（折叠短文案保持可见，稍后交叉淡出）
    // 持久更新岛为单行长条（30px 高）；普通提示按内容行数决定高度
    const expandHeight =
      next.persistent ? COLLAPSED_HEIGHT : next.description ? 62 : 34;
    await controls.start({
      width: EXPANDED_WIDTH,
      height: expandHeight,
    });
    if (!expandedRef.current) return;
    // 详细内容淡入，短文案淡出
    setExpandedTextVisible(true);
    setTextVisible(false);
  }, [controls]);

  const playCollapse = useCallback(async () => {
    if (!expandedRef.current) return;

    expandedRef.current = false;
    // 1. 详情淡出（折叠短文案暂不显示，避免缩小过程中文字移动）
    setExpandedTextVisible(false);
    // 2. 切换回折叠内容（外层宽度仍为展开宽，overflow:hidden 使内层切换不产生可见跳变）
    setExpanded(false);
    // 3. 等一帧让折叠布局提交，避免「auto」测量到展开内容宽度的歧义
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    if (expandedRef.current) return; // 若期间被重新展开则中止
    // 4. 直接收缩回小灵动岛（胶囊），不再经过圆形
    await controls.start({ width: "auto", height: COLLAPSED_HEIGHT });
    // 5. 收缩完成后，短文案淡化浮现（纯透明度变化，无位置移动）
    setTextVisible(true);
  }, [controls]);

  const handleMouseEnter = useCallback(() => {
    const cur = itemRef.current;
    // 音乐常驻岛：固定形态，不响应悬停展开
    if (!cur || cur.music) return;
    const id = cur.id;
    if (!visibleRef.current || !id || expandedRef.current) return;
    run(playExpand);
    hold(id); // 悬停期间不自动关闭
  }, [run, playExpand]);

  const handleMouseLeave = useCallback(() => {
    if (itemRef.current?.music) return;
    const id = itemRef.current?.id;
    if (!visibleRef.current || !id) return;
    if (expandedRef.current) run(playCollapse);
    // 无论是否已展开都必须恢复计时：playExpand 是排进动画队列异步执行的，
    // 光标进→出很快时 expandedRef 仍为 false，旧逻辑会只 hold 不 extend，导致永不自动关闭
    extend(id);
  }, [run, playCollapse]);

  // 兜底：展开期间监听全局鼠标移动，光标确实离开灵动岛区域（含一定边距）则自动收起。
  // 解决个别情况下 onMouseLeave/onPointerLeave 未触发导致「移走光标仍保持展开」。
  const pendingLeaveRef = useRef(false);
  useEffect(() => {
    if (!expanded) return;
    const onMove = (e: MouseEvent) => {
      if (!expandedRef.current) return;
      const el = islandRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const m = 24; // 容错边距，避免在边缘来回时误收
      const out =
        e.clientX < r.left - m ||
        e.clientX > r.right + m ||
        e.clientY < r.top - m ||
        e.clientY > r.bottom + m;
      if (out && !pendingLeaveRef.current) {
        pendingLeaveRef.current = true;
        requestAnimationFrame(() => {
          pendingLeaveRef.current = false;
          handleMouseLeave();
        });
      }
    };
    window.addEventListener("mousemove", onMove);
    return () => window.removeEventListener("mousemove", onMove);
  }, [expanded, handleMouseLeave]);

  // 点击：有自定义 onClick 直接触发（如完成态重启安装）；
  // 展开态收起为小灵动岛；持久岛折叠态点击展开（查看版本+进度）；普通提示折叠态点击关闭
  const handleClick = useCallback(() => {
    const it = itemRef.current;
    const id = it?.id;
    if (!it || !id) return;
    // 音乐常驻岛：点击不关闭、不展开（只由暂停/停止/开关控制收起）
    if (it.music) return;
    if (it.onClick) {
      it.onClick();
      return;
    }
    if (expandedRef.current) {
      run(playCollapse);
      extend(id); // 收起后恢复自动关闭计时
    } else if (it.persistent) {
      run(playExpand);
      hold(id); // 持久岛无自动关闭，hold 无副作用
    } else {
      close(id);
    }
  }, [run, playCollapse, playExpand]);

  useEffect(() => {
    if (item) {
      if (dismissQueuedRef.current) {
        // dismiss 已排队/进行中：新内容等 dismiss 跑完后整体重新出现。
        // 必须走 playAppear（自带 opacity 0→1），playReplace 只动 width 会得到「隐形岛」
        run(playAppear);
      } else if (!visibleRef.current) {
        run(playAppear);
      } else if (revision !== lastRevisionRef.current) {
        if (itemRef.current?.music) {
          // 切歌：先收回小圆点，快消失前完整展开（连续点击用 epoch 丢弃旧动画）
          const epoch = ++musicSwitchEpochRef.current;
          run(() => playMusicSwitch(epoch));
        } else {
          run(playReplace);
        }
      }
      lastRevisionRef.current = revision;
    } else if (visibleRef.current) {
      dismissQueuedRef.current = true;
      run(async () => {
        try {
          await playDismiss();
        } finally {
          dismissQueuedRef.current = false;
        }
      });
    }
  }, [item, revision, run, playAppear, playReplace, playMusicSwitch, playDismiss]);

  // 灵动岛皮肤：
  //  · 普通提示：总开关 + 灵动岛子开关同时打开才启用玻璃（保留设置项语义）
  //  · 音乐常驻岛：始终跟随全局主题样式（液态玻璃 / 毛玻璃 / 关闭 + 深浅），
  //    不再出现全局主题是液态玻璃、音乐岛却是一块死黑胶囊的情况。
  const musicFollowsTheme = !!displayed?.music;
  const islandGlassOn = liquidGlassEnabled && (islandLiquidGlassEnabled || musicFollowsTheme);
  // 真实液态玻璃：SVG 位移折射，环境不支持或全局主题不是液态玻璃时自动退化成毛玻璃
  const islandGlassReal =
    islandGlassOn && glassStyle === "liquid" && islandGlassMode === "real" && svgSupported;
  // 毛玻璃：纯模糊磨砂，不吃 SVG 滤镜
  const islandGlassFrosted = islandGlassOn && !islandGlassReal;
  // 非玻璃模式去掉 blur 后把透明度从 0.9/0.88 提到 0.96/0.95，补偿原本的通透感
  const pillBg = useColorModeValue("rgba(255,255,255,0.96)", "rgba(20,20,20,0.95)");
  const glassBg = useColorModeValue("rgba(255,255,255,0.10)", "rgba(12,12,12,0.22)");
  // 音乐常驻岛要保证歌名/时间可读：液态玻璃底色比普通提示稍实一些，并带主题玻璃高光
  const musicGlassBg = useColorModeValue("rgba(255,255,255,0.42)", "rgba(15,17,24,0.56)");
  const musicGlassSheen = useColorModeValue(
    "linear-gradient(160deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.10) 44%, rgba(255,255,255,0) 68%)",
    "linear-gradient(160deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.04) 44%, rgba(255,255,255,0) 68%)"
  );
  // 真实液态玻璃：SVG 位移折射 + 轻模糊 + 提饱和；折射强度/边缘带在 liquid-glass-svg-filter.tsx 顶部可调
  const glassBackdrop = `url(#${ISLAND_FILTER_ID}) blur(2px) saturate(1.35)`;
  // 毛玻璃：比真实液态玻璃更不透明 + 轻模糊，靠磨砂质感而不是折射。
  // 胶囊只有 30px 高，模糊给大了会糊成一团，10px 是「看得出磨砂但还能辨认内容」的量
  const frostBg = useColorModeValue("rgba(255,255,255,0.52)", "rgba(24,24,26,0.55)");
  const frostBackdrop = "blur(10px) saturate(1.4)";
  // 非玻璃模式不挂任何 backdrop-filter：blur(20px) 挂在每帧改 width/height 的岛体上
  // 会强制每帧重新采样模糊整层重绘，且 WebView2 透明窗口上 blur 是已知闪烁源
  // （悬停文字闪、关闭后圆圈回闪的直接元凶），去掉后由 pillBg 提高不透明度补偿通透感
  const islandBg = islandGlassReal
    ? musicFollowsTheme && displayed?.music
      ? musicGlassBg
      : glassBg
    : islandGlassFrosted
      ? frostBg
      : pillBg;
  const islandSheen =
    musicFollowsTheme && islandGlassReal && displayed?.music ? musicGlassSheen : undefined;
  const islandBackdrop = islandGlassReal
    ? glassBackdrop
    : islandGlassFrosted
      ? frostBackdrop
      : undefined;
  const islandGlassClass = islandGlassReal
    ? "real-liquid-glass"
    : islandGlassFrosted
      ? "island-frosted-glass"
      : undefined;
  const pillBorder = useColorModeValue("rgba(0,0,0,0.08)", "rgba(255,255,255,0.12)");
  const titleColor = useColorModeValue("#1a1a1a", "#ffffff");
  const descColor = useColorModeValue("rgba(0,0,0,0.62)", "rgba(255,255,255,0.66)");
  const barTrack = useColorModeValue("rgba(0,0,0,0.08)", "rgba(255,255,255,0.14)");

  // 折叠：普通提示只显示精简短文案；添加/导入进度岛折叠时也直接露出百分比与当前文件名（或失败原因）
  const progressVal = displayed?.progress;
  const collapsedText = !displayed
    ? ""
    : displayed.persistent && typeof progressVal === "number"
      ? displayed.status === "error"
        ? (displayed.description || "操作失败").slice(0, 24)
        : progressVal >= 100 && displayed.description === "完成"
          ? "已完成 100%"
          : `${Math.round(progressVal)}%${displayed.description ? ` · ${displayed.description}` : ""}`
      : shortenMessage(displayed.title || displayed.description || "");
  const detailTitle = displayed?.title || displayed?.description || "";
  const detailDesc =
    displayed?.title && displayed?.description ? displayed.description : undefined;
  // 音乐常驻岛：固定两行布局（滚动歌名 / 时间 + 三条杠），不走普通提示的折叠+悬停展开
  const isMusicItem = !!displayed?.music;

  return (
    <div
      id={ISLAND_HOST_DOM_ID}
      style={{
        position: "fixed",
        top: 4,
        left: "50%",
        transform: "translateX(-50%)",
        // 默认 1001（普通提示在弹窗下面）；批量复制时传 elevated 抬到 Modal 之上
        zIndex: displayed?.elevated ? 1600 : 1001,
        display: "flex",
        alignItems: "center",
        pointerEvents: "none",
        visibility: "visible",
      }}
    >
      <motion.div
        ref={islandRef}
        animate={controls}
        initial={{ opacity: 0, width: 30, height: COLLAPSED_HEIGHT }}
        role="status"
        aria-live="polite"
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={islandGlassClass}
        style={{
          borderRadius: isMusicItem ? 26 : expanded ? 20 : 999,
          backgroundColor: islandBg,
          backgroundImage: islandSheen,
          boxShadow:
            isMusicItem && islandGlassOn
              ? `0 8px 22px -12px ${primaryColor}88, inset 0 1px 0 ${islandGlassReal ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.10)"}`
              : undefined,
          border: `1px solid ${pillBorder}`,
          backdropFilter: islandBackdrop,
          WebkitBackdropFilter: islandBackdrop,
          overflow: "hidden",
          cursor: isMusicItem ? "default" : "pointer",
          pointerEvents: displayed ? "auto" : "none",
          display: "flex",
          alignItems: "center",
          position: "relative",
        }}
      >
        <>
        {/* 图标始终显示（圆形阶段即图标），扩散/收缩时文字淡入淡出；音乐常驻岛不用图标 */}
        {!isMusicItem && (
          <div style={{ padding: "0 0 0 4px", flexShrink: 0, display: "flex" }}>
            {displayed?.icon ??
              (displayed && (
                <StatusIcon
                  status={displayed.status}
                  iconKey={displayed.iconKey}
                  primaryColor={primaryColor}
                  size={22}
                />
              ))}
          </div>
        )}
        {/* 音乐常驻岛：上方滚动歌名，下方左 X/X 时间、右三条杠播放动效 */}
        {isMusicItem && displayed?.music && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              padding: "10px 14px 9px 14px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              opacity: textVisible ? 1 : 0,
              transition: "opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1)",
              pointerEvents: "none",
            }}
          >
            <MusicMarquee text={displayed.music.title} color={titleColor} />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: descColor,
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: "0.02em",
                  lineHeight: 1,
                }}
              >
                {formatMusicSeconds(displayed.music.currentTime, displayed.music.duration)}
              </span>
              <MusicBars color={primaryColor} />
            </div>
          </div>
        )}
        {!isMusicItem && (
        <>
        {/* 折叠状态：精简短文案（单行） */}
        <motion.div
          animate={{ opacity: textVisible && !expanded ? 1 : 0 }}
          transition={{ duration: 0.16 }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
            whiteSpace: "nowrap",
            paddingRight: 10,
            width: expanded ? 0 : "auto",
            overflow: "hidden",
          }}
        >
          {/* 中间留空 */}
          <div style={{ flex: 1, minWidth: 12 }} />
          <div
            ref={textRef}
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: titleColor,
              whiteSpace: "nowrap",
              overflow: "hidden",
              maxWidth: 120,
              minWidth: 0,
              // 溢出时右端淡出，而不是显示省略号
              maskImage: textOverflowing
                ? "linear-gradient(to right, #000 88%, transparent 100%)"
                : undefined,
              WebkitMaskImage: textOverflowing
                ? "linear-gradient(to right, #000 88%, transparent 100%)"
                : undefined,
            }}
          >
            {collapsedText}
          </div>
        </motion.div>
          {/* 展开状态：持久更新岛为单行长条（中进度条/标题 + 右版本号）；普通提示为两行标题+描述 */}
          <div
            style={{
              display: "flex",
              minWidth: 0,
              width: expanded ? "auto" : 0,
              overflow: "hidden",
              ...(displayed?.persistent
                ? { flex: expanded ? 1 : 0, alignItems: "center", padding: "0 12px 0 4px" }
                : {
                    flexDirection: "column",
                    justifyContent: "center",
                    // 无描述（如「已切换为默认」单行提示）时文字右对齐，图标在左、文字靠右
                    marginLeft: detailDesc ? undefined : "auto",
                    padding: "5px 12px 5px 4px",
                    gap: 4,
                  }),
            }}
          >
            <motion.div
              animate={{ opacity: expandedTextVisible ? 1 : 0 }}
              transition={{ duration: 0.18 }}
              style={{
                display: "flex",
                minWidth: 0,
                ...(displayed?.persistent
                  ? { flex: 1, alignItems: "center", gap: 10 }
                  : { flexDirection: "column", gap: 4 }),
              }}
            >
              {displayed?.persistent ? (
                <>
                  {/* 单行长条：中间进度条(或标题) + 百分比 + 右侧版本号 */}
                  {displayed.progress !== undefined ? (
                    displayed.progressMode === "text" ? (
                      // 文本进度：不画进度条，中间只显示整体百分比
                      <div
                        style={{
                          flex: 1,
                          textAlign: "center",
                          fontSize: 13,
                          fontWeight: 700,
                          color: titleColor,
                          fontVariantNumeric: "tabular-nums",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {Math.round(displayed.progress)}%
                      </div>
                    ) : (
                      <div
                        style={{
                          flex: 1,
                          height: 7,
                          borderRadius: 999,
                          background: barTrack,
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            height: "100%",
                            borderRadius: 999,
                            background: primaryColor,
                            width: `${Math.max(0, Math.min(100, displayed.progress))}%`,
                            transition: "width 0.2s",
                          }}
                        />
                      </div>
                    )
                  ) : (
                    <div
                      style={{
                        flex: 1,
                        fontSize: 12,
                        fontWeight: 700,
                        color: titleColor,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {detailTitle}
                    </div>
                  )}
                  {displayed.progress !== undefined && displayed.progressMode !== "text" && (
                    <div
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: titleColor,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {Math.round(displayed.progress)}%
                    </div>
                  )}
                  {detailDesc && (
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: descColor,
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        maxWidth: 150,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {detailDesc}
                    </div>
                  )}
                  {displayed.progressMode === "text" && displayed.onCancel && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        displayed.onCancel?.();
                      }}
                      style={{
                        flexShrink: 0,
                        padding: "2px 8px",
                        borderRadius: 999,
                        border: "1px solid rgba(255,255,255,0.28)",
                        background: "rgba(255,255,255,0.10)",
                        color: "#F2F6FF",
                        fontSize: 10.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      取消
                    </button>
                  )}
                </>
              ) : displayed?.progress !== undefined ? (
                <>
                  {/* 标题行：左侧标题 + 右侧版本号 */}
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: titleColor,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                      }}
                    >
                      {detailTitle}
                    </div>
                    {detailDesc && (
                      <div
                        style={{
                          fontSize: 10.5,
                          color: descColor,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                        }}
                      >
                        {detailDesc}
                      </div>
                    )}
                  </div>
                  {/* 进度条行：主题色填充 + 百分比 */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <div
                      style={{
                        flex: 1,
                        height: 6,
                        borderRadius: 999,
                        background: barTrack,
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          borderRadius: 999,
                          background: primaryColor,
                          width: `${Math.max(0, Math.min(100, displayed.progress))}%`,
                          transition: "width 0.2s",
                        }}
                      />
                    </div>
                    <div
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: titleColor,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {Math.round(displayed.progress)}%
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: titleColor,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                    }}
                  >
                    {detailTitle}
                  </div>
                  {detailDesc && (
                    <div
                      style={{
                        fontSize: 10.5,
                        lineHeight: 1.35,
                        color: descColor,
                        maxHeight: 30,
                        overflow: "hidden",
                      }}
                    >
                      {detailDesc}
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </div>
        </>
        )}
        </>
      </motion.div>
    </div>
  );
}
