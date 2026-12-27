"use client";

import {
  createContext,
  useContext,
  useState,
  ReactNode,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { store } from "@/lib/store";
import { native, audioAssetUrl } from "@/lib/native-bridge";

export interface AudioTrack {
  id: string;
  name: string;
  /** 程序根 audio/ 里的相对文件名 */
  file: string;
}

/** 音频来源：none 都关闭 / music 候选音乐 / video 壁纸视频自带音乐（二选一互斥） */
export type AudioSourceMode = "none" | "music" | "video";
export type AudioPlayMode = "sequential" | "random";

interface AudioContextType {
  tracks: AudioTrack[];
  currentIndex: number;
  isPlaying: boolean;
  playMode: AudioPlayMode;
  loopSingle: boolean;
  /** 全局音量 0-200（100 = 原音量，200 = 两倍） */
  volume: number;
  sourceMode: AudioSourceMode;
  /** 总开关：「停止播放音乐」开启后停止全部声音，并禁用音频页下方全部设置 */
  audioStopped: boolean;
  /** 当前是否存在可用的背景视频元素（MP4 自带音乐依赖它） */
  videoAvailable: boolean;
  addTrack: (track: AudioTrack) => boolean;
  /** 批量添加（一次持久化，用于「添加文件夹」） */
  addTracks: (newTracks: AudioTrack[]) => { added: number; duplicates: number };
  removeTrack: (index: number) => AudioTrack | null;
  reorderTracks: (from: number, to: number) => void;
  setCurrentIndex: (index: number) => void;
  setPlayMode: (mode: AudioPlayMode) => void;
  setLoopSingle: (enabled: boolean) => void;
  setVolume: (volume: number) => void;
  setSourceMode: (mode: AudioSourceMode) => void;
  setAudioStopped: (stopped: boolean) => void;
  playTrackAt: (index: number) => boolean;
  togglePlay: () => "ok" | "no_music" | "no_video" | "stopped" | "error";
  next: () => boolean;
  prev: () => boolean;
  registerBackgroundVideo: (el: HTMLVideoElement | null) => void;
}

const AudioContext = createContext<AudioContextType>({
  tracks: [],
  currentIndex: 0,
  isPlaying: false,
  playMode: "sequential",
  loopSingle: false,
  volume: 100,
  sourceMode: "none",
  audioStopped: false,
  videoAvailable: false,
  addTrack: () => false,
  addTracks: () => ({ added: 0, duplicates: 0 }),
  removeTrack: () => null,
  reorderTracks: () => {},
  setCurrentIndex: () => {},
  setPlayMode: () => {},
  setLoopSingle: () => {},
  setVolume: () => {},
  setSourceMode: () => {},
  setAudioStopped: () => {},
  playTrackAt: () => false,
  togglePlay: () => "no_music",
  next: () => false,
  prev: () => false,
  registerBackgroundVideo: () => {},
});

export function useAudio() {
  return useContext(AudioContext);
}

/* ─── 音乐播放进度轻量订阅（给「灵动岛常驻」用）─────────────────────────
 * 不把每 250ms 变化的进度塞进 AudioContext：那样首页 / 设置页等所有 useAudio()
 * 消费者都会跟着重渲染。这里用独立的模块级外部 store，只让订阅者（音乐岛控制器）
 * 在 timeupdate / durationchange 时刷新。 */
export interface MusicProgress {
  currentTime: number;
  duration: number;
}

let musicProgressSnapshot: MusicProgress = { currentTime: 0, duration: 0 };
const musicProgressListeners = new Set<() => void>();

export function subscribeMusicProgress(cb: () => void): () => void {
  musicProgressListeners.add(cb);
  return () => {
    musicProgressListeners.delete(cb);
  };
}

export function getMusicProgressSnapshot(): MusicProgress {
  return musicProgressSnapshot;
}

function publishMusicProgress(next: MusicProgress): void {
  if (
    next.currentTime === musicProgressSnapshot.currentTime &&
    next.duration === musicProgressSnapshot.duration
  ) {
    return;
  }
  musicProgressSnapshot = next;
  for (const cb of musicProgressListeners) cb();
}

/** 切歌 / 清空列表 / 卸载时把进度归零 */
export function resetMusicProgress(): void {
  publishMusicProgress({ currentTime: 0, duration: 0 });
}

function readMusicProgress(el: HTMLAudioElement | null): MusicProgress {
  if (!el) return { currentTime: 0, duration: 0 };
  const ct = Number.isFinite(el.currentTime) && el.currentTime > 0 ? el.currentTime : 0;
  const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
  return { currentTime: ct, duration: d };
}

/* ─── Web Audio：统一给候选 <audio> 与背景 <video> 做 0–200% 增益 ─── */
let sharedAudioCtx: AudioContext | null = null;
interface MediaNodePair {
  source: MediaElementAudioSourceNode;
  gain: GainNode;
}
const mediaNodes = new WeakMap<HTMLMediaElement, MediaNodePair>();

function getSharedAudioCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudioCtx) {
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) return null;
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

