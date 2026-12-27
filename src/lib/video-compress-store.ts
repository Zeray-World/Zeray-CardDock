/**
 * 背景视频压缩 · 模块级任务状态 store
 * ==================================
 *
 * 为什么必须放在模块级，而不是 OptimizationPage 组件里：
 *
 *   设置页切换子菜单（优化 → 通用/外观）时会**卸载** OptimizationPage。
 *   旧实现把 jobId、轮询定时器、队列都放在组件 ref/state 里，卸载只 stopPoll()：
 *     · 压缩前已广播 bg-video-release 卸载了常驻 <video>，而 bg-video-restore
 *       在 finishJob 里、且卸载后不再执行 → 动态背景永久灰/黑屏；
 *     · 「压缩全部」后续队列不再跑，任务也失去取消入口；
 *     · 重挂载后 activeJobRef 为 null，再点压缩只报「已有压缩任务在进行」。
 *
 *   现在轮询、队列、jobId、取消和终态恢复都放在这里：页面卸载不影响任务推进，
 *   重挂载通过 useSyncExternalStore 直接恢复实时进度与取消按钮；任何终态
 *   （done / cancelled / error / missing）都无条件广播 bg-video-restore。
 */
import { useSyncExternalStore } from "react";
import { makeToast } from "@/components/ui/dynamic-island";
import {
  scanCompressibleVideos,
  startVideoCompress,
  getVideoCompressProgress,
  cancelVideoCompress,
  type CompressibleVideoItem,
} from "@/lib/native-bridge";

export type CompressItemUiStatus = {
  state: "idle" | "working" | "done" | "error";
  percent: number;
  message: string;
  oldSize?: number;
  newSize?: number;
};

export interface VideoCompressSnapshot {
  statusMap: Record<string, CompressItemUiStatus>;
  activeId: string | null;
  /** 每次任务收尾递增一次，供挂载中的页面刷新视频列表大小等信息 */
  listRefreshTick: number;
}

const toast = makeToast("settings");

let statusMap: Record<string, CompressItemUiStatus> = {};
let activeId: string | null = null;
let listRefreshTick = 0;
let snapshot: VideoCompressSnapshot = { statusMap, activeId, listRefreshTick };
const listeners = new Set<() => void>();

let pollTimer: number | null = null;
let activeJob: { jobId: string; item: CompressibleVideoItem } | null = null;
let starting = false;
let startingItem: CompressibleVideoItem | null = null;
let cancelRequested = false;
let queue: string[] = [];
let itemsCache: CompressibleVideoItem[] = [];
let fpsValue = 30;

let lastActivityFlag = false;

function emit(): void {
  snapshot = { statusMap: { ...statusMap }, activeId, listRefreshTick };
  const busy = !!(activeJob || startingItem || starting || queue.length > 0);
  if (busy !== lastActivityFlag) {
    lastActivityFlag = busy;
    try {
      window.dispatchEvent(new CustomEvent("bg-video-compress-active", { detail: { active: busy } }));
    } catch {
      /* 忽略 */
    }
  }
  for (const cb of listeners) cb();
}

function patchStatus(id: string, patch: Partial<CompressItemUiStatus>): void {
  statusMap = {
    ...statusMap,
    [id]: { state: "idle", percent: 0, message: "", ...(statusMap[id] || {}), ...patch },
  };
  emit();
}

