import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
import { useDynamicIsland } from "@/components/ui/dynamic-island";
import {
  LuMonitor,
  LuInfo,
  LuSettings,
  LuCheck,
  LuUpload,
  LuDownload,
  LuX,
  LuPalette,
  LuSlidersHorizontal,
  LuPencil,
  LuPlus,
  LuRotateCcw,
  LuLayers,
  LuChevronDown,
  LuTrash2,
  LuMusic,
  LuGauge,
} from "react-icons/lu";
import { useState, useRef, useEffect, useMemo, lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useBackground, MAX_BG_IMAGES, MAX_BG_VIDEOS } from "@/contexts/background-context";
import { useThemeColor } from "@/contexts/theme-color-context";
import { useThemeMode } from "@/contexts/theme-mode-context";
import { useFont } from "@/contexts/font-context";
import { PRESET_COLORS, hexToRgba } from "@/lib/color-utils";
import {
  TIME_PERIODS,
  getTimePeriodKey,
  getTimePeriodRangeLabel,
  isTimeBgGroupComplete,
  msUntilNextTimePeriodChange,
  pickActiveTimeBgGroup,
  type TimeBgGroup,
  type TimePeriodKey,
} from "@/lib/time-background";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { LiquidGlassButton } from "@/components/special/liquid-glass-button";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { WallpaperThumb } from "@/components/ui/wallpaper-thumb";
import { CustomSelect } from "@/components/special/custom-select";
import { store } from "@/lib/store";
import { cmv } from "@/lib/cmv";
import { useIslandMusicResident } from "@/lib/music-island-setting";
import { useFullscreenSettings, hydrateFullscreenSettings } from "@/lib/fullscreen";
import {
  useWallpaperDownloads,
  beginWallpaperDownload,
  cancelWallpaperDownloadTask,
} from "@/lib/wallpaper-downloads";
import {
  useTrayMenuConfig,
  hydrateTrayMenuConfig,
  getTrayMenuConfigSnapshot,
  TRAY_MENU_CUSTOM_LIMIT,
  TRAY_MENU_GROUP_LIMIT,
} from "@/lib/tray-menu-config";
import { loadLaunchers } from "@/lib/launchers";
import {
  pickBackgroundFile,
  copyBackgroundAsset,
  deleteBackgroundAsset,
  backgroundAssetUrl,
  workshopWallpaperUrl,
  downloadedWallpaperUrl,
  scanWallpaperEngine,
  type DownloadedWallpaper,
  pickAndCopyAudioFile,
  pickAndCopyAudioFolder,
  deleteAudioAsset,
  getAppIcon,
  setAppIcon,
  resetAppIcon,
  getAutoStart,
  setAutoStart as applyAutoStart,
  openUrl,
  setAppDisplayName,
} from "@/lib/native-bridge";
import { APP_DISPLAY_NAME_STORE_KEY } from "./settings-keys";
import { ThemeColorSettings } from "./theme-color-settings";
import { BgTimeBackground } from "./appearance/time-background";
import { BgMixedVideoTime } from "./appearance/mixed-video-time";
import { BgDynamicVideo } from "./appearance/dynamic-video";
import { BgPart2 } from "./appearance/part-2";
import { BgModeButtons } from "./appearance/mode-buttons";
import { DownloadedWallpapersSection } from "./appearance/downloaded-wallpapers-section";
import { WallpaperEngineSection } from "./appearance/wallpaper-engine-section";
import { BackgroundWallpaperSection } from "./appearance/background-section";
import { GlassStyleSection } from "./appearance/glass-style-section";
import { AppNameTraySection } from "./appearance/app-name-tray-section";
import { ThemeFontSection } from "./appearance/theme-font-section";
import { IslandFullscreenSection } from "./appearance/island-fullscreen-section";

