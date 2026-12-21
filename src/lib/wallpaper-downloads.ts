/**
 * 已下载工坊壁纸：下载任务管理器（模块级，离开设置页也不中断）
 * -------------------------------------------------------------
 * 下载是后端后台线程 + 前端轮询进度。把任务状态放在模块级 store 里：
 *   · 用户在设置页点下载后切到首页 / 别的分页，轮询与完成回调照常继续；
 *   · 回到设置页，卡片上的进度 / 失败 / 完成态仍能对上；
 *   · 完成后通过 window 事件 `wallpaper-download-event` 通知
 *     WallpaperDownloadController 写入已下载壁纸列表并弹灵动岛提示。
 * 每个工坊源路径（sourcePath）同时只允许一个任务，避免重复下载。
 */
import { useSyncExternalStore } from "react";
import {
  startWallpaperDownload,
  getWallpaperDownloadProgress,
  cancelWallpaperDownload,
} from "@/lib/native-bridge";

export type WallpaperDownloadPhase = "downloading" | "done" | "error" | "cancelled";

export interface WallpaperDownloadTask {
  state: WallpaperDownloadPhase;
  /** 0-100 */
  percent: number;
  /** converting = HEVC 转码中（无细粒度进度） */
  stage: string;
  jobId: string;
  /** wallpapers/ 里的相对文件名（开始下载时后端已确定） */
  file: string;
  name: string;
  size: number;
  message: string;
  sourcePath: string;
}

export interface WallpaperDownloadEventDetail {
  type: "done" | "error" | "cancelled";
  sourcePath: string;
  name: string;
  file?: string;
  size?: number;
  message?: string;
}

let tasks: Record<string, WallpaperDownloadTask> = {};
const timers = new Map<string, number>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const cb of listeners) cb();
}

function setTask(sourcePath: string, next: WallpaperDownloadTask): void {
  tasks = { ...tasks, [sourcePath]: next };
  emit();
}

function clearTimer(sourcePath: string): void {
  const t = timers.get(sourcePath);
  if (t !== undefined) {
    window.clearTimeout(t);
    timers.delete(sourcePath);
  }
}

function announce(detail: WallpaperDownloadEventDetail): void {
  try {
    window.dispatchEvent(new CustomEvent<WallpaperDownloadEventDetail>("wallpaper-download-event", { detail }));
  } catch {
    /* 忽略 */
  }
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): Record<string, WallpaperDownloadTask> {
  return tasks;
}

/** 订阅所有下载任务状态（key = 工坊源路径） */
export function useWallpaperDownloads(): Record<string, WallpaperDownloadTask> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function pollJob(sourcePath: string, jobId: string, file: string, name: string, size: number): void {
  const tick = async () => {
    const cur = tasks[sourcePath];
    if (!cur || cur.jobId !== jobId) return; // 已被取消 / 替换
    let p;
    try {
      p = await getWallpaperDownloadProgress(jobId);
    } catch (e) {
      clearTimer(sourcePath);
      const msg = `查询下载进度失败：${e instanceof Error ? e.message : String(e)}`;
      setTask(sourcePath, { ...cur, state: "error", message: msg });
      announce({ type: "error", sourcePath, name, message: msg });
      return;
    }
    const still = tasks[sourcePath];
    if (!still || still.jobId !== jobId) return;
    if (p.state === "done") {
      clearTimer(sourcePath);
      const finalFile = p.file || file;
      const finalSize = p.size || size;
      setTask(sourcePath, { ...still, state: "done", percent: 100, file: finalFile, size: finalSize });
      announce({ type: "done", sourcePath, name, file: finalFile, size: finalSize });
      return;
    }
    if (p.state === "cancelled") {
      clearTimer(sourcePath);
      setTask(sourcePath, { ...still, state: "cancelled", percent: 0, message: "已取消下载" });
      announce({ type: "cancelled", sourcePath, name, message: "已取消下载" });
      return;
    }
    if (p.state === "error" || p.state === "missing" || !p.ok) {
      clearTimer(sourcePath);
      const msg = p.message || (p.state === "missing" ? "下载中断（程序可能已重启）" : "下载失败");
      setTask(sourcePath, { ...still, state: "error", message: msg });
      announce({ type: "error", sourcePath, name, message: msg });
      return;
    }
    // copying / converting：更新进度，继续轮询
    setTask(sourcePath, { ...still, percent: p.percent, stage: p.stage || "copying" });
    timers.set(sourcePath, window.setTimeout(() => void tick(), 300));
  };
  void tick();
}

/**
 * 开始下载一张工坊壁纸。失败 / 中断会把状态置为 error（携带中文原因），
 * 调用方（卡片按钮）据此显示「重试」；重试就是再次调用本函数。
 */
export async function beginWallpaperDownload(item: {
  name: string;
  path: string;
  size?: number;
}): Promise<void> {
  const sourcePath = item.path;
  if (!sourcePath) return;
  const cur = tasks[sourcePath];
  if (cur && cur.state === "downloading") return;
  const base = {
    state: "downloading" as const,
    percent: 0,
    stage: "copying",
    jobId: "",
    file: "",
    name: item.name,
    size: item.size || 0,
    message: "",
    sourcePath,
  };
  setTask(sourcePath, base);
  let res;
  try {
    res = await startWallpaperDownload(item.path, item.name);
  } catch (e) {
    const msg = `无法开始下载：${e instanceof Error ? e.message : String(e)}`;
    setTask(sourcePath, { ...base, state: "error", message: msg });
    announce({ type: "error", sourcePath, name: item.name, message: msg });
    return;
  }
  if (!res.ok) {
    const msg = res.message || "下载失败";
    setTask(sourcePath, { ...base, state: "error", message: msg });
    announce({ type: "error", sourcePath, name: item.name, message: msg });
    return;
  }
  if (res.reused) {
    const finalFile = res.file;
    const finalSize = res.size || item.size || 0;
    setTask(sourcePath, { ...base, state: "done", percent: 100, file: finalFile, size: finalSize });
    announce({ type: "done", sourcePath, name: item.name, file: finalFile, size: finalSize });
    return;
  }
  const task: WallpaperDownloadTask = {
    ...base,
    jobId: res.job_id,
    file: res.file,
    size: res.size || item.size || 0,
  };
  setTask(sourcePath, task);
  pollJob(sourcePath, res.job_id, res.file, item.name, task.size);
}

/** 取消下载：后端在下一个分块前中止并清理 .part，随后状态变 cancelled */
export async function cancelWallpaperDownloadTask(sourcePath: string): Promise<void> {
  const cur = tasks[sourcePath];
  if (!cur || cur.state !== "downloading") return;
  if (cur.jobId) {
    try {
      await cancelWallpaperDownload(cur.jobId);
    } catch {
      /* 忽略：轮询会给出最终状态 */
    }
    clearTimer(sourcePath);
    pollJob(sourcePath, cur.jobId, cur.file, cur.name, cur.size);
  }
}
