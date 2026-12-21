"use client";

/**
 * 托盘右键菜单配置同步器（挂载在 App 顶层）
 * ------------------------------------------
 * 把「右键菜单配置 + 程序列表.json + 最近使用(localStorage)」解析成菜单条目推给后端：
 *   · 收藏内容：collectFavorites 默认顺序前 3 条
 *   · 最近使用：最近使用列表前 3 条（按 id / path 回查程序列表）
 *   · 自定义程序入口：配置里勾选的程序（按勾选顺序，最多 3 个）
 * 监听：配置变化、程序列表变化（增删改/刷新/删除分页）、最近使用变化 → 防抖重推。
 */
import { useEffect } from "react";
import {
  setTrayMenuConfig,
  type TrayMenuEntryPayload,
} from "@/lib/native-bridge";
import {
  collectFavorites,
  loadLaunchers,
  readRecentSync,
  type LauncherItem,
} from "@/lib/launchers";
import {
  getTrayMenuConfigSnapshot,
  hydrateTrayMenuConfig,
  subscribeTrayMenuConfig,
  TRAY_MENU_CUSTOM_LIMIT,
  TRAY_MENU_GROUP_LIMIT,
} from "@/lib/tray-menu-config";

function toEntry(item: LauncherItem): TrayMenuEntryPayload {
  return {
    id: item.id,
    name: item.name || item.path,
    path: item.path,
    kind: item.kind || "program",
    args: item.args || "",
    workDir: item.workDir || "",
    admin: !!item.admin,
    isDir: !!item.isDir,
  };
}

export function TrayMenuController() {
  useEffect(() => {
    void hydrateTrayMenuConfig();
    let cancelled = false;
    let timer = 0;
    let chain: Promise<void> = Promise.resolve();

    const buildAndPush = async () => {
      try {
        const loaded = await loadLaunchers();
        if (cancelled) return;
        const data = loaded.data;
        const byId = new Map<string, LauncherItem>();
        const byPath = new Map<string, LauncherItem>();
        for (const p of data.pages) {
          for (const t of p.tabs) {
            for (const it of t.items) {
              byId.set(it.id, it);
              if (it.path) byPath.set(it.path.toLowerCase(), it);
            }
          }
        }
        const cfg = getTrayMenuConfigSnapshot();
        const favorites = collectFavorites(data)
          .slice(0, TRAY_MENU_GROUP_LIMIT)
          .map((f) => toEntry(f.item));
        const recents: TrayMenuEntryPayload[] = [];
        const seenRecent = new Set<string>();
        for (const e of readRecentSync()) {
          const item = (e.id && byId.get(e.id)) || (e.path && byPath.get(e.path.toLowerCase())) || null;
          if (!item) continue;
          const key = item.path.toLowerCase();
          if (seenRecent.has(key)) continue;
          seenRecent.add(key);
          recents.push(toEntry(item));
          if (recents.length >= TRAY_MENU_GROUP_LIMIT) break;
        }
        const custom: TrayMenuEntryPayload[] = [];
        for (const id of cfg.customItemIds.slice(0, TRAY_MENU_CUSTOM_LIMIT)) {
          const item = byId.get(id);
          if (item) custom.push(toEntry(item));
        }
        await setTrayMenuConfig({
          openLabel: cfg.openLabel,
          exitLabel: cfg.exitLabel,
          showFavorites: cfg.showFavorites,
          favorites,
          showRecent: cfg.showRecent,
          recent: recents,
          showCustom: cfg.showCustom,
          custom,
        });
      } catch (e) {
        console.warn("[右键菜单] 同步配置失败：", e);
      }
    };

    const schedule = () => {
      if (cancelled) return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        chain = chain.then(buildAndPush);
      }, 150);
    };

    schedule();
    const unsubConfig = subscribeTrayMenuConfig(schedule);
    const events = [
      "launcher-data-changed",
      "launcher-data-reload",
      "launcher-recent-changed",
      "tray-menu-config-changed",
    ];
    for (const ev of events) window.addEventListener(ev, schedule);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      unsubConfig();
      for (const ev of events) window.removeEventListener(ev, schedule);
    };
  }, []);

  return null;
}
