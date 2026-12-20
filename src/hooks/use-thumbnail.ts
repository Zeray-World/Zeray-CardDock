/**
 * 卡片缩略图懒加载
 * ================
 *
 * 用户要求：图片用缩略图、视频用首帧、dll/txt/md 用系统默认图标
 * （dll 就是资源管理器里那个齿轮）。
 *
 * 为什么必须懒加载
 * ----------------
 * 一张缩略图要 100~770ms（起 COM、让 shell 解码）。一个分页几百张卡，
 * 如果打开页面就全部生成，界面会卡住好几秒 —— 实测单个最长 770ms，
 * 300 张就是两分多钟的后台占用。
 *
 * 所以策略是：
 *   1. 卡片进入视口（IntersectionObserver）才去生成
 *   2. 同一张图全局限并发（默认 4 个），避免把 CPU 和磁盘打满
 *   3. 生成结果在内存里缓存，翻回来不会重复请求
 *   4. 失败不重试（缩略图拿不到就退回首字母色块，不是错误）
 *
 * 与「图标管理 / iconLocked」的关系
 * --------------------------------
 * 优先级从高到低：
 *   1. item.iconLocked && item.icon   —— 用户单独改过这一张，绝不动
 *   2. prefs.iconRules 里按后缀配的   —— 设置里统一指定的
 *   3. 本 hook 生成系统缩略图/图标
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { makeThumbnail } from "@/lib/native-bridge";
import { iconForExt, type IconRule } from "@/lib/launchers";

/** 全局并发限制：同时最多几个缩略图在生成 */
const MAX_CONCURRENT = 4;

/**
 * 全局队列。
 *
 * 用模块级变量而不是 hook state：所有卡片共享同一个并发池，
 * 否则每张卡各自限制并发等于没有限制。
 */
let running = 0;
const waiting: Array<() => void> = [];

function acquire(): Promise<void> {
  if (running < MAX_CONCURRENT) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiting.push(resolve);
  });
}

function release(): void {
  running -= 1;
  const next = waiting.shift();
  if (next) {
    running += 1;
    next();
  }
}

/**
 * 已生成过的缩略图（key = 路径 + 尺寸）。
 *
 * 存的是 url 或空串（空串 = 试过了但拿不到，别反复试）。
 * 模块级缓存，切换分页/重渲染都不会重复请求。
 */
const resultCache = new Map<string, string>();
/** 正在请求中的（key → Promise），避免同一张图被两个卡片同时请求 */
const inflight = new Map<string, Promise<string>>();

/**
 * 清空内存缓存（清理缩略图缓存后调用，否则还会显示旧图）。
 *
 * ⚠️ 光清 Map 不够：已经挂载的卡片把上一次生成的 URL 存在组件自己
 *    useState 里，依赖没变化就不会重跑 effect，<img> 仍指向被删掉的文件
 *    （整片破图，直到刷新或重新挂载）。所以这里递增版本号通知所有
 *    useThumbnail 重新生成。
 */
let memoVersion = 0;
const memoListeners = new Set<() => void>();

export function clearThumbnailMemo(): void {
  resultCache.clear();
  inflight.clear();
  memoVersion += 1;
  for (const listener of memoListeners) listener();
}

function subscribeMemoVersion(listener: () => void): () => void {
  memoListeners.add(listener);
  return () => {
    memoListeners.delete(listener);
  };
}

function getMemoVersion(): number {
  return memoVersion;
}

/**
 * 把「CSS 像素尺寸」换算成「该向系统要多少物理像素」。
 *
 * 为什么需要：卡片上的图标块是 52px（CSS 像素）。如果用户系统缩放是 150%
 * （Win11 笔记本很常见），屏幕上实际是 78 物理像素 —— 给 96px 的图还算够；
 * 但缩放 200% 时需要 104 物理像素，96 的图就会被放大变模糊。
 *
 * 所以按 `devicePixelRatio` 向上取整到 16 的倍数：既保证清晰，
 * 又不会因为 137 这种碎值让缓存文件变成几百种尺寸。
 * 上限 256（再大就没意义了，卡片才 52px）。
 */
function physicalSize(cssSize: number): number {
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const raw = cssSize * dpr;
  const rounded = Math.ceil(raw / 16) * 16;
  return Math.max(32, Math.min(256, rounded));
}

async function fetchThumb(path: string, size: number, forceIcon: boolean): Promise<string> {
  const key = `${path}|${size}|${forceIcon ? "i" : "t"}`;

  const cached = resultCache.get(key);
  if (cached !== undefined) return cached;

  const existing = inflight.get(key);
  if (existing) return existing;

  const version = memoVersion;
  const task = (async () => {
    await acquire();
    try {
      const r = await makeThumbnail(path, size, forceIcon);
      const url = r.ok ? r.url : "";
      // 清理缓存期间发起的旧请求完成后不能再把过期 URL 写回缓存
      if (version === memoVersion) resultCache.set(key, url);
      return url;
    } catch {
      if (version === memoVersion) resultCache.set(key, "");
      return "";
    } finally {
      release();
      // 期间若被 clearThumbnailMemo 清过，inflight 里可能是新请求，不能误删
      if (version === memoVersion) inflight.delete(key);
    }
  })();

  inflight.set(key, task);
  return task;
}

