/**
 * 性能优化项开关（设置 → 优化）
 * ----------------------------
 * 全部为可选项，**默认全部关闭**（即未加入优化页之前程序原本的工作方式）。
 * 持久化键（同时写入 设置.json 与 localStorage 首帧镜像）：
 *   · scroll-smooth-mode      滚动流畅模式（默认 false）
 *   · wallpaper-thumb-lazy    壁纸缩略图懒加载（默认 false）
 *   · optimization-lazy-pages 设置分页按需加载（默认 false）
 * 每个开关即时生效并持久化，重启保留。
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { store } from "@/lib/store";

export type OptimizationFlagKey =
  | "scroll-smooth-mode"
  | "wallpaper-thumb-lazy"
  | "optimization-lazy-pages";

export const OPTIMIZATION_FLAG_KEYS: OptimizationFlagKey[] = [
  "scroll-smooth-mode",
  "wallpaper-thumb-lazy",
  "optimization-lazy-pages",
];

const state: Record<OptimizationFlagKey, boolean> = {
  "scroll-smooth-mode": false,
  "wallpaper-thumb-lazy": false,
  "optimization-lazy-pages": false,
};

const listeners = new Set<() => void>();
/** 用户本次已手动切换过的键：读取 设置.json 的结果返回较慢时不能覆盖用户刚做的选择 */
const touched = new Set<OptimizationFlagKey>();
let hydrateStarted: Promise<void> | null = null;

function emit(): void {
  for (const cb of listeners) cb();
}

function readMirror(key: OptimizationFlagKey): boolean {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function writeMirror(key: OptimizationFlagKey, value: boolean): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* localStorage 不可用时忽略，store 仍会保存 */
  }
}

// 首帧用 localStorage 镜像（新用户/旧版默认都按关闭处理）
for (const key of OPTIMIZATION_FLAG_KEYS) {
  state[key] = readMirror(key);
}

export function subscribeOptimizationSettings(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getOptimizationFlag(key: OptimizationFlagKey): boolean {
  return state[key];
}

/** 从 设置.json（store）读取已保存的开关；只读取一次，读失败沿用镜像 */
export function hydrateOptimizationSettings(): Promise<void> {
  if (hydrateStarted) return hydrateStarted;
  hydrateStarted = (async () => {
    await Promise.all(
      OPTIMIZATION_FLAG_KEYS.map(async (key) => {
        try {
          const saved = await store.get<unknown>(key);
          if (touched.has(key)) return;
          if (typeof saved === "boolean" && saved !== state[key]) {
            state[key] = saved;
            writeMirror(key, saved);
            emit();
          }
        } catch {
          /* 读取失败沿用镜像/默认值 */
        }
      })
    );
  })();
  return hydrateStarted;
}

export function setOptimizationFlag(key: OptimizationFlagKey, value: boolean): void {
  const next = !!value;
  touched.add(key);
  if (state[key] === next) return;
  state[key] = next;
  writeMirror(key, next);
  emit();
  void store
    .set(key, next)
    .then(() => store.save())
    .catch((e) => console.warn(`[优化选项] 保存 ${key} 失败：`, e));
}

/** 订阅单个优化开关：[当前值, 设置函数] */
export function useOptimizationFlag(
  key: OptimizationFlagKey
): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(
    subscribeOptimizationSettings,
    () => state[key],
    () => state[key]
  );
  const setValue = useCallback((v: boolean) => setOptimizationFlag(key, v), [key]);
  useEffect(() => {
    void hydrateOptimizationSettings();
  }, []);
  return [value, setValue];
}
