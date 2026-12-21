"use client";

/**
 * 音乐灵动岛控制器（灵动岛常驻）
 * ------------------------------
 * 只负责把「音乐播放状态 + 常驻开关 + 播放进度」翻译成灵动岛的持久基线：
 *   · 条件满足（开关开 && 来源=候选音乐 && 正在播放 && 有曲目）→ 出现并常驻
 *   · 进度变化 → 静默刷新（不打断滚动）
 *   · 切歌（上一首 / 下一首 / 自动切歌）→ 触发「收回小点 → 快消失前完整展开」动画
 *   · 暂停 / 停止 / 切到 MP4 音乐 / 停止播放音乐 / 关闭开关 / 曲目被删空 → 立刻收起
 * 普通 toast 提示出现时会临时盖住音乐岛，提示结束后自动恢复（灵动岛现有持久基线机制）。
 */
import { useEffect, useRef } from "react";
import {
  useAudio,
  subscribeMusicProgress,
  getMusicProgressSnapshot,
} from "@/contexts/audio-context";
import { useIslandMusicResident, hydrateIslandMusicResident } from "@/lib/music-island-setting";
import { useDynamicIsland } from "@/components/ui/dynamic-island";

export const MUSIC_ISLAND_ID = "island-music-resident";

export function MusicIslandController() {
  const { isPlaying, sourceMode, audioStopped, tracks, currentIndex } = useAudio();
  const [residentEnabled] = useIslandMusicResident();
  const toast = useDynamicIsland();
  const track = tracks[currentIndex] ?? tracks[0] ?? null;
  const trackName = track ? track.name || track.file || "未知曲目" : "";
  const active =
    residentEnabled && !audioStopped && sourceMode === "music" && isPlaying && !!track && !!trackName;
  const activeRef = useRef(false);
  const trackNameRef = useRef("");
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // 首帧从设置.json 回填开关
  useEffect(() => {
    void hydrateIslandMusicResident();
  }, []);

  // 静默推送（歌名 + 进度），不递增 revision → 不触发出现/替换动画
  const pushSnapshot = () => {
    if (!activeRef.current) return;
    const p = getMusicProgressSnapshot();
    toastRef.current.updatePersistent(
      MUSIC_ISLAND_ID,
      {
        id: MUSIC_ISLAND_ID,
        persistent: true,
        duration: null,
        music: {
          title: trackNameRef.current,
          currentTime: p.currentTime,
          duration: p.duration,
        },
      },
      false
    );
  };

  // 出现 / 收起 / 切歌
  useEffect(() => {
    const t = toastRef.current;
    if (active) {
      const wasActive = activeRef.current;
      const nameChanged = trackNameRef.current !== trackName;
      trackNameRef.current = trackName;
      activeRef.current = true;
      const p = getMusicProgressSnapshot();
      if (!wasActive) {
        t.showPersistent({
          id: MUSIC_ISLAND_ID,
          persistent: true,
          duration: null,
          music: { title: trackName, currentTime: p.currentTime, duration: p.duration },
        });
      } else if (nameChanged) {
        // 上一首 / 下一首 / 自动切歌：animate=true 触发灵动岛「缩成小点→快消失前再完整展开」
        // 的切歌动画（进度 store 已在切源时归零）
        toastRef.current.updatePersistent(
          MUSIC_ISLAND_ID,
          {
            id: MUSIC_ISLAND_ID,
            persistent: true,
            duration: null,
            music: { title: trackName, currentTime: p.currentTime, duration: p.duration },
          },
          true
        );
      }
    } else if (activeRef.current) {
      activeRef.current = false;
      trackNameRef.current = "";
      t.closePersistent(MUSIC_ISLAND_ID);
    }
  }, [active, trackName]);

  // 订阅播放进度（timeupdate 约 4Hz）；再加 500ms 兜底，部分环境 timeupdate 稀疏
  useEffect(() => {
    if (!active) return;
    pushSnapshot();
    const unsub = subscribeMusicProgress(() => pushSnapshot());
    const timer = window.setInterval(() => pushSnapshot(), 500);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
    // pushSnapshot 每次渲染重建但只读 ref；依赖只需 active / trackName
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, trackName]);

  // 卸载（热更新 / 路由异常）时收掉基线，避免幽灵岛
  useEffect(
    () => () => {
      if (activeRef.current) {
        activeRef.current = false;
        toastRef.current.closePersistent(MUSIC_ISLAND_ID);
      }
    },
    []
  );

  return null;
}