/**
 * 这些扩展名「用系统图标」比「用内容缩略图」更接近资源管理器的观感。
 *
 * ⚠️ 导出它是因为 sync-engine 刷新补图标时必须用**同一套规则**：
 * 不传的话刷新会把 dll/txt 的系统图标换成内容缩略图，用户看到「刷一下图标全变了」。
 */
export const ICON_ONLY_EXTS = new Set([
  ".dll", ".sys", ".ocx", ".cpl", ".drv", ".mui", ".tlb",
  ".txt", ".md", ".markdown", ".log", ".ini", ".cfg", ".conf",
  ".json", ".xml", ".yml", ".yaml", ".toml", ".csv",
  ".bat", ".cmd", ".ps1", ".vbs", ".reg",
  ".lnk", ".url",
]);

function extOf(path: string): string {
  const m = path.toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : "";
}

export interface UseThumbnailOptions {
  /** 卡片实际显示的图标 URL（有值就不用生成） */
  icon?: string;
  /** 卡片指向的路径 */
  path: string;
  /** 是不是目录卡片（目录用内置文件夹图标，不生成缩略图） */
  isDir?: boolean;
  /** 用户单独锁定过图标 */
  iconLocked?: boolean;
  /** 「图标管理」里的后缀规则 */
  iconRules?: IconRule[];
  /** 缩略图尺寸 */
  size?: number;
  /** 是否启用（比如紧凑模式下可以不生成，省性能） */
  enabled?: boolean;
}

export interface UseThumbnailResult {
  /** 最终应该显示成图片的 URL；空串 = 没有图，调用方退回首字母色块 */
  url: string;
  /** 正在生成中（调用方可以显示占位） */
  loading: boolean;
}

/**
 * 卡片缩略图 hook。
 *
 * 用法：拿到 ref 挂到卡片根节点上，hook 会观察它是否进入视口。
 */
export function useThumbnail(
  options: UseThumbnailOptions
): UseThumbnailResult & { ref: React.RefObject<HTMLDivElement | null> } {
  const {
    icon,
    path,
    isDir,
    iconLocked,
    iconRules,
    size = 96,
    enabled = true,
  } = options;

  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  /** 缩略图缓存被整体清理时递增，驱动已挂载的卡片重新生成 */
  const memoVersion = useSyncExternalStore(
    subscribeMemoVersion,
    getMemoVersion,
    getMemoVersion
  );

  // ① 已经有大图标（用户选的 / exe 抽的 / 之前生成的）→ 直接用
  const explicit = icon?.trim() ? icon : "";

  // ② 「图标管理」按后缀配的图标 → 优先级低于卡片自己的图标
  const ruled = !explicit && !isDir && iconRules?.length
    ? iconForExt(iconRules, path) ?? ""
    : "";

  // ③ 用户锁定的图标：explicit 已经有了，这里额外保证不会再被缩略图覆盖
  const locked = iconLocked === true && !!explicit;

  useEffect(() => {
    // 这三种情况不需要生成缩略图
    if (explicit || ruled || locked || isDir || !path) {
      setUrl("");
      setLoading(false);
      return;
    }
    if (!enabled) return;

    // 重新生成前先清掉旧 URL，避免继续指向已被清理的文件
    setUrl("");
    let cancelled = false;
    const node = ref.current;

    const start = () => {
      if (cancelled) return;
      setLoading(true);
      const forceIcon = ICON_ONLY_EXTS.has(extOf(path));
      // 按 DPI 换算成物理像素再请求，避免高缩放下缩略图被放大变模糊
      void fetchThumb(path, physicalSize(size), forceIcon).then((u) => {
        if (cancelled) return;
        setUrl(u);
        setLoading(false);
      });
    };

    // 没有 IntersectionObserver（极老环境）：直接生成，别让卡片没图
    if (typeof IntersectionObserver === "undefined" || !node) {
      start();
      return () => {
        cancelled = true;
      };
    }

    // 已经在视口里就直接开始（避免等一次回调）
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            start();
            io.disconnect();
            break;
          }
        }
      },
      // 提前 200px 预生成：滚到的时候图已经好了，不会看到一片空
      { rootMargin: "200px" }
    );
    io.observe(node);

    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [explicit, ruled, locked, isDir, path, size, enabled, memoVersion]);

  // 最终 URL：卡片自己的图标 > 后缀规则 > 生成的缩略图
  const finalUrl = explicit || ruled || url;

  return { ref, url: finalUrl, loading: loading && !finalUrl };
}
