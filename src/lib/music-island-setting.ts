/**
 * 「灵动岛常驻」开关（设置 → 外观最顶部）
 * -----------------------------------------
 * 开启后：用户正在播放候选音乐时，顶部灵动岛常驻显示
 *   · 上方：音乐名 / 文件名（过长时从左到右滚动）
 *   · 下方左：已播秒数/总秒数（X/X）
 *   · 下方右：三条杠播放动效
 * 暂停或停止播放 → 灵动岛收起。
 *
 * 存储：设置.json 键 `island-music-resident`（布尔，默认关），
 * localStorage 只做首帧镜像（与主题色 / 问候语同一套做法）。
 * 轻量外部 store：设置页与灵动岛控制器都通过 useIslandMusicResident() 订阅，
 * 不经过大 Context，避免整页重渲染。
 */
import { useSyncExternalStore } from "react";
import { store } from "@/lib/store";

export const ISLAND_MUSIC_RESIDENT_STORE_KEY = "island-music-resident";

const listeners = new Set<() => void>();
let residentEnabled = false;
let hydrated = false;

function readMirror(): boolean {
  try {
    return localStorage.getItem(ISLAND_MUSIC_RESIDENT_STORE_KEY) === "true";
  } catch {
    return false;
  }
}

// 首帧就用 localStorage 镜像，避免开关先闪一下「关」
residentEnabled = readMirror();

function emit(): void {
  for (const cb of listeners) cb();
}

export function subscribeIslandMusicResident(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getIslandMusicResidentSnapshot(): boolean {
  return residentEnabled;
}

/** 以 store（设置.json）为权威回填一次；只执行一次 */
export async function hydrateIslandMusicResident(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const saved = await store.get<boolean>(ISLAND_MUSIC_RESIDENT_STORE_KEY);
    if (typeof saved === "boolean" && saved !== residentEnabled) {
      residentEnabled = saved;
      try {
        localStorage.setItem(ISLAND_MUSIC_RESIDENT_STORE_KEY, String(saved));
      } catch {
        /* 镜像写失败不影响 store 持久化 */
      }
      emit();
    }
  } catch {
    /* 读失败沿用镜像值 */
  }
}

export function setIslandMusicResident(enabled: boolean): void {
  const next = !!enabled;
  if (next === residentEnabled) return;
  residentEnabled = next;
  hydrated = true;
  try {
    localStorage.setItem(ISLAND_MUSIC_RESIDENT_STORE_KEY, String(next));
  } catch {
    /* 忽略镜像写失败 */
  }
  emit();
  void store
    .set(ISLAND_MUSIC_RESIDENT_STORE_KEY, next)
    .then(() => store.save())
    .catch((e) => console.warn("[灵动岛常驻] 保存设置失败：", e));
}

export function useIslandMusicResident(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(
    subscribeIslandMusicResident,
    getIslandMusicResidentSnapshot,
    getIslandMusicResidentSnapshot
  );
  return [enabled, setIslandMusicResident];
}
