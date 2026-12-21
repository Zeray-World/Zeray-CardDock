/**
 * 全屏功能 + 最大化提醒（设置 → 外观 → 全屏）
 * ------------------------------------------------------------
 * 默认关闭：普通最大化仍然只到任务栏之上；开启全屏后窗口铺满整块屏幕（含任务栏区域）。
 * 说明：早期的「替代任务栏」方案（在任务栏上盖半透明层 / 改系统任务栏底色）在
 * Windows 11 24H2 的 XAML 任务栏上无法通过公开接口生效（真改需要像 TranslucentTB
 * 那样向 explorer.exe 注入 DLL 替换任务栏画刷，风险过高），已回滚移除。
 *
 * 持久化（设置.json）：
 *   · fullscreen-mode-enabled    全屏开关
 *   · fullscreen-max-hint-count  最大化后「可使用全屏」灵动岛提醒已弹次数（最多 3 次）
 * localStorage 只做首帧镜像；后端启动时也会直接读第一个键恢复全屏。
 */
import { useSyncExternalStore } from "react";
import { store } from "@/lib/store";
import { setFullscreenState, type FullscreenStateResult } from "@/lib/native-bridge";
import type { IslandOptions } from "@/components/ui/dynamic-island";

export const FULLSCREEN_ENABLED_STORE_KEY = "fullscreen-mode-enabled";
/** 已移除的旧「替代任务栏」键：启动时顺手清理，避免残留在 设置.json */
export const FULLSCREEN_LEGACY_TASKBAR_KEY = "fullscreen-replace-taskbar";
export const FULLSCREEN_HINT_COUNT_STORE_KEY = "fullscreen-max-hint-count";
export const FULLSCREEN_HINT_MAX = 3;

export interface FullscreenSettings {
  enabled: boolean;
}

function readMirror(key: string): boolean {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function writeMirror(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, typeof value === "string" ? value : String(value));
  } catch {
    /* 忽略镜像写失败 */
  }
}

let snapshot: FullscreenSettings = {
  enabled: readMirror(FULLSCREEN_ENABLED_STORE_KEY),
};
let hydrated = false;
let hintCount = (() => {
  try {
    const n = Number(localStorage.getItem(FULLSCREEN_HINT_COUNT_STORE_KEY));
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), FULLSCREEN_HINT_MAX) : 0;
  } catch {
    return 0;
  }
})();
const listeners = new Set<() => void>();

function emit(): void {
  for (const cb of listeners) cb();
}

function broadcast(): void {
  try {
    window.dispatchEvent(new CustomEvent("fullscreen-settings-changed"));
  } catch {
    /* 忽略 */
  }
}

export function subscribeFullscreenSettings(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getFullscreenSettingsSnapshot(): FullscreenSettings {
  return snapshot;
}

/** 以 设置.json 为权威回填一次（同时回填提醒次数、清理已移除的旧键） */
export async function hydrateFullscreenSettings(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    try {
      localStorage.removeItem(FULLSCREEN_LEGACY_TASKBAR_KEY);
    } catch {
      /* 忽略 */
    }
    const [savedEnabled, savedHint, legacyTaskbar] = await Promise.all([
      store.get<boolean>(FULLSCREEN_ENABLED_STORE_KEY),
      store.get<number>(FULLSCREEN_HINT_COUNT_STORE_KEY),
      store.get<unknown>(FULLSCREEN_LEGACY_TASKBAR_KEY),
    ]);
    const next: FullscreenSettings = { enabled: savedEnabled === true };
    if (next.enabled !== snapshot.enabled) {
      snapshot = next;
      writeMirror(FULLSCREEN_ENABLED_STORE_KEY, next.enabled);
      emit();
    }
    if (legacyTaskbar !== undefined && legacyTaskbar !== null) {
      try {
        await store.delete(FULLSCREEN_LEGACY_TASKBAR_KEY);
        await store.save();
      } catch {
        /* 清理失败不影响功能 */
      }
    }
    if (typeof savedHint === "number" && Number.isFinite(savedHint) && savedHint > 0) {
      hintCount = Math.min(FULLSCREEN_HINT_MAX, Math.floor(savedHint));
      writeMirror(FULLSCREEN_HINT_COUNT_STORE_KEY, hintCount);
    }
  } catch {
    /* 读失败沿用镜像值 */
  }
}

async function persistSettings(next: FullscreenSettings): Promise<void> {
  snapshot = next;
  writeMirror(FULLSCREEN_ENABLED_STORE_KEY, next.enabled);
  emit();
  broadcast();
  try {
    await store.set(FULLSCREEN_ENABLED_STORE_KEY, next.enabled);
    await store.save();
  } catch (e) {
    console.warn("[全屏] 保存设置失败：", e);
  }
}

/** 开关全屏：调后端切换窗口全屏（含任务栏区域），成功才写入设置 */
export async function setFullscreenEnabled(enabled: boolean): Promise<FullscreenStateResult> {
  hydrated = true;
  const r = await setFullscreenState(enabled);
  if (r.ok) {
    await persistSettings({ enabled: enabled });
  }
  return r;
}

/** 全屏开关的外部 store hook */
export function useFullscreenSettings(): [
  FullscreenSettings,
  {
    setEnabled: (enabled: boolean) => Promise<FullscreenStateResult>;
  },
] {
  const cfg = useSyncExternalStore(
    subscribeFullscreenSettings,
    getFullscreenSettingsSnapshot,
    getFullscreenSettingsSnapshot
  );
  return [cfg, { setEnabled: setFullscreenEnabled }];
}

/**
 * 每次最大化后调用：如果全屏功能没开、且提示次数还不到 3 次，
 * 用灵动岛提醒一次「可以使用设置里的全屏功能」，次数持久化，满 3 次后永不再提醒。
 */
export async function maybeShowFullscreenHint(show: (options: IslandOptions) => void): Promise<void> {
  await hydrateFullscreenSettings();
  if (snapshot.enabled) return;
  if (hintCount >= FULLSCREEN_HINT_MAX) return;
  hintCount += 1;
  writeMirror(FULLSCREEN_HINT_COUNT_STORE_KEY, hintCount);
  try {
    await store.set(FULLSCREEN_HINT_COUNT_STORE_KEY, hintCount);
    await store.save();
  } catch {
    /* 写盘失败仅本次不持久化，不影响显示 */
  }
  show({
    title: "可以使用设置里的全屏功能",
    description: "设置 → 外观 → 全屏：让窗口铺满整个屏幕（包含任务栏区域）",
    iconKey: "monitor",
    status: "info",
    duration: 5200,
    isClosable: true,
  });
}
