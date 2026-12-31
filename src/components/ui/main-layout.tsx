"use client";

import { Box, useColorModeValue } from "@chakra-ui/react";
import { ReactNode, useEffect, useLayoutEffect, useRef, useState, useMemo, useCallback } from "react";
import { useLocation } from "react-router-dom";
import { Sidebar } from "./sidebar";
import { TitleBar } from "./title-bar";
import { FloatingScrollbar } from "./floating-scrollbar";
import { useBackground } from "@/contexts/background-context";
import { useThemeColor } from "@/contexts/theme-color-context";
import { backgroundAssetUrl, downloadedWallpaperUrl, workshopWallpaperUrl } from "@/lib/native-bridge";
import { useAudio } from "@/contexts/audio-context";
import { store } from "@/lib/store";
import { win } from "@/lib/window-bridge";
import { ExitConfirmDialog } from "./exit-confirm-dialog";
import { isVideoCompressingKey } from "@/lib/video-compress-store";
import { StarAskDialog } from "./star-ask-dialog";
import { pickActiveTimeBgGroup, resolveTimeBgVideo, msUntilNextTimePeriodChange, TIME_SWITCH_FADE_MS } from "@/lib/time-background";
import { useEscBack } from "@/hooks/use-esc-back";
import { useThemeCssVars } from "@/hooks/use-theme-surface";
import { launchStats, openUrl } from "@/lib/native-bridge";
import { APP_REPO_URL } from "@/config/app-info";
import { useDynamicIsland } from "./dynamic-island";

export function useNavPosition() {
  const [navPosition, setNavPosition] = useState<"left" | "top">("left");

  useEffect(() => {
    (async () => {
      let nv = await store.get<string>("nexbox_nav_position");
      if (nv === "top" || nv === "left") {
        setNavPosition(nv);
      } else {
        setNavPosition(localStorage.getItem("nexbox_nav_position") === "top" ? "top" : "left");
      }
    })();
  }, []);

  useEffect(() => {
    const handler = (e: CustomEvent) => {
      setNavPosition(e.detail === "top" ? "top" : "left");
    };
    window.addEventListener("nav-position-changed", handler as EventListener);
    return () => {
      window.removeEventListener("nav-position-changed", handler as EventListener);
    };
  }, []);

  return navPosition;
}

interface MainLayoutProps {
  children: ReactNode;
}

/** 背景视频加载/解码失败后的自动重建重试次数（仍失败才回退预设壁纸） */
const MAX_BG_VIDEO_RETRIES = 2;

