"use client";

/**
 * 已下载壁纸下载完成/失败的事件桥：
 *   · done      → 写入已下载壁纸列表（去重）
 *   · error     → 灵动岛报错（卡片按钮同时变为重试态）
 *   · cancelled → 轻盈提示
 * 挂在 App 顶层（BackgroundProvider 内），这样在设置页启动下载后切走也不会丢结果。
 */
import { useEffect } from "react";
import { useBackground } from "@/contexts/background-context";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import type { WallpaperDownloadEventDetail } from "@/lib/wallpaper-downloads";

export function WallpaperDownloadController() {
  const { addDownloadedWallpaper } = useBackground();
  const toast = useDynamicIsland("download");

  useEffect(() => {
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<WallpaperDownloadEventDetail>).detail;
      if (!d || !d.type || !d.sourcePath) return;
      if (d.type === "done" && d.file) {
        addDownloadedWallpaper({
          id: `dl-${Date.now()}-${d.file}`,
          name: d.name || d.file,
          file: d.file,
          sourcePath: d.sourcePath,
          size: d.size || 0,
          addedAt: Date.now(),
        });
        toast({
          title: "下载完成",
          description: d.name,
          status: "success",
          duration: 2600,
          isClosable: true,
        });
      } else if (d.type === "error") {
        toast({
          title: "壁纸下载失败",
          description: `${d.name}：${d.message || "未知错误"}（可在卡片右上角重试）`,
          status: "error",
          duration: 6000,
          isClosable: true,
        });
      } else if (d.type === "cancelled") {
        toast({
          title: "已取消下载",
          description: d.name,
          status: "info",
          duration: 2000,
          isClosable: true,
        });
      }
    };
    window.addEventListener("wallpaper-download-event", onEvent);
    return () => window.removeEventListener("wallpaper-download-event", onEvent);
  }, [addDownloadedWallpaper, toast]);

  return null;
}
