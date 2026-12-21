"use client";

/**
 * 壁纸卡片预览
 * -----------
 * 由「设置 → 优化 → 壁纸缩略图懒加载」控制（默认关闭）：
 *   · 关闭（默认，原方式）：直接渲染 <video preload="metadata">，鼠标移入播放、移出暂停；
 *   · 开启：默认只显示系统首帧缩略图（<img>），鼠标移入才挂载该卡片 1 个 <video> 预览，移出即销毁。
 */
import { useState } from "react";
import { Box, useColorModeValue } from "@chakra-ui/react";
import { useThumbnail } from "@/hooks/use-thumbnail";
import { useOptimizationFlag } from "@/lib/optimization-settings";

interface WallpaperThumbProps {
  /** 传给后端生成/读取首帧缩略图的路径（绝对路径或程序目录相对路径，如 wallpapers/xxx.mp4） */
  thumbPath: string | null;
  /** 悬停预览视频地址；空则只显示缩略图（关闭懒加载时为空则不渲染） */
  videoUrl: string | null;
}

export function WallpaperThumb({ thumbPath, videoUrl }: WallpaperThumbProps) {
  const [lazyEnabled] = useOptimizationFlag("wallpaper-thumb-lazy");
  const bg = useColorModeValue("gray.100", "#15171c");
  const { ref, url } = useThumbnail({
    path: thumbPath || "",
    size: 320,
    enabled: lazyEnabled && !!thumbPath,
  });
  const [preview, setPreview] = useState(false);

  // 默认（未开启优化）：与优化前完全一致，直接挂 <video>
  if (!lazyEnabled) {
    if (!videoUrl) return null;
    return (
      <video
        src={videoUrl}
        data-wallpaper-preview="legacy"
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          display: "block",
        }}
        muted
        loop
        playsInline
        preload="metadata"
        onMouseEnter={(e) => {
          void e.currentTarget.play().catch(() => {});
        }}
        onMouseLeave={(e) => {
          e.currentTarget.pause();
        }}
      />
    );
  }

  return (
    <Box
      ref={ref}
      data-wallpaper-lazy="1"
      position="absolute"
      inset={0}
      bg={bg}
      overflow="hidden"
      onMouseEnter={() => setPreview(true)}
      onMouseLeave={() => setPreview(false)}
    >
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      )}
      {preview && videoUrl && (
        <video
          src={videoUrl}
          data-wallpaper-preview="lazy"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            display: "block",
          }}
        />
      )}
    </Box>
  );
}
