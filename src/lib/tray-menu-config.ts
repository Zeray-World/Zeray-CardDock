/**
 * 托盘 / 程序右键菜单自定义配置（设置 → 外观 → 自定义程序右键菜单）
 * --------------------------------------------------------------------
 * 配置持久化在 设置.json 的 `custom-context-menu-config`：
 *   {
 *     "openLabel": "打开主界面",   // 必选，可改名字
 *     "exitLabel": "退出",         // 必选，可改名字
 *     "showFavorites": false,      // 展示收藏内容（默认顺序前 3）
 *     "showRecent": false,         // 展示最近使用（前 3）
 *     "showCustom": false,         // 自定义程序入口（最多选 3 个已添加的程序）
 *     "customItemIds": ["item_x"]  // 选中的程序 id（按勾选顺序）
 *   }
 * TrayMenuController 订阅这里的变更，把解析好的条目推给后端弹右键菜单。
 */
import { useSyncExternalStore } from "react";
import { store } from "@/lib/store";

export const TRAY_MENU_CONFIG_STORE_KEY = "custom-context-menu-config";
/** 收藏 / 最近使用 在右键菜单里最多展示条数 */
export const TRAY_MENU_GROUP_LIMIT = 3;
/** 自定义程序入口最多选几个 */
export const TRAY_MENU_CUSTOM_LIMIT = 3;

export interface TrayMenuConfig {
  openLabel: string;
  exitLabel: string;
  showFavorites: boolean;
  showRecent: boolean;
  showCustom: boolean;
  customItemIds: string[];
}

export const DEFAULT_TRAY_MENU_CONFIG: TrayMenuConfig = {
  openLabel: "打开主界面",
  exitLabel: "退出",
  showFavorites: false,
  showRecent: false,
  showCustom: false,
  customItemIds: [],
};

function cleanLabel(raw: unknown, fallback: string): string {
  const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, 24) : "";
  return text || fallback;
}

export function normalizeTrayMenuConfig(raw: unknown): TrayMenuConfig {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const ids: string[] = [];
  if (Array.isArray(o.customItemIds)) {
    for (const v of o.customItemIds) {
      if (typeof v === "string" && v && !ids.includes(v)) ids.push(v);
      if (ids.length >= TRAY_MENU_CUSTOM_LIMIT) break;
    }
  }
  return {
    openLabel: cleanLabel(o.openLabel, DEFAULT_TRAY_MENU_CONFIG.openLabel),
    exitLabel: cleanLabel(o.exitLabel, DEFAULT_TRAY_MENU_CONFIG.exitLabel),
    showFavorites: o.showFavorites === true,
    showRecent: o.showRecent === true,
    showCustom: o.showCustom === true,
    customItemIds: ids,
  };
}

let snapshot: TrayMenuConfig = { ...DEFAULT_TRAY_MENU_CONFIG };
let hydrated = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const cb of listeners) cb();
}

function persistNow(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const value = snapshot;
  try {
    localStorage.setItem(TRAY_MENU_CONFIG_STORE_KEY, JSON.stringify(value));
  } catch {
    /* localStorage 写失败不影响 store 持久化 */
  }
  void store
    .set(TRAY_MENU_CONFIG_STORE_KEY, value)
    .then(() => store.save())
    .catch((e) => console.warn("[右键菜单配置] 保存失败：", e));
}

/** 启动时从 设置.json 以权威值回填一次 */
export async function hydrateTrayMenuConfig(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const saved = await store.get<unknown>(TRAY_MENU_CONFIG_STORE_KEY);
    if (saved !== null && saved !== undefined) {
      snapshot = normalizeTrayMenuConfig(saved);
      emit();
    }
  } catch {
    /* 读失败沿用默认配置 */
  }
  window.dispatchEvent(new CustomEvent("tray-menu-config-changed"));
}

export function subscribeTrayMenuConfig(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getTrayMenuConfigSnapshot(): TrayMenuConfig {
  return snapshot;
}

export function updateTrayMenuConfig(patch: Partial<TrayMenuConfig>): void {
  hydrated = true;
  const next = normalizeTrayMenuConfig({ ...snapshot, ...patch });
  if (
    next.openLabel === snapshot.openLabel &&
    next.exitLabel === snapshot.exitLabel &&
    next.showFavorites === snapshot.showFavorites &&
    next.showRecent === snapshot.showRecent &&
    next.showCustom === snapshot.showCustom &&
    next.customItemIds.join("\u0000") === snapshot.customItemIds.join("\u0000")
  ) {
    return;
  }
  snapshot = next;
  emit();
  window.dispatchEvent(new CustomEvent("tray-menu-config-changed"));
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 200);
}

export function useTrayMenuConfig(): [TrayMenuConfig, (patch: Partial<TrayMenuConfig>) => void] {
  const cfg = useSyncExternalStore(
    subscribeTrayMenuConfig,
    getTrayMenuConfigSnapshot,
    getTrayMenuConfigSnapshot
  );
  return [cfg, updateTrayMenuConfig];
}