export function MainLayout({ children }: MainLayoutProps) {
  const toast = useDynamicIsland("settings");
  const { registerBackgroundVideo } = useAudio();
  const bgColor = useColorModeValue("#fafafa", "#0a0a0a");
  const { activeRotation, advanceWallpaper, backgroundMode, customBgImages, activeBgIndex, dynamicBgVideo, wallpaperEngineVideo, wallpaperEngineItems, timeBgGroups, timeBgActiveGroupId, timeBgBoundaries, backgroundBlur, jellyBounceEnabled } = useBackground();
  const { config } = useThemeColor();
  const navPosition = useNavPosition();
  useEscBack();
  // 把皮肤写成 CSS 变量，供 launcher-modals 这类「模块级常量定色」的老代码使用
  useThemeCssVars();
  const location = useLocation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoReady, setVideoReady] = useState(false);
  /**
   * 当前视频源加载 / 解码失败（典型：HEVC/H.265 在没装「HEVC 视频扩展」的
   * Windows 上解不了，或显卡驱动 / GPU 进程异常导致解码中断）。置失败态后
   * 不再让重试循环空转；连续重建重试仍失败才回退到预设壁纸。
   */
  const [videoFailed, setVideoFailed] = useState(false);
  /** 已经为哪个视频 src 弹过「播不了」提示：同一 src 只弹一次，不刷屏 */
  const videoErrorToastRef = useRef("");
  /** 当前视频已重建重试的次数（换 key 让 <video> 重新加载） */
  const [videoAttempt, setVideoAttempt] = useState(0);
  const videoAttemptRef = useRef(0);
  const videoRetryTimerRef = useRef<number | null>(null);
  const idCounter = useRef(0);

  // ---- 退出确认弹窗（自绘，跟随主题）----
  // Python 侧在「关闭行为 = 每次询问」时会派发 zeray-exit-request，
  // 自绘关闭按钮和 Alt+F4 / 任务栏关闭统一走这里。
  const [exitOpen, setExitOpen] = useState(false);
  const [exitMinPref, setExitMinPref] = useState(false);

  // ---- 启动次数 & 求 Star 弹窗 ----
  // 每次启动（MainLayout 只在应用启动时挂载一次）向后端记一次 on_launch：
  // 后端在 3 / 20 / 100 次且用户未点过「点过啦」/ 项目链接时返回 shouldShow=true。
  // 用 ref 防止 StrictMode 下 effect 双跑导致一次启动记两次。
  const [starAskCount, setStarAskCount] = useState(0);
  const starLaunchRecorded = useRef(false);

  useEffect(() => {
    if (starLaunchRecorded.current) return;
    starLaunchRecorded.current = true;
    void (async () => {
      const r = await launchStats("on_launch");
      if (r && r.ok && r.shouldShow && r.milestone > 0) {
        setStarAskCount(r.milestone);
      }
    })();
  }, []);

  const handleStarLater = useCallback(() => {
    setStarAskCount(0);
    void launchStats("later");
  }, []);

  const handleStarDone = useCallback(() => {
    setStarAskCount(0);
    void launchStats("done");
  }, []);

  const handleStarOpenRepo = useCallback(() => {
    void (async () => {
      const r = await openUrl(APP_REPO_URL);
      if (!r.ok) {
        toast({
          title: "打开链接失败",
          description: r.message || "请检查系统默认浏览器设置",
          status: "error",
          duration: 3500,
          isClosable: true,
        });
        return;
      }
      setStarAskCount(0);
      void launchStats("opened");
    })();
  }, [toast]);

  useEffect(() => {
    (async () => {
      const v = await store.get<boolean>("nexbox_exit_minimize_pref");
      if (typeof v === "boolean") {
        setExitMinPref(v);
      } else {
        setExitMinPref(localStorage.getItem("nexbox_exit_minimize_pref") === "true");
      }
    })();
  }, []);

  useEffect(() => {
    const onExitRequest = () => setExitOpen(true);
    window.addEventListener("zeray-exit-request", onExitRequest);
    return () => window.removeEventListener("zeray-exit-request", onExitRequest);
  }, []);

  const handleExitCancel = useCallback(() => {
    setExitOpen(false);
    void win.cancelExit();
  }, []);

  const handleExitConfirm = useCallback(
    async (minimize: boolean, remember: boolean) => {
      setExitOpen(false);
      setExitMinPref(minimize);
      try {
        localStorage.setItem("nexbox_exit_minimize_pref", String(minimize));
        await store.set("nexbox_exit_minimize_pref", minimize);
        if (remember) {
          // 「不再提醒」= 把这次选择写进关闭行为；设置页的「关闭行为」会同步显示，
          // 改回「每次询问」即可恢复弹窗。
          const behavior = minimize ? "minimize" : "close";
          localStorage.setItem("nexbox_close_behavior", behavior);
          await store.set("nexbox_close_behavior", behavior);
        }
        // store.save() 在 browser-mock 中已真正落盘 设置.json 后才 resolve：
        // 必须等它写完再 confirmExit（confirmExit 会立即销毁 WebView，定时器不再执行）。
        await store.save();
      } catch {
        /* 本地缓存写入失败不阻止退出（后端 confirm_exit 仍会写 窗口设置.json） */
      }
      void win.confirmExit(minimize, remember);
    },
    []
  );

  // 切换页面时把主滚动容器复位到顶部。
  // MainLayout 在路由切换时不重新挂载，滚动容器是同一个 DOM，
  // 不复位的话「上一页滑到底 → 进新页面」会直接停在新页面底部。
  useLayoutEffect(() => {
    const el = document.getElementById("app-main-scroll");
    if (el) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    }
  }, [location.pathname]);

  // ── 时间变换壁纸：按当前时间选出生效分组 + 对应时间段的视频 ──
  // 精确对齐下一个时间段边界触发（边界可微调），同时最长 30 秒复查一次，
  // 兜底系统时间被手动修改 / 定时器漂移的情况。
  //
  // ⚠️ 不管当前是不是「时间变换」模式都持续校准 timeNow：
  // 以前只在 backgroundMode === "time" 时才更新，停在图片 / 预设 / 动态背景时
  // 跨过时间段后再切进时间变换，首帧会用过期的 timeNow 选出旧时段视频，
  // 先闪一下旧视频、还要白等 1.5 秒淡出才换到正确时段。
  const [timeNow, setTimeNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      const now = new Date();
      setTimeNow(now);
      // +60ms 确保已经真正跨过边界；最长 30 秒复查一次
      const delay = Math.min(msUntilNextTimePeriodChange(now, timeBgBoundaries) + 60, 30000);
      timer = window.setTimeout(schedule, Math.max(200, delay));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [timeBgBoundaries]);
  const activeTimeGroup = useMemo(
    () => pickActiveTimeBgGroup(timeBgGroups, timeBgActiveGroupId),
    [timeBgGroups, timeBgActiveGroupId]
  );
  const timeBgVideo = useMemo(
    () => (activeTimeGroup ? resolveTimeBgVideo(activeTimeGroup, timeNow, timeBgBoundaries) : null),
    [activeTimeGroup, timeNow, timeBgBoundaries]
  );

  const activeImage = customBgImages[activeBgIndex];
  // 背景图存的可能是「本地绝对路径」（新版复制方案）或「base64 dataURL」（旧数据），
  // backgroundAssetUrl 会把两种情况都转成浏览器能加载的 URL。
  const activeImageUrl = useMemo(() => backgroundAssetUrl(activeImage), [activeImage]);
  const showImageBg = backgroundMode === "image" && !!activeImageUrl;
  // videoFailed：当前视频解不了 → 视为「不该显示视频」（body 恢复底色，也不再每 500ms 催播）
  const showVideoBg =
    !videoFailed &&
    (backgroundMode === "dynamic"
      ? !!dynamicBgVideo
      : backgroundMode === "time"
        ? !!timeBgVideo
        : backgroundMode === "wallpaper"
          ? !!wallpaperEngineVideo
          : false);
  // 常驻 <video> 实际使用的源：离开视频模式时保留最后一个视频，
  // 切回时不用重新缓冲（沿用原先「元素常驻 DOM」的防卡顿设计）。
  const [retainedVideo, setRetainedVideo] = useState<string | null>(() => dynamicBgVideo);
  // retainedVideo 的同步镜像：淡出定时器里要判断「目标是否就是当前已加载的视频」
  const retainedVideoRef = useRef<string | null>(dynamicBgVideo);
  useEffect(() => {
    retainedVideoRef.current = retainedVideo;
  }, [retainedVideo]);

  // 删除已下载壁纸前，背景上下文会广播 bg-video-release：若常驻 <video>（含切到静态背景后
  // 隐藏缓存的那份）正占用该文件，立刻卸载释放 Windows 文件句柄，否则后端删文件会被占用卡住。
  useEffect(() => {
    const onRelease = (e: Event) => {
      const key = (e as CustomEvent<{ key?: string }>).detail?.key;
      if (!key) return;
      if (retainedVideoRef.current === key) {
        retainedVideoRef.current = null;
        setRetainedVideo(null);
      }
    };
    window.addEventListener("bg-video-release", onRelease);
    return () => window.removeEventListener("bg-video-release", onRelease);
  }, []);

  // 背景视频压缩完成后（bg-video-restore）：若当前处于视频背景模式、常驻 <video> 已被释放，
  // 按当前模式重新挂载播放新文件（路径不变，本地服务 no-store，重新加载即读到压缩后的视频）。
  useEffect(() => {
    const onRestore = () => {
      if (backgroundMode === "dynamic" && dynamicBgVideo && !isVideoCompressingKey(dynamicBgVideo)) {
        setRetainedVideo(dynamicBgVideo);
      } else if (backgroundMode === "wallpaper" && wallpaperEngineVideo && !isVideoCompressingKey(wallpaperEngineVideo)) {
        setRetainedVideo(wallpaperEngineVideo);
      } else if (backgroundMode === "time" && timeBgVideo && !isVideoCompressingKey(timeBgVideo)) {
        setRetainedVideo(timeBgVideo);
      }
    };
    window.addEventListener("bg-video-restore", onRestore);
    return () => window.removeEventListener("bg-video-restore", onRestore);
  }, [backgroundMode, dynamicBgVideo, wallpaperEngineVideo, timeBgVideo]);

  // ── 时间变换的 3 秒切换动画 ──
  // out：旧视频 100% → 0%（1.5s 淡出）；in：新视频 0% → 100%（1.5s 淡入）；idle：普通 0.6s 淡入
  const [timeSwitchPhase, setTimeSwitchPhase] = useState<"idle" | "out" | "in">("idle");
  const timeSwitchTimerRef = useRef<number | null>(null);
  const pendingTimeVideoRef = useRef<string | null>(null);
  const lastTimeVideoRef = useRef<string | null>(null);

  const clearTimeSwitchTimer = useCallback(() => {
    if (timeSwitchTimerRef.current !== null) {
      window.clearTimeout(timeSwitchTimerRef.current);
      timeSwitchTimerRef.current = null;
    }
  }, []);

  const startTimeSwitch = useCallback((nextVideo: string) => {
    clearTimeSwitchTimer();
    pendingTimeVideoRef.current = nextVideo;
    setTimeSwitchPhase("out"); // 先让旧视频淡出到 0
    timeSwitchTimerRef.current = window.setTimeout(() => {
      timeSwitchTimerRef.current = null;
      const target = pendingTimeVideoRef.current;
      pendingTimeVideoRef.current = null;
      if (target) {
        if (target !== retainedVideoRef.current) {
          // 同一批更新里把 videoReady 置 false：新视频加载完成前保持 0 可见度，避免闪一下
          setVideoReady(false);
          setRetainedVideo(target);
          retainedVideoRef.current = target;
        }
        // 目标就是当前常驻视频（例如淡出途中又切回原视频）：不重置 videoReady，
        // 直接把可见度淡回 1 即可，否则等不到新的加载事件会一直停在全透明
      }
      setTimeSwitchPhase("in"); // 新视频就绪后从 0 淡入到 100%
    }, TIME_SWITCH_FADE_MS);
  }, [clearTimeSwitchTimer]);

  // 时间变换：目标视频变化时走「旧视频淡出 → 换源 → 新视频淡入」（合计 3 秒）
  useEffect(() => {
    if (backgroundMode === "time") {
      const next = timeBgVideo;
      const prev = lastTimeVideoRef.current;
      if (!next) {
        // 没有可用视频：取消正在进行的切换，并清掉残留视频（不然隐藏的 <video>
        // 会继续留在 DOM 里，既占内存又可能被标题取色逻辑误采样）
        clearTimeSwitchTimer();
        pendingTimeVideoRef.current = null;
        setTimeSwitchPhase("idle");
        setRetainedVideo(null);
        retainedVideoRef.current = null;
      } else if (prev && prev !== next) {
        if (!isVideoCompressingKey(next)) startTimeSwitch(next);
      } else if (!prev) {
        // 首次进入时间变换 / 之前没有可用视频：直接换源，普通淡入
        if (!isVideoCompressingKey(next)) setRetainedVideo(next);
      }
      lastTimeVideoRef.current = next;
    } else {
      lastTimeVideoRef.current = null;
      clearTimeSwitchTimer();
      pendingTimeVideoRef.current = null;
      setTimeSwitchPhase("idle");
      if (backgroundMode === "dynamic" && dynamicBgVideo) {
        // 目标正被压缩（例如轮播切到压缩队列里的视频）：保持已释放状态，不挂载 <video> 抢句柄
        if (!isVideoCompressingKey(dynamicBgVideo)) setRetainedVideo(dynamicBgVideo);
      } else if (backgroundMode === "wallpaper" && wallpaperEngineVideo) {
        if (!isVideoCompressingKey(wallpaperEngineVideo)) setRetainedVideo(wallpaperEngineVideo);
      }
    }
  }, [backgroundMode, timeBgVideo, dynamicBgVideo, wallpaperEngineVideo, startTimeSwitch, clearTimeSwitchTimer]);

  // 「in」阶段：新视频加载好后 1.5s 淡入完成，恢复普通切换时长
  useEffect(() => {
    if (timeSwitchPhase !== "in") return;
    if (!(showVideoBg && videoReady)) return;
    const timer = window.setTimeout(() => setTimeSwitchPhase("idle"), TIME_SWITCH_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [timeSwitchPhase, showVideoBg, videoReady]);

  // 卸载时清掉切换定时器
  useEffect(() => () => clearTimeSwitchTimer(), [clearTimeSwitchTimer]);

  // 换视频源后重新等待新视频加载完成，加载好再淡入
  useEffect(() => {
    setVideoReady(false);
    // 换了新视频（比如设置页重新选了转码后的副本）：清掉上一个视频的失败态，重新给它机会
    setVideoFailed(false);
    videoErrorToastRef.current = "";
    videoAttemptRef.current = 0;
    setVideoAttempt(0);
    if (videoRetryTimerRef.current !== null) {
      window.clearTimeout(videoRetryTimerRef.current);
      videoRetryTimerRef.current = null;
    }
  }, [retainedVideo]);
  // 从静态背景切回视频背景时，给视频一次重新尝试的机会。
  // 视频连续失败后 videoFailed=true；若切回的是同一个视频，retainedVideo 不变
  // （setState 相同值不会触发上面的清理 effect），不清掉失败态就会一直停在
  // 预设壁纸兜底，只能换视频或重启才能恢复。
  const wasVideoModeRef = useRef<boolean>(
    backgroundMode === "dynamic" || backgroundMode === "time" || backgroundMode === "wallpaper"
  );
  useEffect(() => {
    const isVideoMode =
      backgroundMode === "dynamic" || backgroundMode === "time" || backgroundMode === "wallpaper";
    const enteredVideoMode = isVideoMode && !wasVideoModeRef.current;
    wasVideoModeRef.current = isVideoMode;
    if (!enteredVideoMode) return;
    setVideoFailed(false);
    videoErrorToastRef.current = "";
    videoAttemptRef.current = 0;
    setVideoAttempt(0);
    if (videoRetryTimerRef.current !== null) {
      window.clearTimeout(videoRetryTimerRef.current);
      videoRetryTimerRef.current = null;
    }
  }, [backgroundMode]);
  // 卸载时清掉重试定时器，避免对着已卸载的 video 重试
  useEffect(() => {
    return () => {
      if (videoRetryTimerRef.current !== null) {
        window.clearTimeout(videoRetryTimerRef.current);
        videoRetryTimerRef.current = null;
      }
    };
  }, []);
  const videoSrc = useMemo(() => {
    if (!retainedVideo) return null;
    // 已下载进程序 wallpapers/ 的工坊壁纸：标识形如 wpdl://<相对文件名>
    if (retainedVideo.startsWith("wpdl://")) {
      return downloadedWallpaperUrl(retainedVideo.slice("wpdl://".length));
    }
    // 工坊视频壁纸走只读 /workshop-wallpapers 路由（按已保存的工坊壁纸列表判断路径来源）
    const isWorkshopVideo = wallpaperEngineItems.some((it) => it.path === retainedVideo);
    return isWorkshopVideo ? workshopWallpaperUrl(retainedVideo) : backgroundAssetUrl(retainedVideo);
  }, [retainedVideo, wallpaperEngineItems]);

  // 用媒体时间累计完整播放和本轮进度，缓冲、暂停不消耗用户的播放秒数。
  const rotationVideo = backgroundMode === "dynamic" ? dynamicBgVideo : wallpaperEngineVideo;
  const rotating = showVideoBg && retainedVideo === rotationVideo ? activeRotation : null;
  const elapsed = useRef(0);
  const switching = useRef(false);
  useEffect(() => {
    elapsed.current = -(videoRef.current?.currentTime || 0);
    switching.current = false;
  }, [videoSrc, videoAttempt, rotating]);
  const handleRotation = (video: HTMLVideoElement, ended: boolean) => {
    if (!rotating || video !== videoRef.current || switching.current) return;
    // 最后一帧的 timeupdate 紧接着会收到 ended，交给后者统一处理。
    if (!ended && video.ended) return;
    const progress = elapsed.current + video.currentTime;
    if (rotating.trigger === "ended" ? ended : progress + 0.001 >= rotating.seconds) {
      if (advanceWallpaper()) {
        switching.current = true;
        return;
      }
    }
    if (ended) {
      elapsed.current = progress;
      video.currentTime = 0;
      if (!document.hidden) void video.play().catch(() => {});
    }
  };

  // 把当前真正显示中的背景 <video> 交给全局音频上下文：
  // 控制静音 / 0-200% 增益 / MP4 自带音乐播放。切到静态背景时显存元素仍常驻 DOM 但已隐藏，
  // 必须传 null，否则「MP4 自带音乐」会误以为有视频可播（点播放毫无反应且不弹提示）。
  useEffect(() => {
    registerBackgroundVideo(showVideoBg ? videoRef.current : null);
    return () => registerBackgroundVideo(null);
  }, [showVideoBg, videoSrc, videoAttempt, registerBackgroundVideo]);

  /**
   * 背景视频加载 / 解码失败的处理。
   *
   * GPU 进程异常（驱动崩溃）或解码链路断开时 <video> 会触发 error；以前直接
   * 永久停在失败态，界面就会一直黑屏，只能重启程序。这里先延迟重建 <video>
   * 自动重试若干次（换 key 重新加载），连续失败才置 videoFailed，由预设壁纸
   * 兜底层接管显示，避免全黑且不改动用户设置。
   */
  const handleVideoError = useCallback(() => {
    const err = videoRef.current?.error;
    console.error("[背景视频] 加载失败：", err?.code, err?.message, videoSrc);
    setVideoReady(false);
    const srcKey = videoSrc ?? "";
    if (srcKey && videoErrorToastRef.current !== srcKey) {
      videoErrorToastRef.current = srcKey;
      toast({
        title: "背景视频播放异常",
        description:
          "视频加载或解码失败，可能是显卡驱动渲染异常或视频文件损坏。程序正在自动重试；若持续失败会临时显示预设壁纸（不会改动你的背景设置）。也可以到 设置 → 外观 重新选择背景视频。",
        status: "warning",
        duration: 8000,
        isClosable: true,
      });
    }
    if (videoRetryTimerRef.current !== null) return;
    if (videoAttemptRef.current >= MAX_BG_VIDEO_RETRIES) {
      setVideoFailed(true);
      return;
    }
    videoRetryTimerRef.current = window.setTimeout(() => {
      videoRetryTimerRef.current = null;
      videoAttemptRef.current += 1;
      setVideoAttempt(videoAttemptRef.current);
    }, 1200);
  }, [videoSrc, toast]);

  /**
   * 视频背景「卡住自愈」。
   *
   * 触发场景（用户实测遇到过其中至少一种）：
   * - 视频播到某个位置解码卡住（stalled）
   * - WebView2 主动挂起后台媒体（suspend）
   * - 窗口恢复后浏览器把 video 置为 paused，但没人再调 play()
   * - 大文件流式加载时服务器响应慢，触发暂停
   *
   * 处理方式：只要「当前应该显示动态背景 + 窗口可见 + 确实处于暂停」就重新 play()。
   * 用 250ms 防抖避免事件风暴（suspend/stalled 可能连续触发）。
   */
  /**
   * 「当前是否应该显示动态背景」的最新值。
   *
   * 为什么用 ref：`resumeBackgroundVideo` 是在事件回调里跑的（onPause/onStalled），
   * 用闭包里的 showVideoBg 会拿到旧值。而 `<video>` 元素现在是**常驻 DOM** 的
   * （不随壁纸切换卸载），所以这个 ref 不会因为「元素重建」而错位，可以安全使用。
   *
   * ⚠️ 必须检查它：切到别的壁纸时 effect 会 pause()，pause 又触发 onPause，
   * 若自愈逻辑不判断就直接 play()，视频会在后台持续解码 —— 白烧 CPU。
   */
  const showVideoBgRef = useRef(showVideoBg);
  useEffect(() => {
    showVideoBgRef.current = showVideoBg;
  }, [showVideoBg]);

  const resumeTimerRef = useRef<number | null>(null);
  const resumeBackgroundVideo = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
    }
    resumeTimerRef.current = window.setTimeout(() => {
      resumeTimerRef.current = null;
      const video = videoRef.current;
      if (!video) return;

      // 当前不该显示动态背景（用户切到预设/图片壁纸）→ 不要拉起播放
      if (!showVideoBgRef.current) return;
      // 窗口不可见（最小化/托盘）→ 也别播
      if (document.hidden || document.body.classList.contains("studio-quiet")) return;
      // 已经在播就不用管（paused=false 且没 ended）
      if (!video.paused && !video.ended) return;

      // 播到末尾（loop 生效前的一瞬间）也拉一下
      if (video.ended && !video.loop) return;
      if (video.ended && video.loop) {
        video.currentTime = 0;
      }
      const p = video.play();
      if (p && typeof p.catch === "function") {
        p.catch((err) => {
          console.warn("[背景视频] 自愈重播失败：", err?.name, err?.message);
        });
      }
    }, 250);
  }, []);

  // Chakra 的全屏弹层会把壁纸所在分支标为 data-aria-hidden，关闭时再移除。
  // 某些 WebView2 合成器在切换这个层时不再提交新视频帧，paused 却仍是 false。
  // 只在层切换后检查（平时零轮询）；正常出帧、后台、切换壁纸和游戏静默都不干预。
  useEffect(() => {
    const v = videoRef.current;
    if (!showVideoBg || !v) return;

    let timer = 0;
    let frame = 0;
    let watching = false;
    let restore: (() => void) | undefined;
    const eligible = () =>
      v === videoRef.current && showVideoBgRef.current && !document.hidden &&
      !document.body.classList.contains("studio-quiet") && !v.error && !v.ended;
    const stop = () => {
      window.clearTimeout(timer);
      if (watching) v.cancelVideoFrameCallback(frame);
      watching = false;
    };
    const cleanupRestore = () => {
      if (restore) v.removeEventListener("loadedmetadata", restore);
      restore = undefined;
    };
    // 先用保留进度的 seek 唤醒解码器；确实仍无新帧才重载同一个本地媒体。
    const probe = (afterSeek: boolean) => {
      if (!eligible() || (!afterSeek && (v.seeking || v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA))) return;
      const time = v.currentTime;
      const src = v.currentSrc;
      const hasFrameCallback = typeof v.requestVideoFrameCallback === "function";
      if (hasFrameCallback) {
        watching = true;
        // 单次 seek 即使没恢复连续播放，也可能恰好提交一帧；必须见到不同媒体时间的两帧。
        let firstTime: number | undefined;
        const sample: VideoFrameRequestCallback = (_, meta) => {
          if (firstTime !== undefined && meta.mediaTime !== firstTime) {
            watching = false;
            window.clearTimeout(timer);
          } else {
            firstTime = meta.mediaTime;
            frame = v.requestVideoFrameCallback(sample);
          }
        };
        frame = v.requestVideoFrameCallback(sample);
      }
      timer = window.setTimeout(() => {
        stop();
        if (!eligible() || v.currentSrc !== src ||
            (!afterSeek && (v.seeking || v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA))) return;
        if (!hasFrameCallback && Math.abs(v.currentTime - time) > 0.04) return;
        if (!afterSeek) {
          // 不从头播放，不改变静音/音量，也不重新选择壁纸。
          if (v.seekable.length) v.currentTime = v.currentTime;
          void v.play().catch(() => {});
          timer = window.setTimeout(() => probe(true), 450);
        } else {
          const position = v.currentTime;
          cleanupRestore();
          restore = () => {
            cleanupRestore();
            if (!eligible() || v.currentSrc !== src) return;
            if (Number.isFinite(v.duration) && position > 0 && position < v.duration)
              v.currentTime = position;
            void v.play().catch(() => {});
          };
          v.addEventListener("loadedmetadata", restore, { once: true });
          v.load();
        }
      }, 2000);
    };
    const changed = () => {
      stop();
      if (eligible()) timer = window.setTimeout(() => probe(false), 400);
    };
    const observer = new MutationObserver(changed);
    for (let node = v.parentElement; node; node = node.parentElement)
      observer.observe(node, { attributes: true, attributeFilter: ["data-aria-hidden"] });
    return () => {
      observer.disconnect();
      stop();
      cleanupRestore();
    };
  }, [showVideoBg, videoSrc, videoAttempt]);

  // 组件卸载时清掉自愈定时器，避免对着已卸载的 video 调 play()
  useEffect(() => {
    return () => {
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
    };
  }, []);

  // 背景交叉淡化
  interface BgLayer {
    url: string;
    id: number;
    fading: boolean;
  }
  const [bgLayers, setBgLayers] = useState<BgLayer[]>([]);

  useEffect(() => {
    const src = showImageBg ? activeImageUrl : null;

    if (!src) {
      setBgLayers([]);
      return;
    }

    const newId = ++idCounter.current;

    setBgLayers((prev) => [
      ...prev.map((l) => ({ ...l, fading: true })),
      { url: src, id: newId, fading: false },
    ]);

    // 动画完成后移除旧的图层
    const timer = setTimeout(() => {
      setBgLayers((prev) => prev.filter((l) => l.id === newId));
    }, 600);

    return () => clearTimeout(timer);
  }, [showImageBg, activeBgIndex, activeImageUrl]);

  /**
   * 视频播放调度：显示时播放、隐藏时暂停。
   *
   * ⚠️ `<video>` 元素**不随壁纸切换卸载**（见 JSX 里的说明），所以这里
   * 不需要「重新加载」，只要在显示/隐藏之间切换 play/pause 即可。
   * 这样切回动态背景时是**接着上次的播放进度继续**，不用重新缓冲 87MB 视频，
   * 也就不会卡在 readyState=2 的冻帧状态。
   */
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    if (!showVideoBg) {
      // 切到别的壁纸：暂停省 CPU，但元素留在 DOM 里保住已缓冲的数据
      v.pause();
      return;
    }

    // 切回动态背景（或首次显示）：确保在播
    if (!document.hidden && v.paused) {
      v.play().catch((err) => {
        console.warn("[背景视频] 播放被拒：", err?.name);
      });
    }

    // 兜底：如果元素停在不完整的状态（readyState < 3 且解码帧不动），
    // 主动催一次——只改播放位置不动 src，避免重新下载。
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = videoRef.current;
      if (!el || !showVideoBg) {
        window.clearInterval(timer);
        return;
      }
      // readyState >= 3 表示有足够的后续数据，正常播放中
      if (el.readyState >= 3) {
        setVideoReady(true);
        if (el.paused && !document.hidden) {
          el.play().catch(() => {});
        }
        window.clearInterval(timer);
        return;
      }
      // 卡住了：轻推一下播放位置，促使浏览器继续拉流（不重新 load）
      if (tries % 6 === 0) {
        try {
          el.currentTime = el.currentTime + 0.01;
        } catch {
          /* 忽略 */
        }
        if (el.paused && !document.hidden) el.play().catch(() => {});
      }
      if (++tries > 30) window.clearInterval(timer);
    }, 500);

    return () => window.clearInterval(timer);
  }, [showVideoBg, videoSrc]);

  useEffect(() => {
    let bgColorToUse = bgColor;

    if (showImageBg || showVideoBg) {
      bgColorToUse = "transparent";
    }

    document.body.style.backgroundColor = bgColorToUse;

    return () => {
      document.body.style.backgroundColor = "";
    };
  }, [showImageBg, showVideoBg, bgColor]);

  // 说明：这里原来还有一个「只要 dynamicBgVideo 存在就 play()」的 effect。
  // 它和新写的播放调度 effect 冲突 —— 用户切到预设壁纸时，
  // 调度 effect 刚 pause() 完，这个 effect 又把视频播起来，
  // 结果是「壁纸已经换掉了，视频还在后台解码」白白烧 CPU（实测帧增量 93）。
  // 播放/暂停现在统一由下面那个 [showVideoBg, videoSrc] 的 effect 负责，已删除。

  // 窗口最小化 / 隐藏到托盘时自动暂停动态背景视频，减少 CPU 占用；
  // 恢复显示后自动继续播放。标准 Web API visibilitychange 覆盖最小化场景。
  useEffect(() => {
    /**
     * 窗口可见性变化：隐藏时暂停视频、恢复时继续播放。
     *
     * ⚠️ 三个坑（都会让视频「卡住不动」）：
     * 1. **不能给 body 设 `content-visibility: hidden`**。它会让浏览器跳过整个
     *    body 的渲染（含 <video>），恢复成 "" 后视频解码器已进入惰性状态，
     *    有的 WebView2 版本不会自动恢复解码，画面就永久冻住。
     *    省 GPU 的做法改成就暂停视频本身即可，成本更低、副作用更小。
     * 2. **恢复播放必须真的调 play() 并处理 Promise**。play() 会因为
     *    「页面不可见 / 自动播放策略」被拒绝，静默 catch 掉就永远不播了。
     * 3. 恢复时不能因为 `showVideoBgRef.current` 为假就 return ——
     *    那样「先暂停 → 切走 → 切回」的路径永远恢复不了视频。
     */
    const applyVisibility = (visible: boolean) => {
      const video = videoRef.current;
      if (!video) return;

      if (!visible) {
        video.pause();
        return;
      }

      // 恢复：只有当前确实该显示动态背景才播放。
      // 元素现在是常驻 DOM 的，所以必须查 ref 判断「用户是不是切到别的壁纸了」，
      // 否则窗口最小化再恢复会强行播起来一个本该隐藏的视频。
      if (!showVideoBgRef.current) return;

      const tryPlay = (retriesLeft: number) => {
        // document.hidden 为真时浏览器会拒绝 play()，等可见了再试
        if (document.hidden) {
          if (retriesLeft > 0) {
            window.setTimeout(() => tryPlay(retriesLeft - 1), 200);
          }
          return;
        }
        const p = video.play();
        if (p && typeof p.catch === "function") {
          p.catch((err) => {
            // NotAllowedError / AbortError：稍后重试几次，别一次失败就永久卡住
            console.warn("[背景视频] play() 失败：", err?.name, err?.message);
            if (retriesLeft > 0) {
              window.setTimeout(() => tryPlay(retriesLeft - 1), 300);
            }
          });
        }
      };
      tryPlay(3);
    };

    const onVisibilityChange = () => applyVisibility(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  // 顶部导航栏模式下，body 不滚动，内容区域自行管理滚动
  useEffect(() => {
    if (navPosition === "top") {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [navPosition]);

  // 果冻弹跳效果开关：在 body 上添加/移除 class，供全局 CSS 使用
  useEffect(() => {
    if (jellyBounceEnabled) {
      document.body.classList.add("jelly-bounce-enabled");
    } else {
      document.body.classList.remove("jelly-bounce-enabled");
      document.body.classList.remove("jelly-bounce-active");
    }
    return () => {
      document.body.classList.remove("jelly-bounce-enabled");
      document.body.classList.remove("jelly-bounce-active");
    };
  }, [jellyBounceEnabled]);

  // 路由切换时触发果冻弹跳动画：在 body 添加 .jelly-bounce-active，
  // 所有带 jelly-bounce-* className 的元素会播放动画。动画时长后移除 class。
  // 这样异步加载的内容（如三角洲改枪码列表）不会在挂载时触发动画，避免布局跳动。
  useEffect(() => {
    if (!jellyBounceEnabled) return;
    // 移除再添加以重新触发 CSS animation
    document.body.classList.remove("jelly-bounce-active");
    void document.body.offsetWidth; // 强制 reflow
    document.body.classList.add("jelly-bounce-active");
    const timer = setTimeout(() => {
      document.body.classList.remove("jelly-bounce-active");
    }, 700);
    return () => {
      clearTimeout(timer);
      document.body.classList.remove("jelly-bounce-active");
    };
  }, [location.pathname, jellyBounceEnabled]);

  const isNavTop = navPosition === "top";

  return (
    <Box
      position="relative"
      minHeight="100vh"
      bg="transparent"
    >
      {/* 背景交叉淡化层：用 <img> 而非 CSS background-image，
          原因：CSS value 有约 2MB 上限，大图 data URL 会被截断导致黑色 */}
      <Box sx={{
        "@keyframes bgFadeIn": {
          from: { opacity: 0 },
          to: { opacity: 1 },
        },
      }}>
        {bgLayers.map((layer) => (
          <Box
            key={layer.id}
            position="fixed"
            top={0}
            left={0}
            right={0}
            bottom={0}
            zIndex={0}
            opacity={layer.fading ? 0 : 1}
            overflow="hidden"
            transition={layer.fading ? "opacity 0.5s ease-in-out" : undefined}
            animation={!layer.fading ? "bgFadeIn 0.5s ease-in-out" : undefined}
          >
            <img
              src={layer.url}
              alt=""
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                display: "block",
                filter: backgroundBlur > 0 ? `blur(${backgroundBlur}px)` : undefined,
                willChange: backgroundBlur > 0 ? "filter" : undefined,
              }}
            />
          </Box>
        ))}
      </Box>
      {/*
        ⚠️ 条件必须是 `retainedVideo`（有没有视频文件），**不能是 `showVideoBg`**（当前是否显示）。
        用 showVideoBg 会导致：切到预设壁纸 → <video> 被卸载 → 切回动态/时间变换背景时
        重新挂载并重新缓冲视频 → 卡在 readyState=2（只有第一帧，解码帧不再增长）
        → 用户看到「切回后壁纸停住」（实测复现过）。

        现在改成：有视频就常驻 DOM，切走时只是 opacity:0 + visibility:hidden + pause()。
        切回来时直接 play() 就能接着放，不用重新加载。
      */}
      {retainedVideo && (
        <Box
          position="fixed"
          top={0}
          left={0}
          right={0}
          bottom={0}
          zIndex={0}
          overflow="hidden"
          opacity={showVideoBg && videoReady && timeSwitchPhase !== "out" ? 1 : 0}
          // visibility 而非 display：display:none 会让部分 WebView2 版本
          // 把视频降级为惰性解码，切回来时同样卡住；visibility 不触发这种降级。
          visibility={showVideoBg ? "visible" : "hidden"}
          pointerEvents="none"
          // 时间变换切换：淡出/淡入各 1.5s（合计 3s）；其余情况保持原来的 0.6s 淡入
          transition={
            timeSwitchPhase === "idle"
              ? "opacity 0.6s ease-in"
              : `opacity ${TIME_SWITCH_FADE_MS / 1000}s ease-in-out`
          }
        >
          <video
            ref={videoRef}
            data-app-bg-video="1"
            // key 跟 src + 重试次数绑定：换视频或失败重试时才重建，其余情况保持同一个元素（不重新加载）
            key={`${videoSrc ?? "no-video"}-${videoAttempt}`}
            src={videoSrc!}
            autoPlay
            muted
            loop={!rotating}
            onTimeUpdate={(event) => handleRotation(event.currentTarget, false)}
            onEnded={(event) => handleRotation(event.currentTarget, true)}
            playsInline
            preload="auto"
            // 多个事件都标记「可显示」：只靠 onLoadedData 一个事件太脆，
            // 某些情况下（seek / 快速切页 / 已缓存）它不会再触发，
            // 视频就永远停在 opacity:0 看不见。
            onLoadedData={() => setVideoReady(true)}
            onCanPlay={() => setVideoReady(true)}
            onPlaying={() => setVideoReady(true)}
            // 卡住自愈：stalled（网络/解码卡住）、suspend（浏览器主动挂起）、
            // pause（被意外暂停）这几种情况，只要当前该播就再拉起来。
            // 不加这个的话，一次卡顿就可能永久停在那一帧（用户实测踩过）。
            onStalled={resumeBackgroundVideo}
            onSuspend={resumeBackgroundVideo}
            onPause={resumeBackgroundVideo}
            onError={handleVideoError}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              filter: backgroundBlur > 0 ? `blur(${backgroundBlur}px)` : undefined,
            }}
          />
        </Box>
      )}
      <TitleBar />
      <Sidebar />
      <Box 
        id="app-main-scroll"
        tabIndex={-1}
        outline="none"
        position="relative"
        zIndex={1}
        ml={isNavTop ? 0 : "96px"}
        pt={isNavTop ? "120px" : "56px"}
        pb={8}
        transition="margin 0.4s cubic-bezier(0.4, 0, 0.2, 1), padding 0.4s cubic-bezier(0.4, 0, 0.2, 1)"
        px={8} 
        pr="40px" 
        overflowY="auto"
        overflowX="hidden"
        h="calc(100vh)"
        sx={{
          scrollbarGutter: "stable",
          "&::-webkit-scrollbar": {
            width: "6px",
            height: "6px",
          },
          "&::-webkit-scrollbar-track": {
            background: "transparent",
            margin: "10px 0",
          },
          "&::-webkit-scrollbar-thumb": {
            background: config.primaryColor,
            borderRadius: "3px",
            minHeight: "40px",
          },
          "&::-webkit-scrollbar-thumb:hover": {
            background: config.primaryColor,
            opacity: 0.8,
            filter: "brightness(0.9)",
          },
        }}
      >
        <Box position="relative" minHeight="100%">
          {children}
        </Box>
      </Box>
      <FloatingScrollbar targetId="app-main-scroll" />
      <ExitConfirmDialog
        isOpen={exitOpen}
        initialMinimize={exitMinPref}
        onCancel={handleExitCancel}
        onConfirm={(m, r) => {
          void handleExitConfirm(m, r);
        }}
      />
      <StarAskDialog
        isOpen={starAskCount > 0}
        count={starAskCount}
        onLater={handleStarLater}
        onDone={handleStarDone}
        onOpenRepo={handleStarOpenRepo}
      />
    </Box>
  );
}