export function AppearanceSettings() {
  const { t } = useTranslation();
  const { getActiveColor } = useThemeColor();
  const { font, setFont, fontOptions, importCustomFont, removeCustomFont, importing } = useFont();
  const {
    backgroundMode,
    customBgImages,
    activeBgIndex,
    dynamicBgVideo,
    dynamicBgVideos,
    activeDynamicVideoIndex,
    wallpaperEngineEnabled,
    wallpaperEngineInstalled,
    wallpaperEngineItems,
    activeWallpaperEngineIndex,
    setWallpaperEngineEnabled,
    setWallpaperEngineItems,
    setActiveWallpaperEngineIndex,
    downloadedWallpapers,
    downloadedWallpaperEnabled,
    activeDownloadedIndex,
    wallpaperUsesDownloaded,
    setDownloadedWallpaperEnabled,
    setActiveDownloadedIndex,
    deleteDownloadedWallpaper,
    setBackgroundMode,
    addCustomBgImage,
    removeCustomBgImage,
    setActiveBgIndex,
    addDynamicBgVideo,
    removeDynamicBgVideo,
    setActiveDynamicVideoIndex,
    liquidGlassEnabled,
    glassStyle,
    setGlassStyle,
    liquidGlassBlur,
    setLiquidGlassBlur,
    islandLiquidGlassEnabled,
    setIslandLiquidGlassEnabled,
    islandGlassMode,
    setIslandGlassMode,
    backgroundBlur,
    setBackgroundBlur,
    carouselEnabled,
    setCarouselEnabled,
    jellyBounceEnabled,
    setJellyBounceEnabled,
    timeBgGroups,
    timeBgActiveGroupId,
    timeBgBoundaries,
    addTimeBgGroup,
    renameTimeBgGroup,
    setTimeBgGroupVideo,
    removeTimeBgGroupVideo,
    deleteTimeBgGroup,
    setTimeBgActiveGroupId,
    setTimeBgBoundary,
  } = useBackground();
  // 灵动岛常驻（外观页最顶部）：播放候选音乐时顶部常驻歌名 / 时间 / 三条杠
  const [islandMusicResidentEnabled, setIslandMusicResidentEnabled] = useIslandMusicResident();
  // 全屏功能（外观页，灵动岛常驻下方）
  const [fullscreenSettings, fullscreenActions] = useFullscreenSettings();
  const [fullscreenBusy, setFullscreenBusy] = useState(false);
  useEffect(() => {
    void hydrateFullscreenSettings();
  }, []);
  const handleToggleFullscreen = async () => {
    if (fullscreenBusy) return;
    setFullscreenBusy(true);
    try {
      const r = await fullscreenActions.setEnabled(!fullscreenSettings.enabled);
      if (!r.ok) {
        toast({
          title: "切换全屏失败",
          description: r.message || "无法切换全屏",
          status: "error",
          duration: 4000,
          isClosable: true,
        });
      }
    } finally {
      setFullscreenBusy(false);
    }
  };
  // 已下载工坊壁纸：下载任务状态（模块级 store，切到别的页面下载也不中断）
  const wallpaperDownloads = useWallpaperDownloads();
  const downloadedBySource = useMemo(() => {
    const map = new Map<string, DownloadedWallpaper>();
    for (const it of downloadedWallpapers) {
      if (it.sourcePath) map.set(it.sourcePath.toLowerCase(), it);
    }
    return map;
  }, [downloadedWallpapers]);
  const [deletingDownloaded, setDeletingDownloaded] = useState<Record<string, boolean>>({});
  const handleDeleteDownloadedWallpaper = async (item: DownloadedWallpaper) => {
    if (deletingDownloaded[item.file]) return;
    setDeletingDownloaded((prev) => ({ ...prev, [item.file]: true }));
    try {
      const r = await deleteDownloadedWallpaper(item);
      if (!r.ok) {
        toast({
          title: "删除壁纸失败",
          description: r.message || "文件可能正被占用，请稍后重试",
          status: "error",
          duration: 4500,
          isClosable: true,
        });
      }
    } finally {
      setDeletingDownloaded((prev) => {
        const next = { ...prev };
        delete next[item.file];
        return next;
      });
    }
  };
  // ── 程序名（任务栏 / 托盘显示名）──
  const [appDisplayNameCurrent, setAppDisplayNameCurrent] = useState("");
  const [appDisplayNameDraft, setAppDisplayNameDraft] = useState("");
  const [appDisplayNameSaving, setAppDisplayNameSaving] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const saved = await store.get<string>(APP_DISPLAY_NAME_STORE_KEY);
        if (cancelled) return;
        const name = typeof saved === "string" ? saved.trim().slice(0, 40) : "";
        setAppDisplayNameCurrent(name);
        setAppDisplayNameDraft(name);
      } catch {
        /* 读失败按默认名显示 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const handleSaveAppDisplayName = async (raw: string) => {
    if (appDisplayNameSaving) return;
    const value = raw.replace(/\s+/g, " ").trim().slice(0, 40);
    setAppDisplayNameSaving(true);
    try {
      const r = await setAppDisplayName(value);
      if (!r.ok) {
        toast({
          title: "设置程序名失败",
          description: r.message || "无法应用到任务栏 / 托盘",
          status: "error",
          duration: 4000,
          isClosable: true,
        });
        return;
      }
      const applied = (r.name || value || "Zeray-CardDock").trim();
      const isDefault = !value || applied === "Zeray-CardDock";
      const savedName = isDefault ? "" : applied;
      setAppDisplayNameCurrent(savedName);
      setAppDisplayNameDraft(savedName);
      try {
        localStorage.setItem(APP_DISPLAY_NAME_STORE_KEY, savedName);
      } catch {
        /* 忽略镜像写失败 */
      }
      try {
        if (savedName) await store.set(APP_DISPLAY_NAME_STORE_KEY, savedName);
        else await store.delete(APP_DISPLAY_NAME_STORE_KEY);
        await store.save();
      } catch {
        /* 已应用到当前窗口，写盘失败下次启动会回到默认名 */
      }
      toast({
        title: isDefault ? "已恢复默认程序名" : "程序名已更新",
        description: isDefault
          ? "任务栏与托盘现在显示 Zeray-CardDock"
          : `任务栏与托盘现在显示：${applied}`,
        status: "success",
        duration: 2600,
        isClosable: true,
      });
    } catch (e) {
      toast({
        title: "设置程序名失败",
        description: e instanceof Error ? e.message : String(e),
        status: "error",
        duration: 4000,
        isClosable: true,
      });
    } finally {
      setAppDisplayNameSaving(false);
    }
  };

  // ── 自定义程序右键菜单（托盘右键）──
  const [trayMenuCfg, setTrayMenuCfg] = useTrayMenuConfig();
  // 名称用本地草稿编辑：onChange 只存原始字符串（空格、空串都原样保留），onBlur 才清洗提交。
  // 否则受控值每敲一键就被 cleanLabel 归一化（吃空格、空串立刻回弹默认文案），没法正常输入。
  const [openLabelDraft, setOpenLabelDraft] = useState(trayMenuCfg.openLabel);
  const [exitLabelDraft, setExitLabelDraft] = useState(trayMenuCfg.exitLabel);
  const [openLabelFocused, setOpenLabelFocused] = useState(false);
  const [exitLabelFocused, setExitLabelFocused] = useState(false);
  useEffect(() => {
    if (!openLabelFocused) setOpenLabelDraft(trayMenuCfg.openLabel);
  }, [trayMenuCfg.openLabel, openLabelFocused]);
  useEffect(() => {
    if (!exitLabelFocused) setExitLabelDraft(trayMenuCfg.exitLabel);
  }, [trayMenuCfg.exitLabel, exitLabelFocused]);
  type MenuPickItem = { id: string; name: string; path: string; pageName: string; tabName: string };
  const [menuPickItems, setMenuPickItems] = useState<MenuPickItem[]>([]);
  useEffect(() => {
    void hydrateTrayMenuConfig();
    let cancelled = false;
    const refresh = async () => {
      try {
        const loaded = await loadLaunchers();
        if (cancelled) return;
        const out: MenuPickItem[] = [];
        for (const p of loaded.data.pages) {
          for (const t of p.tabs) {
            for (const it of t.items) {
              if (!it || !it.id || !it.path) continue;
              out.push({
                id: it.id,
                name: it.name || it.path,
                path: it.path,
                pageName: p.name,
                tabName: t.name,
              });
            }
          }
        }
        setMenuPickItems(out);
        // 自动清理已删除卡片残留的旧 id：幽灵 id 不在列表渲染、无法取消勾选，
        // 却会把 customItemIds.length 顶满 3 个上限导致再也勾不了新程序。
        const validIds = new Set(out.map((it) => it.id));
        const curIds = getTrayMenuConfigSnapshot().customItemIds;
        const cleanedIds = curIds.filter((id) => validIds.has(id));
        if (cleanedIds.length !== curIds.length) {
          setTrayMenuCfg({ customItemIds: cleanedIds });
        }
      } catch {
        /* 读失败保持空列表 */
      }
    };
    void refresh();
    const onChanged = () => void refresh();
    window.addEventListener("launcher-data-changed", onChanged);
    window.addEventListener("launcher-data-reload", onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("launcher-data-changed", onChanged);
      window.removeEventListener("launcher-data-reload", onChanged);
    };
  }, []);
  const toggleCustomMenuId = (id: string) => {
    // 上限判断只用「当前还存在的卡片」id，残留旧 id 既不算满也不能挡住取消/新增
    const cur = trayMenuCfg.customItemIds.filter((x) => menuPickItems.some((it) => it.id === x));
    if (cur.includes(id)) {
      setTrayMenuCfg({ customItemIds: cur.filter((x) => x !== id) });
      return;
    }
    if (cur.length >= TRAY_MENU_CUSTOM_LIMIT) {
      toast({
        title: `最多选 ${TRAY_MENU_CUSTOM_LIMIT} 个`,
        description: "先取消一个已选的自定义程序入口，再选别的",
        status: "warning",
        duration: 2600,
        isClosable: true,
      });
      return;
    }
    setTrayMenuCfg({ customItemIds: [...cur, id] });
  };
  const customMenuSelectedCount = trayMenuCfg.customItemIds.filter((id) =>
    menuPickItems.some((it) => it.id === id)
  ).length;

  // 时间变换壁纸：当前实际生效的分组（用于界面标记「使用中」）
  const activeTimeGroup = useMemo(
    () => pickActiveTimeBgGroup(timeBgGroups, timeBgActiveGroupId),
    [timeBgGroups, timeBgActiveGroupId]
  );
  // 「当前生效：xx（xx时段）」里的时段文案要随时间自动更新：
  // 以前只在渲染时 new Date() 一次，页面停着跨过时间段边界后会一直显示旧时段。
  const [timeBgNow, setTimeBgNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      const now = new Date();
      setTimeBgNow(now);
      const delay = Math.min(msUntilNextTimePeriodChange(now, timeBgBoundaries) + 60, 30000);
      timer = window.setTimeout(schedule, Math.max(200, delay));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [timeBgBoundaries]);
  // 视频壁纸预览：只在鼠标悬停时播放（悬停预览），不自动播放。
  // 避免和主界面正在播放的背景视频同时解码同一个文件，额外占用 GPU/解码器。
  // 本机 Wallpaper Engine 壁纸（local-wallpapers 库）扫描状态
  const [wallpaperScanning, setWallpaperScanning] = useState(false);
  const [wallpaperScanMessage, setWallpaperScanMessage] = useState("");
  const [wallpaperScanError, setWallpaperScanError] = useState(false);
  const handleScanWallpaperEngine = async () => {
    if (wallpaperScanning) return;
    setWallpaperScanning(true);
    setWallpaperScanError(false);
    try {
      const r = await scanWallpaperEngine();
      const msg = r.message || "";
      setWallpaperScanMessage(msg);
      if (r.ok) {
        const merged = r.items.map((it) => ({ name: it.name, path: it.path, size: it.size }));
        setWallpaperEngineItems(merged);
        if (merged.length === 0) {
          toast({
            title: "没有可用的工坊视频壁纸",
            description: msg || "未检测到 Wallpaper Engine 工坊视频壁纸。",
            status: "warning",
            duration: 4500,
            isClosable: true,
          });
        } else {
          toast({
            title: "扫描完成",
            description: msg,
            status: "success",
            duration: 3000,
            isClosable: true,
          });
        }
      } else {
        setWallpaperScanError(true);
        toast({
          title: r.code === "not_installed" ? "未安装 local-wallpapers" : "扫描壁纸失败",
          description: msg + (r.install ? `（${r.install}）` : ""),
          status: "warning",
          duration: 7000,
          isClosable: true,
        });
      }
    } finally {
      setWallpaperScanning(false);
    }
  };
  // 自定义背景 与 本机 Wallpaper Engine 壁纸 互斥（两者始终可点击）：
  // 启用其中一个会自动把另一个取消勾选（开关变回灰色未勾选状态）。
  const customBgActive = backgroundMode !== "none" && backgroundMode !== "wallpaper";
  // 记住上一次使用的自定义背景模式：从 Wallpaper 壁纸切回自定义背景时恢复上次模式，
  // 不再固定跳到「图片背景」（用户实测：动态背景→Wallpaper→关闭→启用自定义背景会跑回图片分页）。
  type CustomBgMode = "image" | "dynamic" | "time";
  const isCustomBgMode = (m: string): m is CustomBgMode =>
    m === "image" || m === "dynamic" || m === "time";
  const [lastCustomBgMode, setLastCustomBgMode] = useState<CustomBgMode>("image");
  const lastCustomBgModeRef = useRef<CustomBgMode>("image");
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await store.get<string>("last-custom-bg-mode");
        if (!cancelled && saved && isCustomBgMode(saved)) {
          setLastCustomBgMode(saved);
          lastCustomBgModeRef.current = saved;
        }
      } catch {
        /* 读取失败沿用默认 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!isCustomBgMode(backgroundMode)) return;
    setLastCustomBgMode(backgroundMode);
    lastCustomBgModeRef.current = backgroundMode;
    store.set("last-custom-bg-mode", backgroundMode).then(() => store.save()).catch(() => {});
  }, [backgroundMode]);
  // 刚添加的分组：名称输入框自动聚焦
  const [newTimeGroupId, setNewTimeGroupId] = useState<string | null>(null);
  const titleColor = useColorModeValue("gray.800", "#ffffff");
  const cardBorder = useColorModeValue("gray.200", "#333333");
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const emptySlotBg = useColorModeValue("gray.100", "#1a1a1a");
  const emptySlotBorder = useColorModeValue("gray.200", "#333333");
  const activeSlotBorder = useColorModeValue("blue.400", "blue.300");
  const modeButtonActiveColor = useColorModeValue("gray.800", "white");
  // 原生 time 输入框的配色跟随深浅主题（否则深色模式下控件图标看不清）
  const inputColorScheme = useColorModeValue("light", "dark");
  const glassSectionBorder = useColorModeValue("rgba(0,0,0,0.08)", "rgba(255,255,255,0.08)");
  const toast = useDynamicIsland("settings");

  const themeOptions = [
    { value: "system", label: "跟随系统" },
    { value: "light", label: "浅色" },
    { value: "dark", label: "深色" },
  ];

  const { themeMode, setThemeMode } = useThemeMode();

  const handleThemeChange = (value: string) => {
    setThemeMode(value as "system" | "light" | "dark");
  };

  /**
   * 背景图上传：改成「选文件 → 复制到程序数据目录 → 存副本路径」。
   *
   * 为什么不再用 FileReader 转 base64：
   * 旧实现把整张图编码成 dataURL 塞进 localStorage（上限约 5MB），
   * 一张几 MB 的壁纸就会撑爆配额，而且此后**所有**设置都静默写不进去。
   * 现在只复制文件、存路径，**不受任何配额限制**（10MB 视频、几 GB 素材都能存），
   * 而且原文件删掉/移走也不影响（用的就是程序内副本）。
   */
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    e.target.value = ""; // 立刻清空，允许连续选同一个文件
    // 桌面端走原生文件对话框（不经过 <input type=file>）
    const picked = await pickBackgroundFile("image");
    if (!picked.ok) {
      // 用户取消不提示；真失败才提示
      if (picked.message && picked.message !== "已取消") {
        toast({
          title: "选择图片失败",
          description: picked.message,
          status: "error",
          duration: 4000,
          isClosable: true,
        });
      }
      return;
    }

    const copied = await copyBackgroundAsset(picked.path, "image");
    if (!copied.ok) {
      toast({
        title: "添加壁纸失败",
        description: copied.message || "复制图片到程序目录失败",
        status: "error",
        duration: 5000,
        isClosable: true,
      });
      return;
    }

    const success = addCustomBgImage(copied.path);
    if (!success) {
      // 超张数上限：顺手把刚复制的副本删掉，别留垃圾
      void deleteBackgroundAsset(copied.path);
      toast({
        title: t("settings.appearanceSettings.maxImagesReached") || "最多只能添加4张背景图片",
        status: "warning",
        duration: 2500,
        isClosable: true,
      });
      return;
    }

    toast({
      title: "壁纸已添加",
      description: `${copied.name}（${(copied.size / 1024 / 1024).toFixed(1)} MB）`,
      status: "success",
      duration: 2000,
      isClosable: true,
    });
  };

  /**
   * 背景视频上传：同样是「选文件 → 复制到程序目录 → 存副本路径」。
   * 视频体积大（10MB 起步），绝对不能走 base64，只能存路径。
   */
  const pickAndCopyVideo = async (): Promise<{
    path: string;
    name: string;
    size: number;
    converted?: boolean;
  } | null> => {
    const picked = await pickBackgroundFile("video");
    if (!picked.ok) {
      if (picked.message && picked.message !== "已取消") {
        toast({
          title: "选择视频失败",
          description: picked.message,
          status: "error",
          duration: 4000,
          isClosable: true,
        });
      }
      return null;
    }

    const ext = picked.name.split(".").pop()?.toLowerCase() ?? "";
    const supportedFormats = ["mp4", "webm", "mkv", "mov"];
    if (ext && !supportedFormats.includes(ext)) {
      toast({
        title: t("settings.appearanceSettings.unsupportedVideoFormat", "不支持的视频格式"),
        description: "请使用 mp4 / webm / mkv / mov",
        status: "warning",
        duration: 4000,
        isClosable: true,
      });
      return null;
    }

    const copied = await copyBackgroundAsset(picked.path, "video");
    if (!copied.ok) {
      toast({
        title: "添加背景视频失败",
        description: copied.message || "复制视频到程序目录失败",
        status: "error",
        duration: 5000,
        isClosable: true,
      });
      return null;
    }
    return {
      path: copied.path,
      name: copied.name,
      size: copied.size,
      converted: copied.converted === true,
    };
  };

  const handleVideoUpload = async () => {
    // 视频壁纸和图片背景一样支持多个（最多 MAX_BG_VIDEOS 个）
    if (dynamicBgVideos.length >= MAX_BG_VIDEOS) {
      toast({
        title: `最多只能添加 ${MAX_BG_VIDEOS} 个视频壁纸`,
        status: "warning",
        duration: 2500,
        isClosable: true,
      });
      return;
    }
    const copied = await pickAndCopyVideo();
    if (!copied) return;

    const added = addDynamicBgVideo(copied.path);
    if (!added) {
      // 并发/上限兜底：刚复制进 backgrounds/ 的副本没人引用，顺手删掉别留垃圾
      void deleteBackgroundAsset(copied.path);
      toast({
        title: `最多只能添加 ${MAX_BG_VIDEOS} 个视频壁纸`,
        status: "warning",
        duration: 2500,
        isClosable: true,
      });
      return;
    }
    toast({
      title: "背景视频已设置",
      description: `${copied.name}（${(copied.size / 1024 / 1024).toFixed(1)} MB）${
        copied.converted ? " · 原视频是 HEVC/H.265，已自动转成兼容格式" : ""
      }`,
      status: "success",
      duration: copied.converted ? 3200 : 2000,
      isClosable: true,
    });
  };

  // ── 时间变换壁纸：分组操作 ──
  const handleAddTimeGroup = () => {
    const id = addTimeBgGroup();
    setNewTimeGroupId(id);
  };

  const handleTimeGroupVideoAdd = async (groupId: string, period: TimePeriodKey, label: string) => {
    const copied = await pickAndCopyVideo();
    if (!copied) return;
    setTimeBgGroupVideo(groupId, period, copied.path);
    toast({
      title: `已设置「${label}」视频`,
      description: `${copied.name}（${(copied.size / 1024 / 1024).toFixed(1)} MB）${
        copied.converted ? " · 已自动转成兼容格式" : ""
      }`,
      status: "success",
      duration: copied.converted ? 3200 : 2000,
      isClosable: true,
    });
  };

  const handleActivateTimeGroup = (group: TimeBgGroup) => {
    if (!isTimeBgGroupComplete(group)) {
      const missing: string[] = [];
      if (!group.name.trim()) missing.push("分组名称");
      if (!group.videos.morning) missing.push("早晨视频");
      if (!group.videos.evening) missing.push("晚上视频");
      toast({
        title: "这个分组还不能使用",
        description: `还缺少：${missing.join("、")}`,
        status: "warning",
        duration: 3200,
        isClosable: true,
      });
      return;
    }
    setTimeBgActiveGroupId(group.id);
    toast({
      title: "已切换当前分组",
      description: group.name.trim(),
      status: "success",
      duration: 1800,
      isClosable: true,
    });
  };

  /**
   * 点「添加」：直接调原生文件对话框。
   * 不再走隐藏的 <input type=file>（那种方式拿不到真实路径，
   * 只能拿到 File 对象再转 base64，受 localStorage 配额限制）。
   */
  const handleAddClick = () => {
    if (customBgImages.length >= MAX_BG_IMAGES) {
      toast({
        title: t("settings.appearanceSettings.maxImagesReached") || "最多只能添加4张背景图片",
        status: "warning",
        duration: 2000,
        isClosable: true,
      });
      return;
    }
    void handleImageUpload({ target: { value: "" } } as unknown as React.ChangeEvent<HTMLInputElement>);
  };

  const handleVideoAddClick = () => {
    void handleVideoUpload();
  };

  // ── 程序图标（托盘 / 任务栏）──
  // 选一张图片 → 后端转成根目录的 .ico → 立刻应用；失败要明确告诉用户原因。
  const [appIconPreview, setAppIconPreview] = useState("");
  const [appIconCustom, setAppIconCustom] = useState(false);

  useEffect(() => {
    void getAppIcon().then((r) => {
      if (r.ok) {
        setAppIconPreview(r.preview || "");
        setAppIconCustom(!!r.custom);
      }
    });
  }, []);

  const handlePickAppIcon = async () => {
    const picked = await pickBackgroundFile("image");
    if (!picked.ok) {
      if (picked.message && picked.message !== "已取消") {
        toast({
          title: "选择图片失败",
          description: picked.message,
          status: "error",
          duration: 4200,
          isClosable: true,
        });
      }
      return;
    }
    const r = await setAppIcon(picked.path);
    if (!r.ok) {
      toast({
        title: "设置程序图标失败",
        description: r.message || "未知原因",
        status: "error",
        duration: 5200,
        isClosable: true,
      });
      return;
    }
    setAppIconPreview(r.preview || "");
    setAppIconCustom(true);
    toast({
      title: "程序图标已更新",
      description: "托盘和任务栏图标已同步",
      status: "success",
      duration: 2400,
      isClosable: true,
    });
  };

  const handleResetAppIcon = async () => {
    const r = await resetAppIcon();
    if (!r.ok) {
      toast({
        title: "恢复默认图标失败",
        description: r.message || "未知原因",
        status: "error",
        duration: 5200,
        isClosable: true,
      });
      return;
    }
    setAppIconPreview(r.preview || "");
    setAppIconCustom(false);
    toast({
      title: "已恢复默认图标",
      status: "success",
      duration: 2000,
      isClosable: true,
    });
  };

  return (
    <Box>
      <Text fontSize="lg" fontWeight="bold" mb={6} color={titleColor}>
        {t("settings.appearanceSettings.title")}
      </Text>

      {/* ── 灵动岛常驻（外观页最顶部）── */}
      <IslandFullscreenSection
  fullscreenBusy={fullscreenBusy}
  fullscreenSettings={fullscreenSettings}
  handleToggleFullscreen={handleToggleFullscreen}
  islandMusicResidentEnabled={islandMusicResidentEnabled}
  labelColor={labelColor}
  setIslandMusicResidentEnabled={setIslandMusicResidentEnabled}
  subLabelColor={subLabelColor}
/>

      <ThemeFontSection
  appIconCustom={appIconCustom}
  appIconPreview={appIconPreview}
  cardBorder={cardBorder}
  handlePickAppIcon={handlePickAppIcon}
  handleResetAppIcon={handleResetAppIcon}
  handleThemeChange={handleThemeChange}
  labelColor={labelColor}
  subLabelColor={subLabelColor}
  t={t}
  themeMode={themeMode}
  themeOptions={themeOptions}
/>

      {/* ── 程序名（任务栏 / 托盘显示名字）── */}
      <AppNameTraySection
  appDisplayNameCurrent={appDisplayNameCurrent}
  appDisplayNameDraft={appDisplayNameDraft}
  appDisplayNameSaving={appDisplayNameSaving}
  cardBorder={cardBorder}
  customMenuSelectedCount={customMenuSelectedCount}
  exitLabelDraft={exitLabelDraft}
  getActiveColor={getActiveColor}
  handleSaveAppDisplayName={handleSaveAppDisplayName}
  labelColor={labelColor}
  menuPickItems={menuPickItems}
  openLabelDraft={openLabelDraft}
  setAppDisplayNameDraft={setAppDisplayNameDraft}
  setExitLabelDraft={setExitLabelDraft}
  setExitLabelFocused={setExitLabelFocused}
  setOpenLabelDraft={setOpenLabelDraft}
  setOpenLabelFocused={setOpenLabelFocused}
  setTrayMenuCfg={setTrayMenuCfg}
  subLabelColor={subLabelColor}
  toggleCustomMenuId={toggleCustomMenuId}
  trayMenuCfg={trayMenuCfg}
/>

      <GlassStyleSection
  font={font}
  fontOptions={fontOptions}
  getActiveColor={getActiveColor}
  glassSectionBorder={glassSectionBorder}
  glassStyle={glassStyle}
  importCustomFont={importCustomFont}
  importing={importing}
  islandGlassMode={islandGlassMode}
  islandLiquidGlassEnabled={islandLiquidGlassEnabled}
  jellyBounceEnabled={jellyBounceEnabled}
  labelColor={labelColor}
  liquidGlassBlur={liquidGlassBlur}
  liquidGlassEnabled={liquidGlassEnabled}
  removeCustomFont={removeCustomFont}
  setFont={setFont}
  setGlassStyle={setGlassStyle}
  setIslandGlassMode={setIslandGlassMode}
  setIslandLiquidGlassEnabled={setIslandLiquidGlassEnabled}
  setJellyBounceEnabled={setJellyBounceEnabled}
  setLiquidGlassBlur={setLiquidGlassBlur}
  subLabelColor={subLabelColor}
  t={t}
  toast={toast}
/>

      <ThemeColorSettings />

      <BackgroundWallpaperSection
  activeBgIndex={activeBgIndex}
  activeDynamicVideoIndex={activeDynamicVideoIndex}
  activeSlotBorder={activeSlotBorder}
  activeTimeGroup={activeTimeGroup}
  backgroundBlur={backgroundBlur}
  backgroundMode={backgroundMode}
  cardBorder={cardBorder}
  carouselEnabled={carouselEnabled}
  customBgActive={customBgActive}
  customBgImages={customBgImages}
  deleteTimeBgGroup={deleteTimeBgGroup}
  dynamicBgVideos={dynamicBgVideos}
  emptySlotBg={emptySlotBg}
  emptySlotBorder={emptySlotBorder}
  getActiveColor={getActiveColor}
  handleActivateTimeGroup={handleActivateTimeGroup}
  handleAddClick={handleAddClick}
  handleAddTimeGroup={handleAddTimeGroup}
  handleImageUpload={handleImageUpload}
  handleTimeGroupVideoAdd={handleTimeGroupVideoAdd}
  handleVideoAddClick={handleVideoAddClick}
  inputColorScheme={inputColorScheme}
  labelColor={labelColor}
  lastCustomBgModeRef={lastCustomBgModeRef}
  modeButtonActiveColor={modeButtonActiveColor}
  newTimeGroupId={newTimeGroupId}
  removeCustomBgImage={removeCustomBgImage}
  removeDynamicBgVideo={removeDynamicBgVideo}
  removeTimeBgGroupVideo={removeTimeBgGroupVideo}
  renameTimeBgGroup={renameTimeBgGroup}
  setActiveBgIndex={setActiveBgIndex}
  setActiveDynamicVideoIndex={setActiveDynamicVideoIndex}
  setBackgroundBlur={setBackgroundBlur}
  setBackgroundMode={setBackgroundMode}
  setCarouselEnabled={setCarouselEnabled}
  setTimeBgBoundary={setTimeBgBoundary}
  setWallpaperEngineEnabled={setWallpaperEngineEnabled}
  subLabelColor={subLabelColor}
  t={t}
  timeBgBoundaries={timeBgBoundaries}
  timeBgGroups={timeBgGroups}
  timeBgNow={timeBgNow}
  toast={toast}
  wallpaperEngineEnabled={wallpaperEngineEnabled}
/>

      {/* ── 本机 Wallpaper Engine 壁纸（外观页最底部）── */}
      <WallpaperEngineSection
  activeSlotBorder={activeSlotBorder}
  activeWallpaperEngineIndex={activeWallpaperEngineIndex}
  backgroundMode={backgroundMode}
  cardBorder={cardBorder}
  downloadedBySource={downloadedBySource}
  handleScanWallpaperEngine={handleScanWallpaperEngine}
  labelColor={labelColor}
  setActiveWallpaperEngineIndex={setActiveWallpaperEngineIndex}
  setWallpaperEngineEnabled={setWallpaperEngineEnabled}
  subLabelColor={subLabelColor}
  wallpaperDownloads={wallpaperDownloads}
  wallpaperEngineEnabled={wallpaperEngineEnabled}
  wallpaperEngineInstalled={wallpaperEngineInstalled}
  wallpaperEngineItems={wallpaperEngineItems}
  wallpaperScanError={wallpaperScanError}
  wallpaperScanMessage={wallpaperScanMessage}
  wallpaperScanning={wallpaperScanning}
  wallpaperUsesDownloaded={wallpaperUsesDownloaded}
/>

      {/* ── 已下载的工坊壁纸（新胶囊，紧接在上方「本机 Wallpaper Engine 壁纸」下面）── */}
      <DownloadedWallpapersSection
  activeDownloadedIndex={activeDownloadedIndex}
  activeSlotBorder={activeSlotBorder}
  cardBorder={cardBorder}
  deletingDownloaded={deletingDownloaded}
  downloadedWallpaperEnabled={downloadedWallpaperEnabled}
  downloadedWallpapers={downloadedWallpapers}
  handleDeleteDownloadedWallpaper={handleDeleteDownloadedWallpaper}
  labelColor={labelColor}
  setActiveDownloadedIndex={setActiveDownloadedIndex}
  setDownloadedWallpaperEnabled={setDownloadedWallpaperEnabled}
  subLabelColor={subLabelColor}
  toast={toast}
  wallpaperUsesDownloaded={wallpaperUsesDownloaded}
/>
    </Box>
  );
}