function stopPoll(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 MB";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** 同步模块内缓存的可压缩列表（页面 scan 结果 / 任务结束后自动重扫都会更新） */
export function setVideoCompressItems(items: CompressibleVideoItem[]): void {
  itemsCache = items;
}

export function setVideoCompressFps(fps: number): void {
  fpsValue = fps;
}

function runNextInQueue(): void {
  if(queue.length&&document.body.classList.contains('studio-quiet')){window.setTimeout(runNextInQueue,1800);return}
  if (activeJob || starting) return;
  const nextId = queue.shift();
  if (!nextId) return;
  const item = itemsCache.find((it) => it.id === nextId);
  if (!item || !item.compressible) {
    runNextInQueue();
    return;
  }
  void runItemInternal(item);
}

/** 任务收尾：任何终态都恢复背景播放、刷新缓存列表；队列有剩余继续下一个 */
async function finishJob(): Promise<void> {
  stopPoll();
  activeJob = null;
  try {
    window.dispatchEvent(new CustomEvent("bg-video-restore"));
  } catch {
    /* 忽略 */
  }
  listRefreshTick++;
  emit();
  try {
    const r = await scanCompressibleVideos();
    if (r.ok) itemsCache = r.items;
  } catch {
    /* 静默重扫失败不影响后续队列 */
  }
  activeId = null;
  emit();
  if (queue.length > 0) {
    window.setTimeout(() => runNextInQueue(), 260);
  }
}

async function pollOnce(): Promise<void> {
  const active = activeJob;
  if (!active) {
    stopPoll();
    return;
  }
  const p = await getVideoCompressProgress(active.jobId);
  // 轮询返回期间任务已被取消流程/新任务替换则丢弃旧响应
  if (!activeJob || activeJob.jobId !== active.jobId) return;
  const id = active.item.id;
  if (p.state === "running") {
    patchStatus(id, { state: "working", percent: p.percent });
    return;
  }
  if (p.state === "done") {
    patchStatus(id, {
      state: "done",
      percent: 100,
      oldSize: p.old_size || active.item.size,
      newSize: p.new_size,
      message: "",
    });
    toast({
      title: "视频压缩完成",
      description: `${p.name || active.item.name}：${formatBytes(p.old_size || active.item.size)} → ${formatBytes(p.new_size)}（1080P / ${p.fps || fpsValue}fps）`,
      status: "success",
      duration: 4200,
      isClosable: true,
    });
    await finishJob();
    return;
  }
  if (p.state === "cancelled") {
    patchStatus(id, { state: "idle", percent: 0, message: "" });
    toast({ title: "已取消压缩", description: active.item.name, status: "info", duration: 2600, isClosable: true });
    queue = [];
    await finishJob();
    return;
  }
  // error / missing：单个失败不卡死后续队列（原逻辑同样继续队列）
  const msg = p.message || (p.state === "missing" ? "压缩任务丢失（程序可能已重启）" : "压缩失败");
  patchStatus(id, { state: "error", percent: 0, message: msg });
  toast({
    title: "视频压缩失败",
    description: `${active.item.name}：${msg}`,
    status: "error",
    duration: 6000,
    isClosable: true,
  });
  await finishJob();
}

function startPolling(): void {
  stopPoll();
  pollTimer = window.setInterval(() => void pollOnce(), 450);
}

async function runItemInternal(item: CompressibleVideoItem): Promise<void> {
  if (activeJob || starting) return;
  if (!item.compressible) {
    toast({ title: "无法压缩", description: item.reason || "该视频不支持压缩", status: "warning", duration: 3200, isClosable: true });
    return;
  }
  starting = true;
  startingItem = item;
  cancelRequested = false;
  patchStatus(item.id, { state: "working", percent: 0, message: "" });
  activeId = item.id;
  emit();
  try {
    // 先让主布局卸载正在播放 / 隐藏缓存着这个视频的 <video>，释放 Windows 文件句柄。
    // 之后绝不因「页面被切走卸载」而中断启动——模块 store 会一直负责到终态恢复背景。
    try {
      window.dispatchEvent(new CustomEvent("bg-video-release", { detail: { key: item.playingKey } }));
    } catch {
      /* 忽略 */
    }
    await new Promise<void>((r) => window.setTimeout(r, 180));
    if (cancelRequested) {
      // 180ms 等待窗口内用户点了取消：后端任务尚未启动，直接恢复界面与背景播放，不启动压缩
      patchStatus(item.id, { state: "idle", percent: 0, message: "" });
      activeId = null;
      listRefreshTick++;
      try {
        window.dispatchEvent(new CustomEvent("bg-video-restore"));
      } catch {
        /* 忽略 */
      }
      emit();
      return;
    }
    const r = await startVideoCompress(item.kind, item.target, fpsValue);
    if (!r.ok) {
      patchStatus(item.id, { state: "error", percent: 0, message: r.message || "无法开始压缩" });
      activeId = null;
      emit();
      toast({
        title: "无法开始压缩",
        description: r.message || "请稍后重试",
        status: "error",
        duration: 4500,
        isClosable: true,
      });
      // 如果是因为后台已有任务在跑（例如外部触发），恢复一次背景以防万一
      try {
        window.dispatchEvent(new CustomEvent("bg-video-restore"));
      } catch {
        /* 忽略 */
      }
      if (queue.length > 0 && !cancelRequested) {
        window.setTimeout(() => runNextInQueue(), 260);
      }
      return;
    }
    activeJob = { jobId: r.job_id, item };
    startPolling();
    if (cancelRequested) {
      // 在 startVideoCompress IPC 往返途中用户点了取消：拿到 job_id 立刻补发取消，交轮询走统一终态收尾
      void cancelVideoCompress(r.job_id).then((cr) => {
        if (!cr.ok) {
          toast({ title: "取消失败", description: cr.message || "无法取消压缩任务", status: "warning", duration: 3000, isClosable: true });
        }
      }).catch(() => {});
    }
  } finally {
    starting = false;
    startingItem = null;
  }
}

export function requestCompressItem(item: CompressibleVideoItem): void {
  void runItemInternal(item);
}

export function requestCompressAll(): void {
  if (activeJob || starting) return;
  const ids = itemsCache
    .filter((it) => it.compressible && statusMap[it.id]?.state !== "done")
    .map((it) => it.id);
  if (ids.length === 0) {
    toast({ title: "没有需要压缩的视频", description: "可压缩项都已处理或列表为空", status: "info", duration: 2600, isClosable: true });
    return;
  }
  queue = ids;
  runNextInQueue();
}

export async function cancelCompressCurrent(): Promise<void> {
  // 无条件先清空剩余队列：无论在启动窗口还是运行中点取消，都不该继续跑「压缩全部」后面的项
  queue = [];
  const active = activeJob;
  if (!active) {
    if (starting) {
      cancelRequested = true;
      toast({
        title: "已取消压缩",
        description: "当前任务正在准备启动，已拦截本次及剩余队列压缩",
        status: "info",
        duration: 2600,
        isClosable: true,
      });
    }
    return;
  }
  const r = await cancelVideoCompress(active.jobId);
  if (!r.ok) {
    toast({ title: "取消失败", description: r.message || "无法取消压缩任务", status: "warning", duration: 3000, isClosable: true });
  }
}

/** 指定背景视频 key（playingKey）是否正被压缩占用，供主布局避免重新挂载它的 <video> */
export function isVideoCompressingKey(key: string | null | undefined): boolean {
  if (!key) return false;
  return activeJob?.item.playingKey === key || startingItem?.playingKey === key;
}

/** 是否有正在执行或排队中的压缩任务（供背景轮播在压缩期间暂停，防止抢占文件句柄） */
export function isAnyVideoCompressing(): boolean {
  return !!activeJob || !!startingItem || starting || queue.length > 0;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): VideoCompressSnapshot {
  return snapshot;
}

export function useVideoCompressSnapshot(): VideoCompressSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