function resumeSharedAudioCtx(): void {
  const ctx = getSharedAudioCtx();
  if (ctx && ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
}

/** 把全局音量（0-200）应用到指定媒体元素：通过 GainNode 实现真正的 2 倍增益 */
function applyMediaGain(el: HTMLMediaElement, volumePercent: number): void {
  const target = Math.max(0, Math.min(2, volumePercent / 100));
  const ctx = getSharedAudioCtx();
  if (!ctx) {
    try {
      el.volume = Math.max(0, Math.min(1, target));
    } catch {
      /* 忽略 */
    }
    return;
  }
  try {
    let pair = mediaNodes.get(el);
    if (!pair) {
      const source = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      source.connect(gain);
      gain.connect(ctx.destination);
      pair = { source, gain };
      mediaNodes.set(el, pair);
    }
    pair.gain.gain.value = target;
    el.volume = 1;
  } catch {
    try {
      el.volume = Math.max(0, Math.min(1, target));
    } catch {
      /* 忽略 */
    }
  }
}

function clampIndex(idx: number, total: number): number {
  if (total <= 0) return 0;
  if (!Number.isFinite(idx)) return 0;
  return Math.max(0, Math.min(Math.floor(idx), total - 1));
}

export function AudioProvider({ children }: { children: ReactNode }) {
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [currentIndex, setCurrentIndexState] = useState(0);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [playMode, setPlayModeState] = useState<AudioPlayMode>("sequential");
  const [loopSingle, setLoopSingleState] = useState(false);
  const [volume, setVolumeState] = useState(100);
  const [sourceMode, setSourceModeState] = useState<AudioSourceMode>("none");
  const [audioStopped, setAudioStoppedState] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoAvailable, setVideoAvailable] = useState(false);
  const [videoAudioEnabled, setVideoAudioEnabled] = useState(true);

  // 同步镜像：事件回调（ended / 视频事件）里必须读最新值
  const tracksRef = useRef<AudioTrack[]>([]);
  const currentIndexRef = useRef(0);
  const playModeRef = useRef<AudioPlayMode>("sequential");
  const loopSingleRef = useRef(false);
  const volumeRef = useRef(100);
  const sourceModeRef = useRef<AudioSourceMode>("none");
  const audioStoppedRef = useRef(false);
  const videoAudioEnabledRef = useRef(true);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const endedRef = useRef<() => void>(() => {});

  // ─── 持久化（合并 200ms，避免拖音量滑块疯狂写盘） ───
  const pendingRef = useRef<Record<string, unknown>>({});
  const pendingDeleteRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);
  const flushChainRef = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback(() => {
    const values = pendingRef.current;
    const deletes = pendingDeleteRef.current;
    pendingRef.current = {};
    pendingDeleteRef.current = new Set();
    flushChainRef.current = flushChainRef.current.then(async () => {
      try {
        for (const [k, v] of Object.entries(values)) await store.set(k, v);
        for (const k of deletes) await store.delete(k);
        await store.save();
      } catch (e) {
        console.warn("[音频] 保存设置失败：", e);
      }
    });
  }, []);

  const scheduleFlush = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      flush();
    }, 200);
  }, [flush]);

  const persist = useCallback(
    (key: string, value: unknown) => {
      pendingRef.current[key] = value;
      pendingDeleteRef.current.delete(key);
      scheduleFlush();
    },
    [scheduleFlush]
  );

  const persistDelete = useCallback(
    (key: string) => {
      pendingDeleteRef.current.add(key);
      delete pendingRef.current[key];
      scheduleFlush();
    },
    [scheduleFlush]
  );

  /** 按当前来源同步候选音频与背景视频的静音 / 增益（确保不会同时出声） */
  const syncMediaOutputs = useCallback(() => {
    const stopped = audioStoppedRef.current;
    const mode = sourceModeRef.current;
    const audio = audioElRef.current;
    if (audio) {
      const musicActive = !stopped && mode === "music";
      try {
        audio.muted = !musicActive;
      } catch {
        /* 忽略 */
      }
      if (musicActive) {
        applyMediaGain(audio, volumeRef.current);
      } else if (!audio.paused) {
        audio.pause();
      }
    }
    const video = videoElRef.current;
    if (video) {
      const videoActive = !stopped && mode === "video" && videoAudioEnabledRef.current;
      try {
        video.muted = !videoActive;
        if (videoActive) {
          applyMediaGain(video, volumeRef.current);
          resumeSharedAudioCtx();
        }
      } catch {
        /* 忽略 */
      }
    }
  }, []);

  // ─── 候选音频元素（全局单例） ───
  useEffect(() => {
    if (typeof Audio === "undefined") return;
    const el = new Audio();
    el.preload = "metadata";
    el.loop = loopSingleRef.current;
    el.addEventListener("ended", () => endedRef.current());
    el.addEventListener("play", () => setAudioPlaying(true));
    el.addEventListener("pause", () => setAudioPlaying(false));
    el.addEventListener("error", () => {
      setAudioPlaying(false);
      console.warn("[音频] 候选音乐加载失败");
    });
    // 播放进度监听（驱动灵动岛常驻的 X/X 时间）
    const onProgress = () => publishMusicProgress(readMusicProgress(el));
    const progressEvents = [
      "timeupdate",
      "durationchange",
      "loadedmetadata",
      "playing",
      "pause",
      "seeking",
      "seeked",
      "ended",
      "emptied",
      "error",
    ];
    for (const ev of progressEvents) el.addEventListener(ev, onProgress);
    el.hidden=true;document.body.append(el);
    audioElRef.current = el;
    return () => {
      for (const ev of progressEvents) el.removeEventListener(ev, onProgress);
      resetMusicProgress();
      try {
        el.pause();
        el.removeAttribute("src");
      } catch {
        /* 忽略 */
      }
      el.remove();audioElRef.current = null;
    };
  }, []);

  const applyAudioSource = useCallback((index: number) => {
    const list = tracksRef.current;
    const el = audioElRef.current;
    if (!el || !list.length) return;
    const idx = clampIndex(index, list.length);
    const url = audioAssetUrl(list[idx].file);
    if (!url) return;
    if (el.getAttribute("src") !== url) {
      el.src = url;
      resetMusicProgress();
      try {
        el.load();
      } catch {
        /* 忽略 */
      }
    }
  }, []);

  const playIndex = useCallback(
    (index: number, autoplay: boolean, restartIfSame = false): boolean => {
      const list = tracksRef.current;
      const el = audioElRef.current;
      if (!list.length || !el) return false;
      const idx = clampIndex(index, list.length);
      const url = audioAssetUrl(list[idx].file);
      const sameSrc = !!url && el.getAttribute("src") === url;
      currentIndexRef.current = idx;
      setCurrentIndexState(idx);
      persist("audio-current-index", idx);
      applyAudioSource(idx);
      if (!autoplay) return true;
      resumeSharedAudioCtx();
      try {
        el.muted = false;
        applyMediaGain(el, volumeRef.current);
        if (sameSrc && restartIfSame) {
          el.currentTime = 0;
          resetMusicProgress();
        }
      } catch {
        /* 忽略 */
      }
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch((err) => {
          console.warn("[音频] 播放被拒绝：", err?.name, err?.message);
          setAudioPlaying(false);
        });
      }
      return true;
    },
    [applyAudioSource, persist]
  );

  // 切换曲目时若当前处于播放状态，应从 0 开始播放新曲：这里统一在 playIndex 里处理。
  const handleEnded = useCallback(() => {
    const list = tracksRef.current;
    if (!list.length) {
      setAudioPlaying(false);
      return;
    }
    if (loopSingleRef.current) {
      const el = audioElRef.current;
      if (el) {
        try {
          el.currentTime = 0;
        } catch {
          /* 忽略 */
        }
        const p = el.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
      return;
    }
    const total = list.length;
    let idx: number;
    if (playModeRef.current === "random" && total > 1) {
      const cur = clampIndex(currentIndexRef.current, total);
      idx = (cur + 1 + Math.floor(Math.random() * (total - 1))) % total;
    } else {
      idx = (clampIndex(currentIndexRef.current, total) + 1) % total;
    }
    playIndex(idx, true, true);
  }, [playIndex]);

  useEffect(() => {
    endedRef.current = handleEnded;
  }, [handleEnded]);

  // 固定引用的监听器：子组件（MainLayout）的 effect 会早于本 Provider 的 effect 执行，
  // 如果通过 ref 绑定，注册时拿到的还是初始空函数，play/pause 永远无法同步播放状态。
  const videoPlayHandler = useCallback(() => setVideoPlaying(true), []);
  const videoPauseHandler = useCallback(() => setVideoPlaying(false), []);

  const registerBackgroundVideo = useCallback(
    (el: HTMLVideoElement | null) => {
      const prev = videoElRef.current;
      if (prev && prev !== el) {
        prev.removeEventListener("play", videoPlayHandler);
        prev.removeEventListener("pause", videoPauseHandler);
      }
      videoElRef.current = el;
      if (el) {
        el.addEventListener("play", videoPlayHandler);
        el.addEventListener("pause", videoPauseHandler);
        setVideoAvailable(true);
        setVideoPlaying(!el.paused && !el.ended);
        syncMediaOutputs();
      } else {
        setVideoAvailable(false);
        setVideoPlaying(false);
      }
    },
    [syncMediaOutputs, videoPlayHandler, videoPauseHandler]
  );

  // 卸载时清掉持久化定时器
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // 首次用户交互时恢复 AudioContext（浏览器自动播放策略要求用户手势）
  useEffect(() => {
    const unlock = () => resumeSharedAudioCtx();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // ─── 启动加载设置 + 校验候选音乐文件 ───
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [rawTracks, savedIndex, savedMode, savedLoop, savedVolume, savedSource, savedStopped] =
          await Promise.all([
            store.get<unknown>("audio-tracks"),
            store.get<number>("audio-current-index"),
            store.get<string>("audio-play-mode"),
            store.get<boolean>("audio-loop-single"),
            store.get<number>("audio-volume"),
            store.get<string>("audio-source-mode"),
            store.get<boolean>("audio-stopped"),
          ]);
        let list: AudioTrack[] = Array.isArray(rawTracks)
          ? rawTracks
              .filter(
                (it): it is Record<string, unknown> =>
                  !!it && typeof it === "object" && typeof (it as any).file === "string"
              )
              .map((it) => ({
                id: typeof it.id === "string" && it.id ? it.id : String(it.file),
                name: typeof it.name === "string" && it.name ? it.name : String(it.file),
                file: String(it.file),
              }))
              .filter((it) => !!it.file)
          : [];
        let changed = false;
        if (list.length > 0) {
          try {
            const r = await native.call<{ ok: boolean; items: AudioTrack[] }>(
              "validate_audio_tracks",
              list
            );
            if (r?.ok && Array.isArray(r.items)) {
              if (r.items.length !== list.length) changed = true;
              list = r.items.filter((it) => !!it?.file);
            }
          } catch {
            /* 校验失败按原值继续 */
          }
        }
        if (cancelled) return;
        const idx = clampIndex(
          typeof savedIndex === "number" && Number.isFinite(savedIndex) ? savedIndex : 0,
          list.length
        );
        const mode: AudioPlayMode = savedMode === "random" ? "random" : "sequential";
        const loop = savedLoop === true;
        const vol =
          typeof savedVolume === "number" && Number.isFinite(savedVolume)
            ? Math.max(0, Math.min(200, Math.round(savedVolume)))
            : 100;
        const source: AudioSourceMode =
          savedSource === "music" || savedSource === "video" ? savedSource : "none";
        const stopped = savedStopped === true;

        tracksRef.current = list;
        currentIndexRef.current = idx;
        playModeRef.current = mode;
        loopSingleRef.current = loop;
        volumeRef.current = vol;
        sourceModeRef.current = source;
        audioStoppedRef.current = stopped;
        setTracks(list);
        setCurrentIndexState(idx);
        setPlayModeState(mode);
        setLoopSingleState(loop);
        setVolumeState(vol);
        setSourceModeState(source);
        setAudioStoppedState(stopped);
        if (changed) {
          if (list.length > 0) persist("audio-tracks", list);
          else persistDelete("audio-tracks");
        }
        const el = audioElRef.current;
        if (el) {
          el.loop = loop;
          if (list.length > 0) applyAudioSource(idx);
        }
        syncMediaOutputs();
      } catch (e) {
        console.warn("[音频] 加载设置失败：", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyAudioSource, persist, persistDelete, syncMediaOutputs]);

  // 同步 loop 属性到媒体元素
  useEffect(() => {
    const el = audioElRef.current;
    if (el) el.loop = loopSingle;
  }, [loopSingle]);

  // ─── 对外操作 ───
  const addTrack = useCallback(
    (track: AudioTrack): boolean => {
      if (!track || !track.file) return false;
      const cur = tracksRef.current;
      if (cur.some((t) => t.file === track.file)) return false;
      const next = [...cur, track];
      tracksRef.current = next;
      setTracks(next);
      persist("audio-tracks", next);
      if (cur.length === 0) {
        currentIndexRef.current = 0;
        setCurrentIndexState(0);
        persist("audio-current-index", 0);
        applyAudioSource(0);
      }
      return true;
    },
    [applyAudioSource, persist]
  );

  const addTracks = useCallback(
    (newTracks: AudioTrack[]): { added: number; duplicates: number } => {
      const cur = tracksRef.current;
      const existing = new Set(cur.map((t) => t.file));
      const accepted: AudioTrack[] = [];
      let duplicates = 0;
      for (const track of newTracks) {
        if (!track || !track.file) continue;
        if (existing.has(track.file)) {
          duplicates += 1;
          continue;
        }
        existing.add(track.file);
        accepted.push(track);
      }
      if (!accepted.length) return { added: 0, duplicates };
      const next = [...cur, ...accepted];
      tracksRef.current = next;
      setTracks(next);
      persist("audio-tracks", next);
      const wasEmpty = cur.length === 0;
      if (wasEmpty) {
        currentIndexRef.current = 0;
        setCurrentIndexState(0);
        persist("audio-current-index", 0);
        applyAudioSource(0);
      }
      // 批量添加后如果当前来源是候选音乐且没在播放，自动开始播放第一首/当前曲
      if (
        wasEmpty &&
        !audioStoppedRef.current &&
        sourceModeRef.current === "music" &&
        audioElRef.current?.paused
      ) {
        playIndex(0, true, true);
      }
      return { added: accepted.length, duplicates };
    },
    [applyAudioSource, persist, playIndex]
  );

  const removeTrack = useCallback(
    (index: number): AudioTrack | null => {
      const cur = tracksRef.current;
      if (index < 0 || index >= cur.length) return null;
      const removed = cur[index];
      const next = cur.filter((_, i) => i !== index);
      const prevIdx = currentIndexRef.current;
      let nextIdx = prevIdx;
      if (next.length === 0) nextIdx = 0;
      else if (index < prevIdx) nextIdx = prevIdx - 1;
      else if (index === prevIdx) nextIdx = Math.min(prevIdx, next.length - 1);

      const el = audioElRef.current;
      const wasPlaying = !!el && !el.paused && !el.ended;
      tracksRef.current = next;
      currentIndexRef.current = nextIdx;
      setTracks(next);
      setCurrentIndexState(nextIdx);
      if (next.length > 0) {
        persist("audio-tracks", next);
        persist("audio-current-index", nextIdx);
      } else {
        persistDelete("audio-tracks");
        persistDelete("audio-current-index");
      }
      if (next.length === 0) {
        if (el) {
          try {
            el.pause();
            el.removeAttribute("src");
            el.load();
          } catch {
            /* 忽略 */
          }
        }
        setAudioPlaying(false);
        resetMusicProgress();
      } else if (index === prevIdx) {
        playIndex(nextIdx, wasPlaying);
      }
      return removed;
    },
    [persist, persistDelete, playIndex]
  );

  const reorderTracks = useCallback(
    (from: number, to: number) => {
      const cur = tracksRef.current;
      if (from < 0 || from >= cur.length || to < 0 || to >= cur.length || from === to) return;
      const currentId = cur[clampIndex(currentIndexRef.current, cur.length)]?.id;
      const next = [...cur];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      const found = currentId ? next.findIndex((t) => t.id === currentId) : -1;
      const nextIdx = found >= 0 ? found : 0;
      tracksRef.current = next;
      currentIndexRef.current = nextIdx;
      setTracks(next);
      setCurrentIndexState(nextIdx);
      persist("audio-tracks", next);
      persist("audio-current-index", nextIdx);
    },
    [persist]
  );

  const setCurrentIndex = useCallback(
    (index: number) => {
      const list = tracksRef.current;
      if (!list.length) return;
      const idx = clampIndex(index, list.length);
      currentIndexRef.current = idx;
      setCurrentIndexState(idx);
      persist("audio-current-index", idx);
      applyAudioSource(idx);
    },
    [applyAudioSource, persist]
  );

  const setPlayMode = useCallback(
    (mode: AudioPlayMode) => {
      const m: AudioPlayMode = mode === "random" ? "random" : "sequential";
      playModeRef.current = m;
      setPlayModeState(m);
      persist("audio-play-mode", m);
    },
    [persist]
  );

  const setLoopSingle = useCallback(
    (enabled: boolean) => {
      const v = !!enabled;
      loopSingleRef.current = v;
      setLoopSingleState(v);
      persist("audio-loop-single", v);
      const el = audioElRef.current;
      if (el) el.loop = v;
    },
    [persist]
  );

  const setVolume = useCallback(
    (vol: number) => {
      const v = Math.max(0, Math.min(200, Math.round(Number(vol) || 0)));
      volumeRef.current = v;
      setVolumeState(v);
      persist("audio-volume", v);
      syncMediaOutputs();
    },
    [persist, syncMediaOutputs]
  );

  const setAudioStopped = useCallback(
    (stopped: boolean) => {
      const v = !!stopped;
      audioStoppedRef.current = v;
      setAudioStoppedState(v);
      persist("audio-stopped", v);
      if (v) {
        const el = audioElRef.current;
        if (el && !el.paused) {
          try {
            el.pause();
          } catch {
            /* 忽略 */
          }
        }
      }
      syncMediaOutputs();
    },
    [persist, syncMediaOutputs]
  );

  const setSourceMode = useCallback(
    (mode: AudioSourceMode) => {
      const next: AudioSourceMode =
        mode === "music" || mode === "video" ? mode : "none";
      sourceModeRef.current = next;
      setSourceModeState(next);
      persist("audio-source-mode", next);
      if (next === "video") {
        videoAudioEnabledRef.current = true;
        setVideoAudioEnabled(true);
        resumeSharedAudioCtx();
      }
      if (next !== "music") {
        const el = audioElRef.current;
        if (el && !el.paused) el.pause();
      }
      syncMediaOutputs();
    },
    [persist, syncMediaOutputs]
  );

  const playTrackAt = useCallback(
    (index: number): boolean => {
      if (audioStoppedRef.current) return false;
      const list = tracksRef.current;
      if (!list.length) return false;
      if (sourceModeRef.current !== "music") {
        sourceModeRef.current = "music";
        setSourceModeState("music");
        persist("audio-source-mode", "music");
      }
      resumeSharedAudioCtx();
      syncMediaOutputs();
      return playIndex(index, true, true);
    },
    [persist, playIndex, syncMediaOutputs]
  );

  const togglePlay = useCallback((): "ok" | "no_music" | "no_video" | "stopped" | "error" => {
    if (audioStoppedRef.current) return "stopped";
    resumeSharedAudioCtx();
    const mode = sourceModeRef.current;
    if (mode === "video") {
      if (!videoElRef.current) return "no_video";
      const next = !videoAudioEnabledRef.current;
      videoAudioEnabledRef.current = next;
      setVideoAudioEnabled(next);
      syncMediaOutputs();
      return "ok";
    }
    const list = tracksRef.current;
    if (!list.length) return "no_music";
    const el = audioElRef.current;
    if (!el) return "error";
    if (mode !== "music") {
      sourceModeRef.current = "music";
      setSourceModeState("music");
      persist("audio-source-mode", "music");
      syncMediaOutputs();
    }
    if (el.paused) {
      applyAudioSource(currentIndexRef.current);
      return playIndex(currentIndexRef.current, true) ? "ok" : "error";
    }
    el.pause();
    return "ok";
  }, [applyAudioSource, playIndex, persist, syncMediaOutputs]);

  const stepTrack = useCallback(
    (direction: 1 | -1): boolean => {
      if (audioStoppedRef.current) return false;
      const list = tracksRef.current;
      if (!list.length) return false;
      const total = list.length;
      const cur = clampIndex(currentIndexRef.current, total);
      let idx: number;
      if (direction === 1 && playModeRef.current === "random" && total > 1) {
        idx = (cur + 1 + Math.floor(Math.random() * (total - 1))) % total;
      } else {
        idx = (cur + direction + total) % total;
      }
      if (sourceModeRef.current !== "music") {
        sourceModeRef.current = "music";
        setSourceModeState("music");
        persist("audio-source-mode", "music");
      }
      resumeSharedAudioCtx();
      syncMediaOutputs();
      return playIndex(idx, true, true);
    },
    [persist, playIndex, syncMediaOutputs]
  );

  const next = useCallback(() => stepTrack(1), [stepTrack]);
  const prev = useCallback(() => stepTrack(-1), [stepTrack]);

  const isPlaying =
    audioStopped
      ? false
      : sourceMode === "video"
        ? videoAudioEnabled && videoPlaying
        : audioPlaying;

  const value = useMemo(
    () => ({
      tracks,
      currentIndex,
      isPlaying,
      playMode,
      loopSingle,
      volume,
      sourceMode,
      audioStopped,
      videoAvailable,
      addTrack,
      addTracks,
      removeTrack,
      reorderTracks,
      setCurrentIndex,
      setPlayMode,
      setLoopSingle,
      setVolume,
      setSourceMode,
      setAudioStopped,
      playTrackAt,
      togglePlay,
      next,
      prev,
      registerBackgroundVideo,
    }),
    [
      tracks,
      currentIndex,
      isPlaying,
      playMode,
      loopSingle,
      volume,
      sourceMode,
      audioStopped,
      videoAvailable,
      addTrack,
      addTracks,
      removeTrack,
      reorderTracks,
      setCurrentIndex,
      setPlayMode,
      setLoopSingle,
      setVolume,
      setSourceMode,
      setAudioStopped,
      playTrackAt,
      togglePlay,
      next,
      prev,
      registerBackgroundVideo,
    ]
  );

  return <AudioContext.Provider value={value}>{children}</AudioContext.Provider>;
}
