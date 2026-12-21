import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
import { useDynamicIsland } from "@/components/ui/dynamic-island";

/** 应用名称存储键：与标题栏共用，保证两处改名同步 */
const LOGO_NAME_STORE_KEY = "zerayui_logo_name";
/** 公告内容存储键 */
const NOTICE_STORE_KEY = "zerayui_notice_text";
/** 程序名（任务栏 / 托盘显示名）存储键；空 = 用默认 Zeray-CardDock */
const APP_DISPLAY_NAME_STORE_KEY = "app-display-name";

// 只保留真正用到的图标：之前删除功能后留下了一批未使用的导入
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
import { useAudio, type AudioTrack } from "@/contexts/audio-context";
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
import { CustomColorPicker } from "@/components/special/custom-color-picker";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { LiquidGlassButton } from "@/components/special/liquid-glass-button";
import { LiquidGlassMenuItem } from "@/components/special/liquid-glass-menu-item";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { AuthorEggDialog } from "@/components/ui/author-egg-dialog";
import { WallpaperThumb } from "@/components/ui/wallpaper-thumb";
import { useOptimizationFlag } from "@/lib/optimization-settings";
import { CustomSelect } from "@/components/special/custom-select";
import { useSearchParams } from "react-router-dom";
const AdvancedPage = lazy(() => import("@/pages/AdvancedPage"));
const BatchPage = lazy(() => import("@/pages/BatchPage"));
const OptimizationPage = lazy(() => import("@/pages/OptimizationPage"));
import { store } from "@/lib/store";
import { win } from "@/lib/window-bridge";
import {
  STARTUP_PAGES,
  STARTUP_PAGE_STORE_KEY,
  isValidStartupPage,
  readStartupPage,
} from "@/config/startup-pages";
import { cmv } from "@/lib/cmv";
import { GREETING_INTERVAL_OPTIONS, GREETING_COLOR_VALUES, MAX_GREETINGS, MAX_GREETING_LENGTH, normalizeGreeting, normalizeGreetingList, normalizeInterval, normalizeMode, readGreetingSettingsSync, loadGreetingSettings, saveGreetingSettings, type GreetingRotateMode, type GreetingColor, type GreetingSettings } from "@/lib/greeting-rotation";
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
import {
  APP_VERSION,
  APP_AUTHOR,
  APP_REPO_URL,
  currentRelease,
  previousRelease,
} from "@/config/app-info";

// 纯 UI 外壳版：通用 / 外观 / 高级 / 批量 / 关于
// ⚠️ 顺序有意义：用户明确要求「批量放在关于的前面，把关于排在最后」。
const settingItems = [
  { id: "general", labelKey: "settings.general", icon: LuSettings },
  { id: "appearance", labelKey: "settings.appearance", icon: LuMonitor },
  { id: "advanced", labelKey: "settings.advanced.label", icon: LuSlidersHorizontal },
  { id: "optimization", label: "优化", icon: LuGauge },
  { id: "batch", label: "批量", icon: LuLayers },
  { id: "audio", label: "音频", icon: LuMusic },
  { id: "about", labelKey: "settings.about", icon: LuInfo },
];

function GeneralSettings() {
  const { t } = useTranslation();
  const toast = useDynamicIsland("settings");
  const { config } = useThemeColor();

  const [closeBehavior, setCloseBehavior] = useState<string>(() => {
    return localStorage.getItem("nexbox_close_behavior") || "ask";
  });
  const [sidebarShowLabel, setSidebarShowLabel] = useState(() => localStorage.getItem("nexbox_sidebar_show_label") !== "false");
  const [navPosition, setNavPosition] = useState<"left" | "top">("left");
  // localStorage 里可能是旧版本留下的已删除路由（/music 之类），readStartupPage 会校验白名单
  const [startupPage, setStartupPage] = useState<string>(readStartupPage);
  const [autoStart, setAutoStart] = useState(false);
  const [autoStartLoading, setAutoStartLoading] = useState(true);
  // true = 当前环境没有自启能力（无后端 / 浏览器 mock），开关要显示为不可用
  const [autoStartUnavailable, setAutoStartUnavailable] = useState(false);
  const [minimizedStart, setMinimizedStart] = useState(false);
  // 环境检测提醒：true=启动时检测（缺环境会弹出入口 GUI）；false=以后不再提醒
  const [envCheckEnabled, setEnvCheckEnabled] = useState(true);
  const [envCheckLoading, setEnvCheckLoading] = useState(true);

  // ── 首页问候语轮播 ──
  // 列表为空 = 用自动问候（按时间/节日变化）；
  // 有 2 条以上才轮播，1 条时固定显示（用户明确要求）。
  const [greetingItems, setGreetingItems] = useState<string[]>(
    () => readGreetingSettingsSync().list
  );
  const [greetingDraft, setGreetingDraft] = useState("");
  const [greetingInterval, setGreetingInterval] = useState<number>(
    () => readGreetingSettingsSync().interval
  );
  const [greetingMode, setGreetingMode] = useState<GreetingRotateMode>(
    () => readGreetingSettingsSync().mode
  );
  /** 首页问候语颜色：auto 自适应（默认）/ black / white / cyan */
  const [greetingColor, setGreetingColor] = useState<GreetingColor>(
    () => readGreetingSettingsSync().color
  );
  /** 颜色小圆钮的「弹一下」动效：记录刚被点击的颜色，动画播完清掉 */
  const [greetingColorPop, setGreetingColorPop] = useState<GreetingColor | null>(null);
  const greetingColorPopTimerRef = useRef<number | null>(null);
  const titleColor = useColorModeValue("gray.800", "#ffffff");
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  /** 问候语颜色小圆钮未选中时的描边（深浅主题都看得清） */
  const greetingSwatchBorder = useColorModeValue("rgba(0,0,0,0.3)", "rgba(255,255,255,0.42)");
  // 问候语列表用到（输入框 + 列表项底色）
  const inputBg = useColorModeValue("white", "#1a1a1a");
  const inputBorder = useColorModeValue("gray.200", "#333333");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const dismissed = await store.get<boolean>("env-check-dismissed");
        if (!cancelled) setEnvCheckEnabled(dismissed !== true);
      } catch {
        /* 读取失败按默认开启处理 */
      }
      if (!cancelled) setEnvCheckLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleEnvCheckToggle = async () => {
    if (envCheckLoading) return;
    const next = !envCheckEnabled;
    setEnvCheckEnabled(next);
    try {
      await store.set("env-check-dismissed", !next);
      if (next) {
        // 重新开启时同时重置「首次引导已完成」标记：重启后会重新弹出环境检测与安装（即使环境已齐全）
        await store.set("env-check-first-done", false);
      }
      await store.save();
      toast({
        title: next ? "已恢复环境检测提醒" : "已关闭环境检测提醒",
        description: next
          ? "重新启动程序后会重新弹出环境检测与安装"
          : "以后启动不再弹出环境检测与安装；可随时在本页重新开启",
        status: next ? "info" : "success",
        duration: 3600,
        isClosable: true,
      });
    } catch (e) {
      setEnvCheckEnabled(!next);
      toast({
        title: "保存失败",
        description: String(e),
        status: "error",
        duration: 3500,
        isClosable: true,
      });
    }
  };

  useEffect(() => {
    (async () => {
      // 侧边栏标签
      let v: boolean | null = await store.get<boolean>("nexbox_sidebar_show_label");
      if (v !== null && v !== undefined) {
        setSidebarShowLabel(v);
      } else {
        const ls = localStorage.getItem("nexbox_sidebar_show_label");
        if (ls !== null) setSidebarShowLabel(ls === "true");
      }

      // 导航位置
      let nv = await store.get<string>("nexbox_nav_position");
      if (nv === "top" || nv === "left") {
        setNavPosition(nv);
      } else {
        const ls = localStorage.getItem("nexbox_nav_position");
        if (ls === "top") setNavPosition("top");
      }

      // 关闭行为
      let cb = await store.get<string>("nexbox_close_behavior");
      if (!cb) {
        const ls = localStorage.getItem("nexbox_close_behavior");
        cb = ls || null;
      }
      if (cb) {
        setCloseBehavior(cb);
        // 启动时同步给 Python 端，保证主窗口关闭按钮一上来就是用户设定的行为
        void win.setCloseBehavior(cb as "ask" | "close" | "minimize");
      }
    })();
    // null = 后端没有这个能力（浏览器预览环境），不等于「功能已关闭」。
    // 以前调的是不存在的 Tauri 命令，开关永远显示「关闭」，用户打开也只弹成功 toast，
    // 实际上 Run 键根本没写进去 —— 静默伪成功比报错更糟。
    getAutoStart()
      .then((status) => {
        if (!status || !status.supported) {
          setAutoStartUnavailable(true);
          setAutoStart(false);
        } else {
          setAutoStartUnavailable(false);
          setAutoStart(Boolean(status.enabled));
          if (status.minimizedStart) setMinimizedStart(true);
        }
      })
      .catch(() => {
        setAutoStartUnavailable(true);
      })
      .finally(() => setAutoStartLoading(false));

    // 读取「默认启动页面」设置（后端持久化优先，非法值回落首页并回写）
    store
      .get<string>(STARTUP_PAGE_STORE_KEY)
      .then((v) => {
        const next = isValidStartupPage(v) ? v : readStartupPage();
        setStartupPage(next);
        localStorage.setItem(STARTUP_PAGE_STORE_KEY, next);
      })
      .catch(() => {});

    // 问候语以 store（设置.json）为权威：localStorage 可能缺失/过期（换机、清缓存、
    // 手改设置.json）。以前只读 localStorage，设置页会显示空列表，用户一编辑就把
    // 原有问候语整份覆盖掉。这里回填与首页同一份权威值。
    void loadGreetingSettings().then((s) => {
      setGreetingItems(s.list);
      setGreetingInterval(s.interval);
      setGreetingMode(s.mode);
      setGreetingColor(s.color ?? "auto");
    });

    // 读取"开机最小化启动"设置
    store
      .get<boolean>("nexbox_minimized_start")
      .then((v) => {
        if (typeof v === "boolean") setMinimizedStart(v);
      })
      .catch(() => {});

    return () => {};
  }, []);

  const handleCloseBehaviorChange = (value: string) => {
    setCloseBehavior(value);
    localStorage.setItem("nexbox_close_behavior", value);
    store.set("nexbox_close_behavior", value).then(() => store.save());
    // 同步到 Python 端：这样点击窗口关闭按钮时会按这里设定的行为处理
    // （ask = 弹框询问 / close = 直接退出 / minimize = 最小化）
    // 后端写盘失败会返回 false：此时必须告诉用户「没保存成功」，
    // 否则界面显示已切换、点关闭却仍按旧行为走（最坑的是改成"直接退出"却不生效）。
    void win.setCloseBehavior(value as "ask" | "close" | "minimize").then((saved) => {
      if (saved === false) {
        toast({
          title: "关闭行为未能保存到后端",
          description:
            "界面已切换，但窗口设置文件写入失败，点窗口关闭按钮仍按旧行为处理。请检查程序目录是否只读或被占用。",
          status: "warning",
          duration: 6000,
          isClosable: true,
        });
        return;
      }
      window.dispatchEvent(new CustomEvent("close-behavior-changed"));
    });
  };

  const handleSidebarShowLabelChange = (value: string) => {
    const newValue = value === "true";
    setSidebarShowLabel(newValue);
    localStorage.setItem("nexbox_sidebar_show_label", String(newValue));
    store.set("nexbox_sidebar_show_label", newValue).then(() => store.save());
    window.dispatchEvent(new CustomEvent("sidebar-show-label-changed", { detail: newValue }));
  };

  const handleNavPositionChange = (value: string) => {    const newValue = value as "left" | "top";
    setNavPosition(newValue);
    localStorage.setItem("nexbox_nav_position", newValue);
    store.set("nexbox_nav_position", newValue).then(() => store.save());
    window.dispatchEvent(new CustomEvent("nav-position-changed", { detail: newValue }));
  };

  const handleStartupPageChange = (value: string) => {
    setStartupPage(value);
    localStorage.setItem(STARTUP_PAGE_STORE_KEY, value);
    store.set(STARTUP_PAGE_STORE_KEY, value).then(() => store.save());
  };

  /* ---------------- 问候语轮播 ---------------- */

  /** 把当前设置落盘，并通知首页刷新 */
  const persistGreetings = async (
    list: string[],
    interval: number,
    mode: GreetingRotateMode,
    color: GreetingColor = greetingColor
  ) => {
    const next: GreetingSettings = {
      list: normalizeGreetingList(list),
      interval: normalizeInterval(interval),
      mode,
      color,
    };
    await saveGreetingSettings(next);
    setGreetingItems(next.list);
    setGreetingInterval(next.interval);
    setGreetingMode(next.mode);
    setGreetingColor(next.color);
    // 首页是常驻挂载的，必须靠事件通知它重新读取
    window.dispatchEvent(new CustomEvent("home-greetings-changed"));
  };

  /** 点颜色小圆钮：立刻保存并让首页问候语平滑过渡到该颜色 */
  const handleGreetingColorChange = (color: GreetingColor) => {
    if (greetingColorPopTimerRef.current !== null) {
      window.clearTimeout(greetingColorPopTimerRef.current);
      greetingColorPopTimerRef.current = null;
    }
    setGreetingColorPop(color);
    greetingColorPopTimerRef.current = window.setTimeout(() => {
      greetingColorPopTimerRef.current = null;
      setGreetingColorPop(null);
    }, 420);
    if (color === greetingColor) return;
    void persistGreetings(greetingItems, greetingInterval, greetingMode, color);
  };

  useEffect(() => {
    return () => {
      if (greetingColorPopTimerRef.current !== null) {
        window.clearTimeout(greetingColorPopTimerRef.current);
        greetingColorPopTimerRef.current = null;
      }
    };
  }, []);

  const handleAddGreeting = () => {
    const text = normalizeGreeting(greetingDraft);
    if (!text) {
      toast({
        title: "内容为空",
        description: "请输入一条问候语再添加",
        status: "warning",
        duration: 2500,
        isClosable: true,
      });
      return;
    }
    if (greetingItems.includes(text)) {
      toast({
        title: "已经有一条一样的了",
        description: "换个说法，或者先删掉旧的",
        status: "warning",
        duration: 2500,
        isClosable: true,
      });
      return;
    }
    if (greetingItems.length >= MAX_GREETINGS) {
      toast({
        title: "数量已达上限",
        description: `最多 ${MAX_GREETINGS} 条，删掉一些再添加`,
        status: "warning",
        duration: 3000,
        isClosable: true,
      });
      return;
    }
    const nextList = [...greetingItems, text];
    setGreetingDraft("");
    void persistGreetings(nextList, greetingInterval, greetingMode);
  };

  const handleRemoveGreeting = (index: number) => {
    const nextList = greetingItems.filter((_, i) => i !== index);
    void persistGreetings(nextList, greetingInterval, greetingMode);
  };

  const handleGreetingIntervalChange = (value: string) => {
    const n = Number(value);
    void persistGreetings(greetingItems, n, greetingMode);
  };

  const handleGreetingModeChange = (value: string) => {
    void persistGreetings(
      greetingItems,
      greetingInterval,
      normalizeMode(value)
    );
  };

  const handleClearGreetings = () => {
    void persistGreetings([], greetingInterval, greetingMode);
  };

  const handleAutoStartToggle = () => {
    if (autoStartLoading) return;
    if (autoStartUnavailable) {
      // 不自作主张假装成功：明确告诉用户这台环境不具备该能力
      toast({
        title: t("settings.generalSettings.autoStartUnavailable", "当前环境不支持开机自启"),
        description: t(
          "settings.generalSettings.autoStartUnavailableHint",
          "需要在桌面版里运行本程序，浏览器预览模式没有写注册表的能力"
        ),
        status: "warning",
        duration: 4200,
        isClosable: true,
      });
      return;
    }
    const newValue = !autoStart;
    setAutoStartLoading(true);
    const prevMinimized = minimizedStart;

    // 关闭开机自启时，同步关闭"开机最小化启动"（最小化启动依赖自启）
    if (!newValue && minimizedStart) {
      setMinimizedStart(false);
      store
        .set("nexbox_minimized_start", false)
        .then(() => store.save())
        .catch(() => {});
    }

    applyAutoStart(newValue, newValue ? minimizedStart : false)
      .then((ret) => {
        // null = 后端不可用，实际什么都没写。
        // 以前这里照样 setAutoStart + 绿 toast，属于「静默伪成功」。
        if (!ret || !ret.ok) {
          // 写 Run 键失败：把刚才同步关掉的「开机最小化启动」回滚，
          // 否则界面显示已关、注册表里还是原来的自启命令，两边对不上。
          if (!newValue && prevMinimized) {
            setMinimizedStart(true);
            store
              .set("nexbox_minimized_start", true)
              .then(() => store.save())
              .catch(() => {});
          }
          if (!ret) {
            // 真的拿不到后端（浏览器预览 / 冷启动超时）才是「环境不支持」
            setAutoStartUnavailable(true);
            toast({
              title: t("settings.generalSettings.autoStartUnavailable", "当前环境不支持开机自启"),
              description: t(
                "settings.generalSettings.autoStartUnavailableHint",
                "需要在桌面版里运行本程序，浏览器预览模式没有写注册表的能力"
              ),
              status: "warning",
              duration: 4200,
              isClosable: true,
            });
          } else {
            // 后端明确返回失败（杀软拦截 / 权限不足）：展示真实原因，
            // 不禁用开关，用户处理完权限后可以立刻重试。
            toast({
              title: t("settings.generalSettings.autoStartError", "开机自启设置失败"),
              description: ret.message || t(
                "settings.generalSettings.autoStartErrorHint",
                "请尝试以管理员身份运行后再试"
              ),
              status: "error",
              duration: 6000,
              isClosable: true,
            });
          }
          return;
        }
        setAutoStart(newValue);
        toast({
          title: newValue ? t("settings.generalSettings.autoStartEnabled", "开机自启已开启") : t("settings.generalSettings.autoStartDisabled", "开机自启已关闭"),
          status: "success",
          duration: 2000,
          isClosable: true,
        });
      })
      .catch((err) => {
        if (!newValue && prevMinimized) {
          setMinimizedStart(true);
          store
            .set("nexbox_minimized_start", true)
            .then(() => store.save())
            .catch(() => {});
        }
        // Tauri v2 错误可能是 string 或 object
        const errMsg = typeof err === "string"
          ? err
          : (err && typeof err === "object" && "message" in err)
            ? String((err as { message: unknown }).message)
            : String(err);
        toast({
          title: t("settings.generalSettings.autoStartError", "开机自启设置失败"),
          description: errMsg || t("settings.generalSettings.autoStartErrorHint", "请尝试以管理员身份运行后再试"),
          status: "error",
          duration: 6000,
          isClosable: true,
        });
      })
      .finally(() => {
        setAutoStartLoading(false);
      });
  };

  // 切换"开机最小化启动"：保存设置；若自启已开启，则重写 Run 键以应用/移除 --autostart
  const handleMinimizedStartToggle = () => {
    const newValue = !minimizedStart;
    const rollback = () => {
      setMinimizedStart(!newValue);
      store
        .set("nexbox_minimized_start", !newValue)
        .then(() => store.save())
        .catch(() => {});
    };
    const commitValue = () => {
      setMinimizedStart(newValue);
      store
        .set("nexbox_minimized_start", newValue)
        .then(() => store.save())
        .catch(() => {});
    };

    if (autoStart) {
      applyAutoStart(true, newValue)
        .then((ret) => {
          if (!ret || !ret.ok) {
            // 写 Run 键失败：不能把开关留在新值上 —— 界面显示已开/已关，
            // 实际注册表里还是旧命令，下次开机行为和界面不一致。
            rollback();
            toast({
              title: t("settings.generalSettings.autoStartError", "开机自启设置失败"),
              description:
                (ret && ret.message) ||
                t("settings.generalSettings.autoStartErrorHint", "请尝试以管理员身份运行后再试"),
              status: "error",
              duration: 4000,
              isClosable: true,
            });
            return;
          }
          commitValue();
          if (!autoStartUnavailable) {
            toast({
              title: newValue
                ? t("settings.generalSettings.minimizedStartEnabled", "开机最小化启动已开启")
                : t("settings.generalSettings.minimizedStartDisabled", "开机最小化启动已关闭"),
              status: "success",
              duration: 2000,
              isClosable: true,
            });
          }
        })
        .catch((err) => {
          rollback();
          const errMsg = typeof err === "string"
            ? err
            : (err && typeof err === "object" && "message" in err)
              ? String((err as { message: unknown }).message)
              : String(err);
          toast({
            title: t("settings.generalSettings.autoStartError", "开机自启设置失败"),
            description: errMsg,
            status: "error",
            duration: 4000,
            isClosable: true,
          });
        });
      return;
    }

    // 自启开关本身不可用（无后端）时，只保存「最小化」这一项偏好，
    // 不再弹「已开启」误导用户说 Run 键已改。
    commitValue();
    if (autoStartUnavailable) {
      return;
    }

    toast({
      title: newValue
        ? t("settings.generalSettings.minimizedStartEnabled", "开机最小化启动已开启")
        : t("settings.generalSettings.minimizedStartDisabled", "开机最小化启动已关闭"),
      status: "success",
      duration: 2000,
      isClosable: true,
    });
  };

  return (
    <Box>
      <Text fontSize="lg" fontWeight="bold" mb={6} color={titleColor}>
        {t("settings.generalSettings.title")}
      </Text>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.generalSettings.startup")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack justify="space-between" py={2}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.generalSettings.autoStartLabel")}
              </Text>
              {autoStartUnavailable && (
                <Text fontSize="xs" color={subLabelColor} mt={1}>
                  {t(
                    "settings.generalSettings.autoStartUnavailableHint",
                    "需要在桌面版里运行本程序，浏览器预览模式没有写注册表的能力"
                  )}
                </Text>
              )}
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={autoStart}
              onChange={handleAutoStartToggle}
              isDisabled={autoStartLoading || autoStartUnavailable}
            />
          </HStack>
          <HStack justify="space-between" py={2}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.generalSettings.minimizedStartLabel", "开机最小化启动")}
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={1}>
                {t("settings.generalSettings.minimizedStartDesc", "开机时不显示主窗口，仅后台运行并保留托盘")}
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={minimizedStart}
              onChange={handleMinimizedStartToggle}
              isDisabled={autoStartLoading || !autoStart}
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      {/* 环境检测提醒（启动入口 GUI 的「以后不再提醒」对应开关） */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          环境检测
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack data-env-check-row="1" justify="space-between" spacing={3} py={1}>
            <Box flex={1} minW={0}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                启动时检测运行环境
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                开启时，若缺少运行环境会弹出环境检测与安装窗口；关闭后以后启动不再提醒
                （在环境检测窗口点「以后不再提醒」也会关闭此项）。恢复后重新启动程序生效。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              flexShrink={0}
              isChecked={envCheckEnabled}
              isDisabled={envCheckLoading}
              onChange={() => void handleEnvCheckToggle()}
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      {/* 首页问候语轮播 */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          首页问候语
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <VStack spacing={3} align="stretch">
            {/* 说明 */}
            <Text fontSize="xs" color={subLabelColor}>
              首页左上角显示的那句话。留空则用自动问候（按时间与节日变化）。
              多条时会自动轮播，只有一条时固定显示。
            </Text>

            {/* 问候语改色：小圆钮（黑 / 白 / 青），点击立即生效；沿用主题色预设的圆钮手感与弹跳动效 */}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  问候语颜色
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  {greetingColor === "auto"
                    ? "默认跟随背景明暗自适应；点右侧小圆钮可固定为黑色 / 白色 / 青色"
                    : `当前固定为${greetingColor === "black" ? "黑色" : greetingColor === "white" ? "白色" : "青色"}，点击小圆钮立即生效，首页同步平滑变色`}
                </Text>
              </Box>
              <HStack spacing={2} align="center" flexShrink={0}>
                {(
                  [
                    { key: "black" as const, label: "黑色", bg: GREETING_COLOR_VALUES.black },
                    { key: "white" as const, label: "白色", bg: GREETING_COLOR_VALUES.white },
                    { key: "cyan" as const, label: "青色", bg: GREETING_COLOR_VALUES.cyan },
                  ]
                ).map((opt) => {
                  const active = greetingColor === opt.key;
                  const popping = greetingColorPop === opt.key;
                  return (
                    <Tooltip key={opt.key} label={opt.label} openDelay={300}>
                      <Box
                        as="button"
                        type="button"
                        aria-label={`问候语颜色：${opt.label}`}
                        data-greeting-color={opt.key}
                        w="20px"
                        h="20px"
                        p={0}
                        borderRadius="full"
                        bg={opt.bg}
                        cursor="pointer"
                        border="2px solid"
                        borderColor={active ? config.primaryColor : greetingSwatchBorder}
                        boxShadow={
                          active
                            ? `0 0 0 3px ${hexToRgba(config.primaryColor, 0.28)}`
                            : "0 1px 3px rgba(0,0,0,0.25)"
                        }
                        transform={popping ? "scale(1.24)" : active ? "scale(1.08)" : "scale(1)"}
                        transition="transform 0.34s cubic-bezier(0.34, 1.56, 0.64, 1), border-color 0.25s ease, box-shadow 0.4s ease"
                        _hover={{ transform: "scale(1.16)" }}
                        _active={{ transform: "scale(0.86)" }}
                        onClick={() => handleGreetingColorChange(opt.key)}
                        flexShrink={0}
                      />
                    </Tooltip>
                  );
                })}
                {greetingColor !== "auto" && (
                  <Button
                    size="xs"
                    variant="ghost"
                    px={2}
                    minW={0}
                    h="22px"
                    fontSize="2xs"
                    color={subLabelColor}
                    _hover={{ color: labelColor }}
                    onClick={() => handleGreetingColorChange("auto")}
                  >
                    恢复自动
                  </Button>
                )}
              </HStack>
            </HStack>

            {/* 添加一条 */}
            <HStack spacing={2}>
              <Input
                size="sm"
                value={greetingDraft}
                onChange={(e) => setGreetingDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddGreeting();
                  }
                }}
                placeholder="输入一条问候语，回车添加"
                maxLength={MAX_GREETING_LENGTH}
                borderRadius="lg"
                fontSize="sm"
                bg={inputBg}
                borderColor={inputBorder}
              />
              <Button
                size="sm"
                borderRadius="lg"
                leftIcon={<LuPlus size={14} />}
                onClick={handleAddGreeting}
                isDisabled={!greetingDraft.trim() || greetingItems.length >= MAX_GREETINGS}
              >
                添加
              </Button>
            </HStack>

            {/* 现有列表 */}
            {greetingItems.length > 0 ? (
              <VStack spacing={1.5} align="stretch">
                {greetingItems.map((item, index) => (
                  <HStack
                    key={`${item}-${index}`}
                    px={2.5}
                    py={1.5}
                    borderRadius="md"
                    bg={inputBg}
                    border="1px solid"
                    borderColor={inputBorder}
                    justify="space-between"
                    spacing={2}
                  >
                    <HStack spacing={2} flex={1} minW={0}>
                      <Text
                        fontSize="2xs"
                        color={subLabelColor}
                        flexShrink={0}
                        minW="18px"
                      >
                        {index + 1}
                      </Text>
                      <Text
                        fontSize="sm"
                        color={labelColor}
                        isTruncated
                        title={item}
                      >
                        {item}
                      </Text>
                    </HStack>
                    <IconButton
                      aria-label="删除这条"
                      icon={<LuX size={12} />}
                      size="xs"
                      variant="ghost"
                      color={subLabelColor}
                      _hover={{ color: "red.400" }}
                      onClick={() => handleRemoveGreeting(index)}
                    />
                  </HStack>
                ))}
                <HStack justify="space-between" pt={1}>
                  <Text fontSize="2xs" color={subLabelColor}>
                    共 {greetingItems.length} 条
                    {greetingItems.length === 1 ? "（单条不轮播）" : ""}
                  </Text>
                  <Button
                    size="xs"
                    variant="ghost"
                    color={subLabelColor}
                    _hover={{ color: "red.400" }}
                    leftIcon={<LuRotateCcw size={12} />}
                    onClick={handleClearGreetings}
                  >
                    全部清空
                  </Button>
                </HStack>
              </VStack>
            ) : (
              <Text fontSize="xs" color={subLabelColor} fontStyle="italic">
                还没有自定义问候语，首页显示自动问候。
              </Text>
            )}

            {/* 轮播设置：只有 2 条以上才有意义 */}
            {greetingItems.length >= 2 && (
              <>
                <Divider />
                <HStack justify="space-between">
                  <Box flex={1}>
                    <Text fontSize="sm" color={labelColor} fontWeight="medium">
                      切换间隔
                    </Text>
                    <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                      每隔这么久换下一条
                    </Text>
                  </Box>
                  <CustomSelect
                    value={String(greetingInterval)}
                    onChange={handleGreetingIntervalChange}
                    options={GREETING_INTERVAL_OPTIONS.map((sec) => ({
                      value: String(sec),
                      label:
                        sec < 60
                          ? `${sec} 秒`
                          : `${Math.round(sec / 60)} 分钟`,
                    }))}
                    width="120px"
                  />
                </HStack>
                <HStack justify="space-between">
                  <Box flex={1}>
                    <Text fontSize="sm" color={labelColor} fontWeight="medium">
                      切换方式
                    </Text>
                    <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                      顺序：按列表往下走；随机：打乱着来（不会连着重复同一条）
                    </Text>
                  </Box>
                  <CustomSelect
                    value={greetingMode}
                    onChange={handleGreetingModeChange}
                    options={[
                      { value: "sequential", label: "顺序" },
                      { value: "random", label: "随机" },
                    ]}
                    width="100px"
                  />
                </HStack>
              </>
            )}
          </VStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.generalSettings.closeBehavior")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack justify="space-between" py={2}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.generalSettings.closeBehaviorLabel")}
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                {t("settings.generalSettings.closeBehaviorDesc")}
              </Text>
            </Box>
            <CustomSelect
              value={closeBehavior}
              onChange={handleCloseBehaviorChange}
              options={[
                // 补回 ask：这是默认值，缺了它下拉框会直接显示英文 "ask"，
                // 而且用户选了别的就再也选不回「每次询问」
                { value: "ask", label: t("settings.generalSettings.closeBehaviorAsk", "每次询问") },
                { value: "close", label: t("settings.generalSettings.closeDirectly") },
                { value: "minimize", label: t("settings.generalSettings.minimizeToTray") },
              ]}
              width="140px"
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.generalSettings.startupSection")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack justify="space-between" py={2}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.generalSettings.startupPage")}
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                {t("settings.generalSettings.startupPageDesc")}
              </Text>
            </Box>
            <CustomSelect
              value={startupPage}
              onChange={handleStartupPageChange}
              options={STARTUP_PAGES.map((p) => ({ value: p.value, label: t(p.labelKey) }))}
              width="140px"
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.navigation")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <VStack spacing={0} align="stretch">
            <HStack justify="space-between" py={2}>
              <Box flex={1}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  {t("settings.generalSettings.navPositionLabel")}
                  <Badge
                    ml={1.5}
                    fontSize="0.6rem"
                    variant="subtle"
                    px={1.5}
                    py={0.5}
                    borderRadius="full"
                    color={config.primaryColor}
                    bg={hexToRgba(config.primaryColor, 0.15)}
                  >
                    BETA
                  </Badge>
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  {t("settings.generalSettings.navPositionDesc")}
                </Text>
              </Box>
              <CustomSelect
                value={navPosition}
                onChange={handleNavPositionChange}
                options={[
                  { value: "left", label: t("settings.generalSettings.navPositionLeft") },
                  { value: "top", label: t("settings.generalSettings.navPositionTop") },
                ]}
                width="100px"
              />
            </HStack>
            <Divider />
            <HStack justify="space-between" py={2}>
              <Box flex={1}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  {t("settings.generalSettings.sidebarShowLabel")}
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  {t("settings.generalSettings.sidebarShowLabelDesc")}
                </Text>
              </Box>
              <CustomSelect
                value={String(sidebarShowLabel)}
                onChange={handleSidebarShowLabelChange}
                options={[
                  { value: "false", label: t("settings.generalSettings.sidebarShowLabelNoText") },
                  { value: "true", label: t("settings.generalSettings.sidebarShowLabelWithText") },
                ]}
                width="100px"
              />
            </HStack>
            <Divider />
            {/* 导航项拖拽排序列表已移除：
                那些页面（工具/优化/音乐/三角洲/Steam/喜加一等）已经从导航栏删除，
                留着一个空空的可勾选列表只会让人困惑。 */}
          </VStack>
        </LiquidGlassCard>
      </Box>
    </Box>
  );
}

function ThemeColorSettings() {
  const { t } = useTranslation();
  const {
    config,
    setPrimaryColor,
    resetToDefault,
  } = useThemeColor();
  
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const cardBorder = useColorModeValue("gray.200", "#333333");
  const presetBorderColor = useColorModeValue("gray.200", "#444444");
  const presetActiveBorderColor = useColorModeValue("gray.400", "#666666");
  
  const handlePresetClick = (color: string) => {
    setPrimaryColor(color);
  };
  
  return (
    <Box mb={6}>
      <Text
        fontSize="xs"
        fontWeight="semibold"
        color={subLabelColor}
        mb={3}
        textTransform="uppercase"
        letterSpacing="0.05em"
      >
        {t("settings.appearanceSettings.themeColor")}
      </Text>
      <LiquidGlassCard px={4} py={3} boxShadow="sm">
        <VStack spacing={4} align="stretch">
          <Box>
            <HStack mb={2}>
              <LuPalette size={14} />
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.appearanceSettings.presets")}
              </Text>
            </HStack>
            <HStack spacing={2} flexWrap="wrap">
              {PRESET_COLORS.map((preset) => (
                <Tooltip key={preset.value} label={t(preset.labelKey)}>
                  <Box
                    w="32px"
                    h="32px"
                    borderRadius="lg"
                    bg={preset.value}
                    cursor="pointer"
                    border="2px solid"
                    borderColor={config.primaryColor === preset.value ? presetActiveBorderColor : presetBorderColor}
                    boxShadow={config.primaryColor === preset.value ? "0 0 0 2px rgba(255,255,255,0.2)" : "none"}
                    onClick={() => handlePresetClick(preset.value)}
                    transition="all 0.2s"
                    _hover={{ transform: "scale(1.1)" }}
                  />
                </Tooltip>
              ))}
            </HStack>
          </Box>
          
          <Divider borderColor={cardBorder} />
          
          <Box>
            <Text fontSize="xs" color={subLabelColor} mb={2}>
              {t("settings.appearanceSettings.customColor")}
            </Text>
            <CustomColorPicker color={config.primaryColor} onChange={setPrimaryColor} />
          </Box>
          
          <HStack justify="flex-end">
            <Button
              size="xs"
              variant="ghost"
              onClick={resetToDefault}
            >
              {t("settings.appearanceSettings.resetToDefault")}
            </Button>
          </HStack>
        </VStack>
      </LiquidGlassCard>
    </Box>
  );
}

function AppearanceSettings() {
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
    dynamicVideoRotateMode,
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
    setDynamicVideoRotateMode,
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
    activePresetIndex,
    presetBackgrounds,
    setActivePresetIndex,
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
    const cur = trayMenuCfg.customItemIds;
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
  type CustomBgMode = "preset" | "image" | "dynamic" | "time";
  const isCustomBgMode = (m: string): m is CustomBgMode =>
    m === "preset" || m === "image" || m === "dynamic" || m === "time";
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
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          灵动岛常驻
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack justify="space-between" spacing={3}>
            <Box flex={1} minW={0}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                灵动岛常驻
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                开启后，正在播放音乐时顶部灵动岛常驻：上方滚动显示音乐名，下方左边显示播放到第几秒（已播/总秒数），
                右边三条杠播放动效；暂停或停止播放后自动收起。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              flexShrink={0}
              isChecked={islandMusicResidentEnabled}
              onChange={() => setIslandMusicResidentEnabled(!islandMusicResidentEnabled)}
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      {/* ── 全屏（铺满整屏含任务栏） ── */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          全屏
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <HStack justify="space-between" spacing={3}>
            <Box flex={1} minW={0}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                启用全屏功能
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                默认关闭（普通最大化只到任务栏之上）。开启后窗口直接铺满整块屏幕（包括任务栏区域）；
                全屏时点标题栏的最大化按钮即可退出全屏。每次最大化后灵动岛会提醒可使用全屏，最多提醒 3 次。
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              flexShrink={0}
              isChecked={fullscreenSettings.enabled}
              isDisabled={fullscreenBusy}
              onChange={() => void handleToggleFullscreen()}
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.appearanceSettings.theme")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack justify="space-between">
            <Text fontSize="sm" color={labelColor}>
              {t("settings.appearanceSettings.themeStyle")}
            </Text>
            <CustomSelect
              value={themeMode}
              onChange={handleThemeChange}
              options={themeOptions}
              width="140px"
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.appearanceSettings.appIcon", "程序图标")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack justify="space-between" align="center" spacing={4}>
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.appearanceSettings.appIconLabel", "托盘 / 任务栏图标")}
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                {t(
                  "settings.appearanceSettings.appIconDesc",
                  "选一张图片，程序会自动转成 .ico 放在根目录；不满意可以恢复默认"
                )}
              </Text>
            </Box>
            <HStack spacing={2} flexShrink={0}>
              <Box
                w="44px"
                h="44px"
                borderRadius="md"
                overflow="hidden"
                border="1px solid"
                borderColor={cardBorder}
                bg="rgba(0,0,0,0.25)"
                display="grid"
                placeItems="center"
              >
                {appIconPreview ? (
                  <img
                    src={appIconPreview}
                    alt="程序图标"
                    style={{ width: "100%", height: "100%", objectFit: "contain" }}
                  />
                ) : null}
              </Box>
              <Button
                size="xs"
                h="28px"
                px={3}
                borderRadius="full"
                bg={cmv("rgba(0,0,0,0.06)", "rgba(255,255,255,0.10)")}
                color={labelColor}
                border="1px solid"
                borderColor={cardBorder}
                _hover={{ bg: cmv("rgba(0,0,0,0.10)", "rgba(255,255,255,0.20)"), color: labelColor }}
                onClick={() => void handlePickAppIcon()}
              >
                {t("settings.appearanceSettings.appIconChoose", "选择图片")}
              </Button>
              {appIconCustom && (
                <Button
                  size="xs"
                  h="28px"
                  px={3}
                  borderRadius="full"
                  variant="ghost"
                  color={subLabelColor}
                  _hover={{
                    bg: cmv("rgba(0,0,0,0.06)", "rgba(255,255,255,0.12)"),
                    color: labelColor,
                  }}
                  onClick={() => void handleResetAppIcon()}
                >
                  {t("settings.appearanceSettings.appIconReset", "恢复默认")}
                </Button>
              )}
            </HStack>
          </HStack>
        </LiquidGlassCard>
      </Box>

      {/* ── 程序名（任务栏 / 托盘显示名字）── */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          程序名
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <VStack spacing={2.5} align="stretch">
            <Box>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                自定义程序名
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                任务栏（窗口标题）与托盘图标提示显示的名字；留空保存或点「恢复默认」即显示 Zeray-CardDock。当前：
                <Text as="span" color={labelColor} fontWeight="semibold">
                  {appDisplayNameCurrent || "Zeray-CardDock"}
                </Text>
              </Text>
            </Box>
            <HStack spacing={2}>
              <Input
                size="sm"
                value={appDisplayNameDraft}
                maxLength={40}
                onChange={(e) => setAppDisplayNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSaveAppDisplayName(appDisplayNameDraft);
                  }
                }}
                placeholder="留空 = 默认 Zeray-CardDock"
                borderRadius="lg"
                fontSize="sm"
                bg={cmv("white", "#1a1a1a")}
                borderColor={cardBorder}
              />
              <LiquidGlassButton
                size="xs"
                variant="outline"
                borderRadius="md"
                isLoading={appDisplayNameSaving}
                loadingText="保存中"
                onClick={() => void handleSaveAppDisplayName(appDisplayNameDraft)}
                flexShrink={0}
              >
                保存
              </LiquidGlassButton>
              <LiquidGlassButton
                size="xs"
                variant="outline"
                borderRadius="md"
                isDisabled={appDisplayNameSaving || (!appDisplayNameCurrent && !appDisplayNameDraft)}
                onClick={() => {
                  setAppDisplayNameDraft("");
                  void handleSaveAppDisplayName("");
                }}
                flexShrink={0}
              >
                恢复默认
              </LiquidGlassButton>
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* ── 自定义程序右键菜单（托盘图标右键菜单）── */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          自定义程序右键菜单
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <Text fontSize="xs" color={subLabelColor}>
              右键点击托盘里的程序图标时弹出的菜单。勾选要显示的内容；「打开主界面」「退出」默认必须显示，可改显示名字。
            </Text>

            {/* 打开主界面（默认必选，可改名） */}
            <HStack spacing={2.5} align="center">
              <ThemeSwitch size="sm" isChecked isDisabled flexShrink={0} />
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  打开主界面
                  <Text as="span" fontSize="10px" color={subLabelColor} fontWeight="normal" ml={1}>
                    （默认必选）
                  </Text>
                </Text>
              </Box>
              <Input
                size="xs"
                w="136px"
                maxLength={24}
                value={trayMenuCfg.openLabel}
                onChange={(e) => setTrayMenuCfg({ openLabel: e.target.value })}
                onBlur={(e) => {
                  const v = e.target.value.replace(/\s+/g, " ").trim();
                  if (!v) setTrayMenuCfg({ openLabel: "打开主界面" });
                  else if (v !== e.target.value) setTrayMenuCfg({ openLabel: v });
                }}
                borderRadius="md"
                fontSize="xs"
                bg={cmv("white", "#1a1a1a")}
                borderColor={cardBorder}
                placeholder="打开主界面"
                flexShrink={0}
              />
            </HStack>

            {/* 退出（默认必选，可改名） */}
            <HStack spacing={2.5} align="center">
              <ThemeSwitch size="sm" isChecked isDisabled flexShrink={0} />
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  退出
                  <Text as="span" fontSize="10px" color={subLabelColor} fontWeight="normal" ml={1}>
                    （默认必选）
                  </Text>
                </Text>
              </Box>
              <Input
                size="xs"
                w="136px"
                maxLength={24}
                value={trayMenuCfg.exitLabel}
                onChange={(e) => setTrayMenuCfg({ exitLabel: e.target.value })}
                onBlur={(e) => {
                  const v = e.target.value.replace(/\s+/g, " ").trim();
                  if (!v) setTrayMenuCfg({ exitLabel: "退出" });
                  else if (v !== e.target.value) setTrayMenuCfg({ exitLabel: v });
                }}
                borderRadius="md"
                fontSize="xs"
                bg={cmv("white", "#1a1a1a")}
                borderColor={cardBorder}
                placeholder="退出"
                flexShrink={0}
              />
            </HStack>

            <Divider borderColor={cardBorder} />

            {/* 展示收藏内容 */}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  展示收藏内容
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  只展示收藏的前 {TRAY_MENU_GROUP_LIMIT} 个（按程序列表默认顺序）
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={trayMenuCfg.showFavorites}
                onChange={() => setTrayMenuCfg({ showFavorites: !trayMenuCfg.showFavorites })}
              />
            </HStack>

            {/* 展示最近使用 */}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  展示最近使用
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  只展示最近使用的前 {TRAY_MENU_GROUP_LIMIT} 个程序
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={trayMenuCfg.showRecent}
                onChange={() => setTrayMenuCfg({ showRecent: !trayMenuCfg.showRecent })}
              />
            </HStack>

            {/* 自定义程序入口 */}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  自定义程序入口
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  从已经添加的程序里最多选 {TRAY_MENU_CUSTOM_LIMIT} 个，右键菜单里点一下直接打开；已选{" "}
                  {customMenuSelectedCount}/{TRAY_MENU_CUSTOM_LIMIT}
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={trayMenuCfg.showCustom}
                onChange={() => setTrayMenuCfg({ showCustom: !trayMenuCfg.showCustom })}
              />
            </HStack>

            {trayMenuCfg.showCustom &&
              (menuPickItems.length === 0 ? (
                <Text fontSize="xs" color={subLabelColor}>
                  还没有添加过任何程序卡片：先去首页添加程序，再回来勾选。
                </Text>
              ) : (
                <VStack spacing={1.5} align="stretch" maxH="220px" overflowY="auto" pr={1}>
                  {menuPickItems.map((it) => {
                    const selectedIdx = trayMenuCfg.customItemIds.indexOf(it.id);
                    const checked = selectedIdx >= 0;
                    const full = !checked && customMenuSelectedCount >= TRAY_MENU_CUSTOM_LIMIT;
                    return (
                      <Box
                        key={it.id}
                        role="checkbox"
                        aria-checked={checked}
                        data-menu-pick-id={it.id}
                        display="flex"
                        alignItems="center"
                        gap={2}
                        px={2.5}
                        py={1.5}
                        borderRadius="md"
                        border="1px solid"
                        borderColor={checked ? getActiveColor() : cardBorder}
                        bg={
                          checked
                            ? hexToRgba(getActiveColor(), 0.10)
                            : cmv("rgba(0,0,0,0.03)", "rgba(255,255,255,0.04)")
                        }
                        cursor={full ? "not-allowed" : "pointer"}
                        opacity={full ? 0.5 : 1}
                        transition="all 0.18s ease"
                        _hover={full ? undefined : { borderColor: getActiveColor() }}
                        onClick={() => {
                          if (full) return;
                          toggleCustomMenuId(it.id);
                        }}
                      >
                        <Box
                          w="16px"
                          h="16px"
                          borderRadius="4px"
                          border="2px solid"
                          borderColor={checked ? getActiveColor() : subLabelColor}
                          bg={checked ? getActiveColor() : "transparent"}
                          display="flex"
                          alignItems="center"
                          justifyContent="center"
                          flexShrink={0}
                          transition="all 0.18s ease"
                        >
                          {checked && <LuCheck size={11} color="var(--z-on-accent)" />}
                        </Box>
                        <Box flex={1} minW={0}>
                          <Text fontSize="xs" color={labelColor} fontWeight="medium" noOfLines={1}>
                            {it.name}
                          </Text>
                          <Text fontSize="10px" color={subLabelColor} noOfLines={1}>
                            {it.pageName} / {it.tabName} · {it.path}
                          </Text>
                        </Box>
                        {checked && (
                          <Text fontSize="10px" color={getActiveColor()} fontWeight="bold" flexShrink={0}>
                            #{selectedIdx + 1}
                          </Text>
                        )}
                      </Box>
                    );
                  })}
                </VStack>
              ))}
          </VStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.appearanceSettings.font")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <VStack spacing={0} align="stretch">
            <HStack justify="space-between">
              <Box flex={1}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  {t("settings.appearanceSettings.fontLabel")}
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  {t("settings.appearanceSettings.fontDesc")}
                </Text>
              </Box>
              <CustomSelect
                value={font}
                onChange={(val) => setFont(val)}
                options={fontOptions.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
                width="180px"
              />
            </HStack>
            <Divider />
            <HStack justify="space-between" py={2}>
              <Box flex={1}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  {t("settings.appearanceSettings.importCustomFontLabel")}
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  {t("settings.appearanceSettings.importCustomFontDesc")}
                </Text>
              </Box>
              <HStack spacing={2}>
                {importing && <Text fontSize="xs" color={subLabelColor}>{t("settings.appearanceSettings.importingFont")}</Text>}
                <LiquidGlassButton
                  size="xs"
                  variant="outline"
                  borderRadius="md"
                  leftIcon={<LuUpload size={12} />}
                  isLoading={importing}
                  onClick={() => {
                    const input = document.getElementById("custom-font-upload") as HTMLInputElement;
                    input?.click();
                  }}
                >
                  {t("settings.appearanceSettings.importFontButton")}
                </LiquidGlassButton>
              </HStack>
            </HStack>
            {fontOptions.filter(f => f.isCustom).length > 0 && (
              <>
                <Divider />
                {fontOptions.filter(f => f.isCustom).map((cf) => (
                  <HStack key={cf.value} justify="space-between" py={2}>
                    <Text fontSize="sm" color={labelColor} fontWeight="medium">
                      {cf.label}
                    </Text>
                    <HStack spacing={2}>
                      <Tooltip label={t("settings.appearanceSettings.removeFont")}>
                        <Box
                          w="24px"
                          h="24px"
                          borderRadius="md"
                          display="flex"
                          alignItems="center"
                          justifyContent="center"
                          cursor="pointer"
                          transition="all 0.2s"
                          _hover={{ bg: "rgba(255,0,0,0.1)" }}
                          onClick={() => removeCustomFont(cf.value)}
                        >
                          <LuX size={14} color="red" />
                        </Box>
                      </Tooltip>
                    </HStack>
                  </HStack>
                ))}
              </>
            )}
          </VStack>
        </LiquidGlassCard>
        <input
          id="custom-font-upload"
          type="file"
          accept=".ttf,.otf,.woff,.woff2"
          style={{ display: "none" }}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) {
              try {
                await importCustomFont(file);
              } catch (err) {
                if (err instanceof Error && err.message === "DUPLICATE_FONT") {
                  toast({
                    title: t("settings.appearanceSettings.duplicateFont"),
                    status: "warning",
                    duration: 2000,
                    isClosable: true,
                  });
                } else {
                  toast({
                    title: t("settings.appearanceSettings.importFontFailed"),
                    status: "error",
                    duration: 2000,
                    isClosable: true,
                  });
                }
              }
            }
            e.target.value = "";
          }}
        />
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.appearanceSettings.liquidGlass")}
          <Badge
            ml={2}
            fontSize="0.6rem"
            bg="rgba(var(--z-accent-rgb), 0.18)"
            color="var(--z-accent)"
            variant="subtle"
            px={2}
            py={0.5}
            borderRadius="full"
          >
            BETA
          </Badge>
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          {/* 玻璃质感三选一：关闭 / 液态玻璃 / 毛玻璃 */}
          <HStack spacing={2.5} align="stretch">
            {[
              {
                id: "off" as const,
                title: "关闭",
                desc: "实心卡片",
                // 预览：实心
                previewBg: cmv("rgba(0,0,0,0.06)", "rgba(255,255,255,0.08)"),
                previewFilter: "none",
                previewBorder: cmv("rgba(0,0,0,0.12)", "rgba(255,255,255,0.12)"),
                previewShadow: "none",
              },
              {
                id: "liquid" as const,
                title: "液态玻璃",
                desc: "折射高光",
                previewBg: cmv("rgba(255,255,255,0.28)", "rgba(255,255,255,0.10)"),
                previewFilter: "blur(6px) saturate(1.6)",
                previewBorder: cmv("rgba(255,255,255,0.75)", "rgba(255,255,255,0.38)"),
                previewShadow: `0 0 0 1px ${cmv("rgba(255,255,255,0.55)", "rgba(255,255,255,0.18)")} inset, 0 6px 18px ${cmv("rgba(120,140,255,0.25)", "rgba(120,140,255,0.30)")}`,
              },
              {
                id: "frost" as const,
                title: "毛玻璃",
                desc: "模糊磨砂",
                previewBg: cmv("rgba(255,255,255,0.36)", "rgba(16,16,18,0.42)"),
                previewFilter: "blur(9px) saturate(1.05)",
                previewBorder: cmv("rgba(255,255,255,0.6)", "rgba(255,255,255,0.16)"),
                previewShadow: "none",
              },
            ].map((opt) => {
              const active = glassStyle === opt.id;
              return (
                <Box
                  key={opt.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setGlassStyle(opt.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setGlassStyle(opt.id);
                  }}
                  flex={1}
                  px={3}
                  py={3}
                  borderRadius="2xl"
                  cursor="pointer"
                  border="1px solid"
                  borderColor={active ? getActiveColor() : cmv("rgba(0,0,0,0.10)", "rgba(255,255,255,0.10)")}
                  bg={active ? hexToRgba(getActiveColor(), 0.10) : "transparent"}
                  transition="all 0.25s cubic-bezier(0.4, 0, 0.2, 1)"
                  _hover={{
                    borderColor: getActiveColor(),
                    transform: "translateY(-2px)",
                  }}
                  _active={{ transform: "scale(0.97)" }}
                >
                  {/* 效果预览色块：用一块棋盘背景衬托玻璃质感 */}
                  <Box
                    h="34px"
                    mb={2}
                    borderRadius="lg"
                    position="relative"
                    overflow="hidden"
                    bg={cmv("#eef1f6", "#15171c")}
                    backgroundImage={`linear-gradient(45deg, ${cmv("rgba(0,0,0,0.06)", "rgba(255,255,255,0.06)")} 25%, transparent 25%, transparent 75%, ${cmv("rgba(0,0,0,0.06)", "rgba(255,255,255,0.06)")} 75%), linear-gradient(45deg, ${cmv("rgba(0,0,0,0.06)", "rgba(255,255,255,0.06)")} 25%, transparent 25%, transparent 75%, ${cmv("rgba(0,0,0,0.06)", "rgba(255,255,255,0.06)")} 75%)`}
                    backgroundSize="10px 10px"
                    backgroundPosition="0 0, 5px 5px"
                  >
                    <Box
                      position="absolute"
                      inset="4px"
                      borderRadius="md"
                      bg={opt.previewBg}
                      sx={{
                        backdropFilter: opt.previewFilter,
                        WebkitBackdropFilter: opt.previewFilter,
                        border: `1px solid ${opt.previewBorder}`,
                        boxShadow: opt.previewShadow,
                      }}
                    />
                  </Box>
                  <Text fontSize="sm" fontWeight={active ? "bold" : "medium"} color={active ? getActiveColor() : labelColor}>
                    {opt.title}
                  </Text>
                  <Text fontSize="2xs" color={subLabelColor} mt={0.5}>
                    {opt.desc}
                  </Text>
                </Box>
              );
            })}
          </HStack>

          {glassStyle !== "off" && (
            <Box mt={4} pt={3} borderTop="1px solid" borderColor={cmv("rgba(0,0,0,0.08)", "rgba(255,255,255,0.08)")}>
              <HStack justify="space-between" mb={2}>
                <Text fontSize="sm" color={labelColor}>
                  {glassStyle === "frost" ? "磨砂强度" : t("settings.appearanceSettings.liquidGlassBlurLabel")}
                </Text>
                <Text fontSize="sm" color={getActiveColor()} fontWeight="bold">{liquidGlassBlur}</Text>
              </HStack>
              <Slider
                value={liquidGlassBlur}
                min={1}
                max={100}
                step={1}
                onChange={(val) => setLiquidGlassBlur(val)}
              >
                <SliderTrack bg={cmv("gray.200", "gray.700")}>
                  <SliderFilledTrack bg={getActiveColor()} />
                </SliderTrack>
                <SliderThumb />
              </Slider>
            </Box>
          )}
          {liquidGlassEnabled && (
            <Box mt={4} pt={3} borderTop="1px solid" borderColor={glassSectionBorder}>
              <HStack justify="space-between">
                <Box flex={1}>
                  <Text fontSize="sm" color={labelColor} fontWeight="medium">
                    {t("settings.appearanceSettings.islandLiquidGlassLabel")}
                  </Text>
                  <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                    {t("settings.appearanceSettings.islandLiquidGlassDesc")}
                  </Text>
                </Box>
                <ThemeSwitch
                  size="md"
                  isChecked={islandLiquidGlassEnabled}
                  onChange={() => setIslandLiquidGlassEnabled(!islandLiquidGlassEnabled)}
                />
              </HStack>
              {islandLiquidGlassEnabled && (
                <>
                  <HStack justify="space-between" mt={3}>
                    <Text fontSize="sm" color={labelColor}>
                      {t("settings.appearanceSettings.islandGlassModeLabel")}
                    </Text>
                    <CustomSelect
                      value={islandGlassMode}
                      onChange={(val) => setIslandGlassMode(val as "real" | "frosted")}
                      width="160px"
                      options={[
                        { value: "frosted", label: t("settings.appearanceSettings.islandGlassModeFrosted") },
                        { value: "real", label: t("settings.appearanceSettings.islandGlassModeReal") },
                      ]}
                    />
                  </HStack>
                  <Text fontSize="xs" color={subLabelColor} mt={1}>
                    {islandGlassMode === "real"
                      ? t("settings.appearanceSettings.islandGlassModeRealDesc")
                      : t("settings.appearanceSettings.islandGlassModeFrostedDesc")}
                  </Text>
                </>
              )}
            </Box>
          )}
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.appearanceSettings.jellyBounce")}
          <Badge
            ml={2}
            fontSize="0.6rem"
            colorScheme="pink"
            variant="subtle"
            px={2}
            py={0.5}
            borderRadius="full"
          >
            BETA
          </Badge>
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <HStack justify="space-between">
            <Box flex={1}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.appearanceSettings.jellyBounceLabel")}
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                {t("settings.appearanceSettings.jellyBounceDesc")}
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              isChecked={jellyBounceEnabled}
              onChange={() => setJellyBounceEnabled(!jellyBounceEnabled)}
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      <ThemeColorSettings />

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          {t("settings.appearanceSettings.customBackground")}
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          <VStack spacing={4} align="stretch">
            <HStack justify="space-between">
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.appearanceSettings.customBackgroundLabel")}
              </Text>
              <ThemeSwitch
                size="md"
                isChecked={customBgActive}
                onChange={() => {
                  if (customBgActive) {
                    setBackgroundMode("none");
                    return;
                  }
                  // 当前没开自定义背景（纯色底 或 正启用下方 Wallpaper 壁纸）：
                  // 先停用 Wallpaper 壁纸（下方勾选框自动取消勾选），再恢复上一次的自定义背景模式
                  if (wallpaperEngineEnabled) {
                    setWallpaperEngineEnabled(false);
                  }
                  setBackgroundMode(lastCustomBgModeRef.current || "image");
                }}
              />
            </HStack>

            {backgroundMode !== "none" && (
              <>
                <Divider borderColor={cardBorder} />

                <HStack spacing={2}>
                  <LiquidGlassCard
                    flex={1}
                    px={3}
                    py={2}
                    cursor="pointer"
                    onClick={() => setBackgroundMode("preset")}
                    border="1px solid"
                    borderColor={backgroundMode === "preset" ? getActiveColor() : "transparent"}
                    bg={backgroundMode === "preset" ? `${getActiveColor()}15` : "transparent"}
                  >
                    <Text
                      fontSize="sm"
                      color={backgroundMode === "preset" ? modeButtonActiveColor : labelColor}
                      textAlign="center"
                      fontWeight="medium"
                    >
                      {t("settings.appearanceSettings.presetBackground")}
                    </Text>
                  </LiquidGlassCard>
                  <LiquidGlassCard
                    flex={1}
                    px={3}
                    py={2}
                    cursor="pointer"
                    onClick={() => setBackgroundMode("image")}
                    border="1px solid"
                    borderColor={backgroundMode === "image" ? getActiveColor() : "transparent"}
                    bg={backgroundMode === "image" ? `${getActiveColor()}15` : "transparent"}
                  >
                    <Text
                      fontSize="sm"
                      color={backgroundMode === "image" ? modeButtonActiveColor : labelColor}
                      textAlign="center"
                      fontWeight="medium"
                    >
                      {t("settings.appearanceSettings.imageBackground")}
                    </Text>
                  </LiquidGlassCard>
                  <LiquidGlassCard
                    flex={1}
                    px={3}
                    py={2}
                    cursor="pointer"
                    onClick={() => setBackgroundMode("dynamic")}
                    border="1px solid"
                    borderColor={backgroundMode === "dynamic" ? getActiveColor() : "transparent"}
                    bg={backgroundMode === "dynamic" ? `${getActiveColor()}15` : "transparent"}
                  >
                    <Text
                      fontSize="sm"
                      color={backgroundMode === "dynamic" ? modeButtonActiveColor : labelColor}
                      textAlign="center"
                      fontWeight="medium"
                    >
                      {t("settings.appearanceSettings.dynamicBackground")}
                    </Text>
                  </LiquidGlassCard>
                  <LiquidGlassCard
                    flex={1}
                    px={3}
                    py={2}
                    cursor="pointer"
                    onClick={() => setBackgroundMode("time")}
                    border="1px solid"
                    borderColor={backgroundMode === "time" ? getActiveColor() : "transparent"}
                    bg={backgroundMode === "time" ? `${getActiveColor()}15` : "transparent"}
                  >
                    <Text
                      fontSize="sm"
                      color={backgroundMode === "time" ? modeButtonActiveColor : labelColor}
                      textAlign="center"
                      fontWeight="medium"
                    >
                      {t("settings.appearanceSettings.timeBackground")}
                    </Text>
                  </LiquidGlassCard>
                </HStack>

                {/* 自动轮播：预设壁纸、自定义图片与多个视频壁纸共用同一个开关 */}
                {(backgroundMode === "preset" || backgroundMode === "image" || backgroundMode === "dynamic") && (
                  <HStack justify="space-between" w="full">
                    <Box>
                      <Text fontSize="sm" color={labelColor} fontWeight="medium">
                        {t("settings.appearanceSettings.carouselLabel")}
                      </Text>
                      <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                        {backgroundMode === "image"
                          ? t("settings.appearanceSettings.carouselDescImage")
                          : backgroundMode === "dynamic"
                            ? `每 10 秒按轮换规则自动切换视频壁纸（至少 2 个视频时生效）`
                            : t("settings.appearanceSettings.carouselDesc")}
                      </Text>
                    </Box>
                    <ThemeSwitch
                      size="md"
                      isChecked={carouselEnabled}
                      onChange={() => setCarouselEnabled(!carouselEnabled)}
                    />
                  </HStack>
                )}

                {/* 视频壁纸轮换规则：只支持顺序轮换 / 随机轮换 */}
                {backgroundMode === "dynamic" && dynamicBgVideos.length > 1 && (
                  <HStack justify="space-between" w="full">
                    <Box>
                      <Text fontSize="sm" color={labelColor} fontWeight="medium">
                        轮换规则
                      </Text>
                      <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                        {dynamicVideoRotateMode === "random"
                          ? "随机挑一个和当前不同的视频"
                          : "按列表顺序依次切换"}
                      </Text>
                    </Box>
                    <CustomSelect
                      value={dynamicVideoRotateMode}
                      onChange={(val) =>
                        setDynamicVideoRotateMode(val === "random" ? "random" : "sequential")
                      }
                      width="140px"
                      options={[
                        { value: "sequential", label: "顺序轮换" },
                        { value: "random", label: "随机轮换" },
                      ]}
                    />
                  </HStack>
                )}

                {backgroundMode === "preset" && (
                  <>
                    <HStack spacing={2} justify="flex-end">
                      {presetBackgrounds.map((preset, index) => (
                        <Box
                          key={preset.id}
                          position="relative"
                          w="160px"
                          h="90px"
                          borderRadius="lg"
                          overflow="hidden"
                          border="2px solid"
                          borderColor={index === activePresetIndex ? activeSlotBorder : emptySlotBorder}
                          cursor="pointer"
                          onClick={() => setActivePresetIndex(index)}
                          transition="all 0.2s"
                          _hover={{ borderColor: activeSlotBorder, transform: "scale(1.02)" }}
                        >
                          <img
                            src={preset.path}
                            alt={preset.name}
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "cover",
                            }}
                          />
                          {index === activePresetIndex && (
                            <Box
                              position="absolute"
                              bottom={1}
                              left="50%"
                              transform="translateX(-50%)"
                              bg="blue.500"
                              borderRadius="full"
                              px={1.5}
                              py={0.5}
                            >
                              <LuCheck size={10} color="white" />
                            </Box>
                          )}
                        </Box>
                      ))}
                    </HStack>
                  </>
                )}

                {backgroundMode === "image" && (
                  <HStack spacing={2} justify="flex-end">
                    {Array.from({ length: MAX_BG_IMAGES }, (_, i) => i).map((index) => (
                      <Box
                        key={index}
                        position="relative"
                        w="160px"
                        h="90px"
                        borderRadius="lg"
                        overflow="hidden"
                        border="2px solid"
                        borderColor={
                          customBgImages[index]
                            ? index === activeBgIndex
                              ? activeSlotBorder
                              : cardBorder
                            : emptySlotBorder
                        }
                        cursor={customBgImages[index] ? "pointer" : "default"}
                        onClick={() => {
                          if (customBgImages[index]) {
                            setActiveBgIndex(index);
                          }
                        }}
                        transition="all 0.2s"
                        _hover={
                          customBgImages[index]
                            ? { borderColor: activeSlotBorder, transform: "scale(1.02)" }
                            : {}
                        }
                      >
                        {customBgImages[index] ? (
                          <>
                            <img
                              src={backgroundAssetUrl(customBgImages[index]) ?? ""}
                              alt={`Background ${index + 1}`}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                              }}
                            />
                            <Box
                              position="absolute"
                              top={1}
                              right={1}
                              onClick={(e) => {
                                e.stopPropagation();
                                // 记住要删的路径：移除后自定义列表里就找不到它了
                                const removedPath = customBgImages[index];
                                removeCustomBgImage(index);
                                // 程序目录里的副本也一起删，别留垃圾
                                // （旧版 base64 数据不是文件，跳过）
                                if (
                                  removedPath &&
                                  !removedPath.startsWith("data:") &&
                                  /^[A-Za-z]:[\\/]/.test(removedPath) &&
                                  // 同一张图片可以加进多个槽位（内容哈希同名）：
                                  // 还有别的槽位指向它时不能删文件，否则剩下的那张直接破图
                                  !customBgImages.some((p, i) => i !== index && p === removedPath)
                                ) {
                                  void deleteBackgroundAsset(removedPath);
                                }
                              }}
                              bg="blackAlpha.600"
                              borderRadius="full"
                              p={0.5}
                              cursor="pointer"
                              _hover={{ bg: "blackAlpha.800" }}
                              transition="all 0.2s"
                            >
                              <LuX size={12} color="white" />
                            </Box>
                            {index === activeBgIndex && (
                              <Box
                                position="absolute"
                                bottom={1}
                                left="50%"
                                transform="translateX(-50%)"
                                bg="blue.500"
                                borderRadius="full"
                                px={1.5}
                                py={0.5}
                              >
                                <LuCheck size={10} color="white" />
                              </Box>
                            )}
                          </>
                        ) : (
                          <Flex
                            w="100%"
                            h="100%"
                            bg={emptySlotBg}
                            align="center"
                            justify="center"
                            cursor="pointer"
                            onClick={handleAddClick}
                            _hover={{ bg: cmv("gray.200", "#222222") }}
                            transition="all 0.2s"
                          >
                            <LuUpload size={18} color={subLabelColor} />
                          </Flex>
                        )}
                      </Box>
                    ))}
                    <input
                      id="bg-upload-new"
                      type="file"
                      accept="image/*"
                      style={{ display: "none" }}
                      onChange={handleImageUpload}
                    />
                  </HStack>
                )}

                {backgroundMode === "dynamic" && (
                  <>
                    <HStack spacing={2} justify="flex-end">
                      {Array.from({ length: MAX_BG_VIDEOS }, (_, i) => i).map((index) => {
                        const videoPath = dynamicBgVideos[index];
                        const videoUrl = videoPath ? backgroundAssetUrl(videoPath) : null;
                        const isActive = index === activeDynamicVideoIndex;
                        return (
                          <Box
                            key={index}
                            position="relative"
                            w="160px"
                            h="90px"
                            borderRadius="lg"
                            overflow="hidden"
                            border="2px solid"
                            borderColor={
                              videoPath
                                ? isActive
                                  ? activeSlotBorder
                                  : cardBorder
                                : emptySlotBorder
                            }
                            cursor={videoPath ? "pointer" : "default"}
                            onClick={() => {
                              if (videoPath) setActiveDynamicVideoIndex(index);
                            }}
                            transition="all 0.2s"
                            _hover={videoPath ? { borderColor: activeSlotBorder, transform: "scale(1.02)" } : {}}
                          >
                            {videoPath && videoUrl ? (
                              <>
                                <video
                                  src={videoUrl}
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
                                <Box
                                  position="absolute"
                                  top={1}
                                  right={1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const removedPath = dynamicBgVideos[index];
                                    removeDynamicBgVideo(index);
                                    // 程序目录里的副本一起删（和图片背景一致）；
                                    // ⚠️ 但同一个文件可能还被时间变换分组 / 其它槽位引用：
                                    //    同一源文件复制出来的路径完全相同（按内容哈希命名），
                                    //    直接删会把别处还在用的壁纸一起弄丢，必须确认没人引用再删。
                                    if (removedPath && /^[A-Za-z]:[\\/]/.test(removedPath)) {
                                      const usedByTimeGroup = timeBgGroups.some((g) =>
                                        Object.values(g.videos).includes(removedPath)
                                      );
                                      const stillInList = dynamicBgVideos.some(
                                        (p, i) => i !== index && p === removedPath
                                      );
                                      if (!usedByTimeGroup && !stillInList) {
                                        void deleteBackgroundAsset(removedPath);
                                      }
                                    }
                                  }}
                                  bg="blackAlpha.600"
                                  borderRadius="full"
                                  p={0.5}
                                  cursor="pointer"
                                  _hover={{ bg: "blackAlpha.800" }}
                                  transition="all 0.2s"
                                >
                                  <LuX size={12} color="white" />
                                </Box>
                                {isActive && (
                                  <Box
                                    position="absolute"
                                    bottom={1}
                                    left="50%"
                                    transform="translateX(-50%)"
                                    bg="blue.500"
                                    borderRadius="full"
                                    px={1.5}
                                    py={0.5}
                                  >
                                    <LuCheck size={10} color="white" />
                                  </Box>
                                )}
                              </>
                            ) : (
                              <Flex
                                w="100%"
                                h="100%"
                                bg={emptySlotBg}
                                align="center"
                                justify="center"
                                cursor="pointer"
                                onClick={handleVideoAddClick}
                                _hover={{ bg: cmv("gray.200", "#222222") }}
                                transition="all 0.2s"
                                flexDirection="column"
                                gap={1}
                              >
                                <LuUpload size={18} color={subLabelColor} />
                                <Text fontSize="xs" color={subLabelColor}>
                                  {t("settings.appearanceSettings.uploadVideo")}
                                </Text>
                              </Flex>
                            )}
                          </Box>
                        );
                      })}
                    </HStack>
                    <Text fontSize="xs" color={subLabelColor} textAlign="right">
                      最多 {MAX_BG_VIDEOS} 个视频；点击某个视频设为当前并停用自动轮播，点右上角 × 移除。
                    </Text>
                  </>
                )}

                {backgroundMode === "time" && (
                  <VStack spacing={3} align="stretch">
                    <LiquidGlassCard px={4} py={3}>
                      <VStack spacing={3} align="stretch">
                        <HStack justify="space-between" align="flex-start" spacing={3}>
                          <Box flex={1}>
                            <Text fontSize="sm" color={labelColor} fontWeight="medium">
                              {t("settings.appearanceSettings.timeBackground")}
                            </Text>
                            <Text fontSize="xs" color={subLabelColor} mt={1}>
                              按当前时间自动切换视频壁纸。每个分组必须填写名称，并至少上传「早晨」和「晚上」两个视频（中午、下午可选，未上传时沿用前一个时间段的视频）。
                            </Text>
                          </Box>
                          <HStack spacing={2} flexShrink={0}>
                            <LiquidGlassButton
                              size="xs"
                              variant="outline"
                              borderRadius="md"
                              leftIcon={<LuPlus size={12} />}
                              onClick={handleAddTimeGroup}
                              flexShrink={0}
                            >
                              添加分组
                            </LiquidGlassButton>
                          </HStack>
                        </HStack>

                        <Divider borderColor={cardBorder} />

                        <Box>
                          <HStack justify="space-between" mb={2} spacing={2}>
                            <Text fontSize="xs" color={labelColor} fontWeight="medium">
                              时间段划分（可微调开始时间）
                            </Text>
                            <Text fontSize="10px" color={subLabelColor}>
                              顺序需满足 早晨 &lt; 中午 &lt; 下午 &lt; 晚上
                            </Text>
                          </HStack>
                          <HStack spacing={2} align="flex-start">
                            {TIME_PERIODS.map((period) => (
                              <Box key={period.key} flex={1} minW={0}>
                                <Text fontSize="xs" color={labelColor} mb={1} fontWeight="medium">
                                  {period.label}
                                  {period.required && (
                                    <Text as="span" fontSize="10px" color="orange.400" ml={1}>
                                      必填
                                    </Text>
                                  )}
                                </Text>
                                <Input
                                  type="time"
                                  size="sm"
                                  value={timeBgBoundaries[period.key]}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (!v) return; // 输入未完成时忽略
                                    const ok = setTimeBgBoundary(period.key, v);
                                    if (!ok) {
                                      toast({
                                        title: "时间顺序不正确",
                                        description: "需满足：早晨 < 中午 < 下午 < 晚上（晚上到次日早晨）",
                                        status: "warning",
                                        duration: 3000,
                                        isClosable: true,
                                      });
                                    }
                                  }}
                                  bg={emptySlotBg}
                                  borderColor={cardBorder}
                                  color={labelColor}
                                  borderRadius="md"
                                  sx={{ colorScheme: inputColorScheme }}
                                />
                                <Text fontSize="10px" color={subLabelColor} mt={1}>
                                  {getTimePeriodRangeLabel(period.key, timeBgBoundaries)}
                                </Text>
                              </Box>
                            ))}
                          </HStack>
                        </Box>

                        {timeBgGroups.length > 0 && (
                          <Text fontSize="xs" color={activeTimeGroup ? subLabelColor : "orange.400"}>
                            {activeTimeGroup
                              ? `当前生效：${activeTimeGroup.name.trim()}（${TIME_PERIODS.find((p) => p.key === getTimePeriodKey(timeBgNow, timeBgBoundaries))?.label}时段）`
                              : "还没有可用的分组：请补全分组名称，并至少上传早晨和晚上两个视频"}
                          </Text>
                        )}
                      </VStack>
                    </LiquidGlassCard>

                    {timeBgGroups.length === 0 ? (
                      <Flex
                        direction="column"
                        align="center"
                        justify="center"
                        py={8}
                        gap={1}
                        border="1px dashed"
                        borderColor={cardBorder}
                        borderRadius="lg"
                      >
                        <Text fontSize="sm" color={subLabelColor}>还没有任何分组</Text>
                        <Text fontSize="xs" color={subLabelColor}>点击「添加分组」创建第一组时间变换壁纸</Text>
                      </Flex>
                    ) : (
                      timeBgGroups.map((group) => {
                        const complete = isTimeBgGroupComplete(group);
                        const inUse = activeTimeGroup?.id === group.id;
                        const missingParts = [
                          !group.name.trim() ? "填写分组名称" : "",
                          !group.videos.morning ? "上传早晨视频" : "",
                          !group.videos.evening ? "上传晚上视频" : "",
                        ].filter(Boolean);
                        return (
                          <LiquidGlassCard key={group.id} px={4} py={3}>
                            <VStack spacing={3} align="stretch">
                              <HStack spacing={2}>
                                <Input
                                  value={group.name}
                                  onChange={(e) => renameTimeBgGroup(group.id, e.target.value)}
                                  placeholder="给分组起个名字（必填）"
                                  maxLength={32}
                                  size="sm"
                                  autoFocus={group.id === newTimeGroupId}
                                  bg="transparent"
                                  borderColor={group.name.trim() ? cardBorder : "orange.400"}
                                  color={labelColor}
                                  _placeholder={{ color: subLabelColor }}
                                  _focus={{ borderColor: getActiveColor(), boxShadow: `0 0 0 1px ${getActiveColor()}` }}
                                  borderRadius="md"
                                  flex={1}
                                />
                                {inUse ? (
                                  <Badge
                                    colorScheme="green"
                                    variant="subtle"
                                    borderRadius="full"
                                    px={2}
                                    py={0.5}
                                    display="inline-flex"
                                    alignItems="center"
                                    gap={1}
                                    flexShrink={0}
                                  >
                                    <LuCheck size={11} /> 使用中
                                  </Badge>
                                ) : (
                                  <Button
                                    size="xs"
                                    variant="outline"
                                    borderRadius="md"
                                    borderColor={complete ? getActiveColor() : cardBorder}
                                    color={labelColor}
                                    flexShrink={0}
                                    onClick={() => handleActivateTimeGroup(group)}
                                  >
                                    设为当前
                                  </Button>
                                )}
                                <IconButton
                                  aria-label="删除分组"
                                  icon={<LuTrash2 size={14} />}
                                  size="xs"
                                  variant="ghost"
                                  color={subLabelColor}
                                  flexShrink={0}
                                  onClick={() => deleteTimeBgGroup(group.id)}
                                  _hover={{ color: "red.400" }}
                                />
                              </HStack>

                              <HStack spacing={2} align="stretch">
                                {TIME_PERIODS.map((period) => {
                                  const videoPath = group.videos[period.key];
                                  const videoUrl = backgroundAssetUrl(videoPath);
                                  return (
                                    <Box key={period.key} flex={1} minW={0}>
                                      <HStack justify="space-between" mb={1} spacing={1}>
                                        <HStack spacing={1}>
                                          <Text fontSize="xs" fontWeight="medium" color={labelColor}>
                                            {period.label}
                                          </Text>
                                          {period.required && (
                                            <Text fontSize="10px" color="orange.400">必填</Text>
                                          )}
                                        </HStack>
                                        <Text fontSize="10px" color={subLabelColor} noOfLines={1}>
                                          {getTimePeriodRangeLabel(period.key, timeBgBoundaries)}
                                        </Text>
                                      </HStack>
                                      <Box
                                        position="relative"
                                        aspectRatio="16 / 9"
                                        borderRadius="lg"
                                        overflow="hidden"
                                        border="1px solid"
                                        borderColor={videoPath ? cardBorder : emptySlotBorder}
                                        bg={emptySlotBg}
                                      >
                                        {videoPath && videoUrl ? (
                                          <>
                                            <video
                                              src={videoUrl}
                                              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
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
                                            <Box
                                              position="absolute"
                                              top={1}
                                              right={1}
                                              onClick={() => removeTimeBgGroupVideo(group.id, period.key)}
                                              bg="blackAlpha.600"
                                              borderRadius="full"
                                              p={0.5}
                                              cursor="pointer"
                                              _hover={{ bg: "blackAlpha.800" }}
                                              transition="all 0.2s"
                                            >
                                              <LuX size={11} color="white" />
                                            </Box>
                                          </>
                                        ) : (
                                          <Flex
                                            w="100%"
                                            h="100%"
                                            align="center"
                                            justify="center"
                                            flexDirection="column"
                                            gap={1}
                                            cursor="pointer"
                                            onClick={() => void handleTimeGroupVideoAdd(group.id, period.key, period.label)}
                                            _hover={{ bg: cmv("gray.200", "#222222") }}
                                            transition="all 0.2s"
                                          >
                                            <LuUpload size={16} color={subLabelColor} />
                                            <Text fontSize="10px" color={subLabelColor}>上传视频</Text>
                                          </Flex>
                                        )}
                                      </Box>
                                    </Box>
                                  );
                                })}
                              </HStack>

                              {!complete && (
                                <Text fontSize="xs" color="orange.400">
                                  分组未完成：{missingParts.join("、")}
                                </Text>
                              )}
                            </VStack>
                          </LiquidGlassCard>
                        );
                      })
                    )}
                  </VStack>
                )}
              </>
            )}

            <Divider borderColor={cardBorder} />
            <HStack justify="space-between">
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                {t("settings.appearanceSettings.backgroundBlurLabel")}
              </Text>
              <Text fontSize="sm" color={getActiveColor()} fontWeight="bold">{backgroundBlur}px</Text>
            </HStack>
            <Slider
              value={backgroundBlur}
              min={0}
              max={30}
              step={1}
              onChange={(val) => setBackgroundBlur(val)}
            >
              <SliderTrack bg={cmv("gray.200", "gray.700")}>
                <SliderFilledTrack bg={getActiveColor()} />
              </SliderTrack>
              <SliderThumb />
            </Slider>
            <Text fontSize="xs" color={subLabelColor}>
              {t("settings.appearanceSettings.backgroundBlurHint")}
            </Text>
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* ── 本机 Wallpaper Engine 壁纸（外观页最底部）── */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          本机 Wallpaper Engine 壁纸
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={0} align="stretch" minW={0} w="full">
            {!wallpaperEngineInstalled && (
              <Text fontSize="xs" color="red.400" fontWeight="medium" mb={2}>
                没有安装 local_wallpapers，请运行 安装依赖.py
              </Text>
            )}
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  启用本机 Wallpaper Engine 壁纸
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  勾选后直接开始播放工坊壁纸（没选过默认播第 1 个；关闭自动轮播时单视频无限循环，开启后按下方规则轮换）；与上方自定义背景互斥，启用其中一个会自动取消勾选另一个
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={wallpaperEngineEnabled}
                isDisabled={!wallpaperEngineInstalled}
                opacity={wallpaperEngineInstalled ? 1 : 0.35}
                filter={wallpaperEngineInstalled ? undefined : "grayscale(1)"}
                title={
                  wallpaperEngineInstalled
                    ? undefined
                    : "没有安装 local_wallpapers，请运行 安装依赖.py"
                }
                onChange={() => {
                  if (!wallpaperEngineInstalled) return;
                  setWallpaperEngineEnabled(!wallpaperEngineEnabled);
                }}
              />
            </HStack>

            <Divider my={3} borderColor={cardBorder} />
                <HStack justify="space-between" spacing={3} align="flex-start">
                  <Box flex={1} minW={0}>
                    <Text fontSize="xs" color={subLabelColor}>
                      由作者自发布库 local-wallpapers 扫描；只读取工坊原文件不复制。未安装 Steam /
                      Wallpaper Engine 或库时会给出提示。
                    </Text>
                    {wallpaperScanMessage && (
                      <Text
                        fontSize="xs"
                        color={wallpaperScanError ? "orange.300" : subLabelColor}
                        mt={1}
                      >
                        {wallpaperScanMessage}
                      </Text>
                    )}
                  </Box>
                  <LiquidGlassButton
                    size="xs"
                    variant="outline"
                    borderRadius="md"
                    leftIcon={<LuRotateCcw size={12} />}
                    isLoading={wallpaperScanning}
                    loadingText="扫描中"
                    isDisabled={!wallpaperEngineInstalled}
                    _disabled={{
                      opacity: 0.4,
                      cursor: "not-allowed",
                      filter: "grayscale(1)",
                    }}
                    onClick={() => void handleScanWallpaperEngine()}
                    flexShrink={0}
                  >
                    扫描本机壁纸
                  </LiquidGlassButton>
                </HStack>

                {wallpaperEngineItems.length === 0 && !wallpaperScanMessage && (
                  <Text fontSize="xs" color={subLabelColor} mt={2}>
                    点击「扫描本机壁纸」查找 Wallpaper Engine 工坊里的视频壁纸。
                  </Text>
                )}

                {wallpaperEngineItems.length > 0 && (
                  <>
                    <HStack justify="space-between" mt={3}>
                      <Box flex={1}>
                        <Text fontSize="sm" color={labelColor} fontWeight="medium">
                          自动轮播
                        </Text>
                        <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                          每 10 秒按轮换规则自动切换工坊壁纸（至少 2 个视频时生效）
                        </Text>
                      </Box>
                      <ThemeSwitch
                        size="md"
                        isChecked={carouselEnabled}
                        onChange={() => setCarouselEnabled(!carouselEnabled)}
                      />
                    </HStack>

                    {wallpaperEngineItems.length > 1 && (
                      <HStack justify="space-between" mt={3}>
                        <Box flex={1}>
                          <Text fontSize="sm" color={labelColor} fontWeight="medium">
                            轮换规则
                          </Text>
                          <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                            {dynamicVideoRotateMode === "random"
                              ? "随机挑一个和当前不同的视频"
                              : "按列表顺序依次切换"}
                          </Text>
                        </Box>
                        <CustomSelect
                          value={dynamicVideoRotateMode}
                          onChange={(val) =>
                            setDynamicVideoRotateMode(val === "random" ? "random" : "sequential")
                          }
                          width="140px"
                          options={[
                            { value: "sequential", label: "顺序轮换" },
                            { value: "random", label: "随机轮换" },
                          ]}
                        />
                      </HStack>
                    )}

                    <Text fontSize="xs" color={subLabelColor} mt={3}>
                      已扫描到 {wallpaperEngineItems.length} 个视频壁纸；点击卡片设为当前背景（会停用自动轮播），
                      鼠标悬停可预览；把鼠标移到卡片上，点右上角下载小按钮可下载到程序内部（已下载的在最下方胶囊里管理）。
                    </Text>
                    <HStack
                      spacing={2}
                      mt={2}
                      pb={1}
                      align="flex-start"
                      w="full"
                      maxW="full"
                      minW={0}
                      overflowX="auto"
                      overflowY="hidden"
                    >
                      {wallpaperEngineItems.map((item, index) => {
                        const isActive =
                          backgroundMode === "wallpaper" &&
                          !wallpaperUsesDownloaded &&
                          index === activeWallpaperEngineIndex;
                        const url = workshopWallpaperUrl(item.path);
                        const task = wallpaperDownloads[item.path];
                        const downloadedItem = downloadedBySource.get(item.path.toLowerCase());
                        const isDownloaded = !!downloadedItem || (task?.state === "done" && !!task.file);
                        const isDownloading = !isDownloaded && task?.state === "downloading";
                        const isFailed = !isDownloaded && task?.state === "error";
                        const dlTitle = isDownloaded
                          ? "已下载到程序内部（在下方「已下载的工坊壁纸」里管理）"
                          : isDownloading
                            ? task?.stage === "converting"
                              ? "正在转码为 H.264… 点击取消下载"
                              : `正在下载 ${Math.round(task?.percent ?? 0)}%… 点击取消下载`
                            : isFailed
                              ? `下载失败：${task?.message || "未知错误"}（点击重试）`
                              : "下载到程序内部（wallpapers/）";
                        return (
                          <Box
                            key={item.path}
                            role="group"
                            position="relative"
                            w="160px"
                            h="90px"
                            flexShrink={0}
                            borderRadius="lg"
                            overflow="hidden"
                            border="2px solid"
                            borderColor={isActive ? activeSlotBorder : cardBorder}
                            cursor="pointer"
                            onClick={() => setActiveWallpaperEngineIndex(index)}
                            transition="all 0.2s"
                            _hover={{ borderColor: activeSlotBorder, transform: "scale(1.02)" }}
                            title={item.name}
                          >
                            <WallpaperThumb thumbPath={item.path} videoUrl={url} />
                            <Box
                              position="absolute"
                              bottom={0}
                              left={0}
                              right={0}
                              px={1.5}
                              py={1}
                              bg="rgba(0,0,0,0.55)"
                              pointerEvents="none"
                            >
                              <Text fontSize="10px" color="white" noOfLines={1}>
                                {item.name}
                              </Text>
                            </Box>
                            {isActive && (
                              <Box
                                position="absolute"
                                top={1}
                                left={1}
                                bg="blue.500"
                                borderRadius="full"
                                px={1.5}
                                py={0.5}
                                pointerEvents="none"
                              >
                                <LuCheck size={10} color="white" />
                              </Box>
                            )}
                            {/* 下载小按钮：只在鼠标移到卡片上时出现（下载中 / 失败态常显，方便看进度与重试） */}
                            <Box
                              position="absolute"
                              top={1}
                              right={1}
                              role="button"
                              aria-label={dlTitle}
                              title={dlTitle}
                              minW="22px"
                              h="22px"
                              px={isDownloading ? "5px" : 0}
                              display="flex"
                              alignItems="center"
                              justifyContent="center"
                              borderRadius="full"
                              bg={
                                isFailed
                                  ? "rgba(180,90,10,0.86)"
                                  : isDownloaded
                                    ? "rgba(22,120,70,0.86)"
                                    : "rgba(0,0,0,0.64)"
                              }
                              color="white"
                              fontSize="8.5px"
                              fontWeight="bold"
                              style={{ fontVariantNumeric: "tabular-nums" }}
                              lineHeight={1}
                              opacity={isDownloading || isFailed ? 1 : 0}
                              transition="opacity 0.18s ease, transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1), background 0.18s ease"
                              _groupHover={{ opacity: 1 }}
                              _hover={{ transform: "scale(1.12)", bg: "rgba(0,0,0,0.82)" }}
                              _active={{ transform: "scale(0.9)" }}
                              cursor={isDownloaded ? "default" : "pointer"}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isDownloaded) return;
                                if (isDownloading) {
                                  void cancelWallpaperDownloadTask(item.path);
                                  return;
                                }
                                void beginWallpaperDownload({
                                  name: item.name,
                                  path: item.path,
                                  size: item.size,
                                });
                              }}
                            >
                              {isDownloading ? (
                                task?.stage === "converting" ? "转…" : `${Math.round(task?.percent ?? 0)}%`
                              ) : isDownloaded ? (
                                <LuCheck size={11} color="white" />
                              ) : isFailed ? (
                                <LuRotateCcw size={11} color="white" />
                              ) : (
                                <LuDownload size={12} color="white" />
                              )}
                            </Box>
                          </Box>
                        );
                      })}
                    </HStack>
                  </>
                )}
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* ── 已下载的工坊壁纸（新胶囊，紧接在上方「本机 Wallpaper Engine 壁纸」下面）── */}
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          已下载的工坊壁纸
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={0} align="stretch" minW={0} w="full">
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  启用本机 wallpaper 壁纸
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  勾选后直接播放已下载到程序里的工坊壁纸：会自动联动勾选上方的「启用本机 Wallpaper Engine 壁纸」，
                  上方「启用自定义背景」按互斥规则自动停止（并记住上次自定义模式）；轮换沿用上方的「自动轮播」与「轮换规则（顺序 / 随机）」
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                flexShrink={0}
                isChecked={downloadedWallpaperEnabled}
                isDisabled={downloadedWallpapers.length === 0}
                opacity={downloadedWallpapers.length === 0 ? 0.35 : 1}
                filter={downloadedWallpapers.length === 0 ? "grayscale(1)" : undefined}
                title={
                  downloadedWallpapers.length === 0
                    ? "还没有已下载的壁纸：把鼠标移到上方工坊壁纸卡片上，点右上角下载按钮"
                    : "勾选后直接播放已下载的工坊壁纸"
                }
                onChange={() => {
                  if (downloadedWallpapers.length === 0) {
                    toast({
                      title: "还没有已下载的壁纸",
                      description: "把鼠标移到上方工坊壁纸卡片上，点右上角下载小按钮即可下载到程序内部",
                      status: "warning",
                      duration: 3200,
                      isClosable: true,
                    });
                    return;
                  }
                  setDownloadedWallpaperEnabled(!downloadedWallpaperEnabled);
                }}
              />
            </HStack>

            {downloadedWallpapers.length === 0 ? (
              <Text fontSize="xs" color={subLabelColor} mt={3}>
                还没有已下载的壁纸。把鼠标移到上方「本机 Wallpaper Engine 壁纸」的卡片上，
                点右上角的下载小按钮，就能把工坊壁纸复制进程序目录 wallpapers/（之后不依赖 Steam 原文件，重启 / 换机器仍在）。
              </Text>
            ) : (
              <>
                <Divider my={3} borderColor={cardBorder} />
                <Text fontSize="xs" color={subLabelColor}>
                  已下载 {downloadedWallpapers.length} 张；点击卡片设为当前背景（会停用自动轮播），
                  鼠标悬停可预览，点卡片右上角 × 即删除（同时删掉程序里的文件）
                </Text>
                <HStack
                  spacing={2}
                  mt={2}
                  pb={1}
                  align="flex-start"
                  w="full"
                  maxW="full"
                  minW={0}
                  overflowX="auto"
                  overflowY="hidden"
                >
                  {downloadedWallpapers.map((item, index) => {
                    const isActive = wallpaperUsesDownloaded && index === activeDownloadedIndex;
                    const url = downloadedWallpaperUrl(item.file);
                    const deleting = !!deletingDownloaded[item.file];
                    return (
                      <Box
                        key={item.file}
                        role="group"
                        position="relative"
                        w="160px"
                        h="90px"
                        flexShrink={0}
                        borderRadius="lg"
                        overflow="hidden"
                        border="2px solid"
                        borderColor={isActive ? activeSlotBorder : cardBorder}
                        cursor="pointer"
                        opacity={deleting ? 0.55 : 1}
                        onClick={() => {
                          if (!deleting) setActiveDownloadedIndex(index);
                        }}
                        transition="all 0.2s"
                        _hover={{ borderColor: activeSlotBorder, transform: "scale(1.02)" }}
                        title={item.name}
                      >
                        <WallpaperThumb thumbPath={`wallpapers/${item.file}`} videoUrl={url} />
                        <Box
                          position="absolute"
                          bottom={0}
                          left={0}
                          right={0}
                          px={1.5}
                          py={1}
                          bg="rgba(0,0,0,0.55)"
                          pointerEvents="none"
                        >
                          <Text fontSize="10px" color="white" noOfLines={1}>
                            {item.name}
                          </Text>
                        </Box>
                        {isActive && (
                          <Box
                            position="absolute"
                            top={1}
                            left={1}
                            bg="blue.500"
                            borderRadius="full"
                            px={1.5}
                            py={0.5}
                            pointerEvents="none"
                          >
                            <LuCheck size={10} color="white" />
                          </Box>
                        )}
                        {/* 删除框：壁纸右上角，点击即删（正在播放的会先切走再删，失败自动回滚） */}
                        <Box
                          position="absolute"
                          top={1}
                          right={1}
                          role="button"
                          aria-label="删除已下载壁纸"
                          title={deleting ? "正在删除…" : "删除（同时删掉程序里的文件）"}
                          w="22px"
                          h="22px"
                          display="flex"
                          alignItems="center"
                          justifyContent="center"
                          borderRadius="6px"
                          bg="rgba(0,0,0,0.62)"
                          color="white"
                          border="1px solid rgba(255,255,255,0.28)"
                          cursor={deleting ? "wait" : "pointer"}
                          transition="all 0.18s ease"
                          opacity={deleting ? 0.6 : 1}
                          _hover={{ bg: "rgba(220,60,60,0.92)", borderColor: "rgba(255,255,255,0.55)" }}
                          _active={{ transform: "scale(0.9)" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteDownloadedWallpaper(item);
                          }}
                        >
                          <LuX size={12} color="white" />
                        </Box>
                      </Box>
                    );
                  })}
                </HStack>
              </>
            )}
          </VStack>
        </LiquidGlassCard>
      </Box>
    </Box>
  );
}

function AudioSettings() {
  const { getActiveColor } = useThemeColor();
  const toast = useDynamicIsland("settings");
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const cardBorder = useColorModeValue("gray.200", "#333333");
  const modeButtonActiveColor = useColorModeValue("gray.800", "white");
  const {
    tracks,
    currentIndex,
    isPlaying,
    playMode,
    loopSingle,
    volume,
    sourceMode,
    audioStopped,
    addTrack,
    addTracks,
    removeTrack,
    reorderTracks,
    setPlayMode,
    setLoopSingle,
    setVolume,
    setSourceMode,
    setAudioStopped,
    playTrackAt,
    togglePlay,
  } = useAudio();

  const [addingMode, setAddingMode] = useState<"file" | "folder" | null>(null);
  const adding = addingMode !== null;
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const tracksOrderRef = useRef<AudioTrack[]>(tracks);
  tracksOrderRef.current = tracks;
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const pressTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{ id: string; startX: number; startY: number; active: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
    };
  }, []);

  // 长按进入拖拽后：在全局 pointermove 里按各行位置实时调整顺序
  useEffect(() => {
    if (!draggingId) return;
    const onMove = (ev: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st || !st.active) return;
      const order = tracksOrderRef.current;
      const from = order.findIndex((t) => t.id === st.id);
      if (from < 0) return;
      const rects = Object.entries(rowRefs.current)
        .filter(([id, el]) => !!el && order.some((t) => t.id === id))
        .map(([id, el]) => ({ id, rect: el!.getBoundingClientRect() }))
        .sort((a, b) => a.rect.top - b.rect.top);
      if (!rects.length) return;
      let targetId = rects[rects.length - 1].id;
      for (const item of rects) {
        if (ev.clientY < item.rect.bottom) {
          targetId = item.id;
          break;
        }
      }
      const to = order.findIndex((t) => t.id === targetId);
      if (to >= 0 && to !== from) reorderTracks(from, to);
    };
    const finish = () => {
      const st = dragStateRef.current;
      if (st) st.active = false;
      dragStateRef.current = null;
      setDraggingId(null);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 120);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [draggingId, reorderTracks]);

  const handleRowPointerDown = (e: React.PointerEvent, track: AudioTrack) => {
    if (audioStopped) return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest("button")) return;
    suppressClickRef.current = false;
    dragStateRef.current = { id: track.id, startX: e.clientX, startY: e.clientY, active: false };
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      const st = dragStateRef.current;
      if (!st || st.id !== track.id) return;
      st.active = true;
      suppressClickRef.current = true;
      setDraggingId(track.id);
    }, 320);
  };

  const handleRowPointerMove = (e: React.PointerEvent) => {
    const st = dragStateRef.current;
    if (!st || st.active) return;
    if (Math.abs(e.clientX - st.startX) > 8 || Math.abs(e.clientY - st.startY) > 8) {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      dragStateRef.current = null;
    }
  };

  const handleRowPointerUp = () => {
    const st = dragStateRef.current;
    if (st && !st.active) {
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      dragStateRef.current = null;
    }
  };

  const handleAddMusic = async () => {
    if (adding || audioStopped) return;
    setAddingMode("file");
    try {
      // 一步完成弹窗 + 复制（一次 IPC + 快速复制 + 已存在复用），比之前拆成两步快很多
      const res = await pickAndCopyAudioFile();
      if (!res.ok) {
        if (res.cancelled) return;
        if (res.code === "bad_name") {
          toast({
            title: "文件名过于离谱，请改名后再添加",
            description: `${res.name || "该文件"}：${res.message || "文件名不规范"}`,
            status: "warning",
            duration: 6500,
            isClosable: true,
          });
          return;
        }
        toast({
          title: "添加音乐失败",
          description: res.message || "无法复制到程序目录 audio/",
          status: "error",
          duration: 4500,
          isClosable: true,
        });
        return;
      }
      const file = res.file || "";
      if (!file) {
        toast({ title: "添加音乐失败", description: "后端没有返回文件名", status: "error", duration: 3500, isClosable: true });
        return;
      }
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const name = res.name || file;
      const added = addTrack({ id, name, file });
      if (!added) {
        toast({
          title: "这首音乐已经在候选列表里了",
          status: "warning",
          duration: 2500,
          isClosable: true,
        });
        return;
      }
      toast({
        title: "已添加候选音乐",
        description: `${name}（${((res.size || 0) / 1024 / 1024).toFixed(1)} MB，已保存到程序目录 audio/）`,
        status: "success",
        duration: 2400,
        isClosable: true,
      });
    } finally {
      setAddingMode(null);
    }
  };

  const handleAddMusicFolder = async () => {
    if (adding || audioStopped) return;
    setAddingMode("folder");
    try {
      // 一次 IPC 完成整个文件夹（含子文件夹）的扫描 + 批量复制，最后灵动岛汇报统计
      const res = await pickAndCopyAudioFolder();
      if (!res.ok) {
        if (res.cancelled) return;
        toast({
          title: "批量添加音乐失败",
          description: res.message || "无法批量复制音乐",
          status: "error",
          duration: 4500,
          isClosable: true,
        });
        return;
      }
      const now = Date.now();
      const incoming: AudioTrack[] = (res.items || []).map((it, i) => ({
        id: `${now}_${i}_${Math.random().toString(36).slice(2, 8)}`,
        name: it.name || it.file,
        file: it.file,
      }));
      const { added, duplicates } = addTracks(incoming);
      const parts: string[] = [];
      parts.push(`成功添加 ${added} 首`);
      parts.push(
        res.skipped_non_mp3 > 0
          ? `有 ${res.skipped_non_mp3} 个不是 MP3，没添加`
          : "没有非 MP3 文件被跳过"
      );
      if (duplicates > 0) parts.push(`${duplicates} 首已在候选列表里`);
      if (res.failed?.length) parts.push(`${res.failed.length} 首复制失败`);
      if (res.skipped_bad_name?.length) {
        const names = res.skipped_bad_name
          .slice(0, 3)
          .map((x) => `${x.name}（${x.reason}）`)
          .join("、");
        parts.push(
          `${res.skipped_bad_name.length} 个文件名过于离谱未添加，请改名后再试：${names}${
            res.skipped_bad_name.length > 3 ? " 等" : ""
          }`
        );
      }
      const hasIssue = !!(res.skipped_bad_name?.length || res.failed?.length);
      toast({
        title: `批量添加完成：成功 ${added} 首`,
        description: parts.join("；"),
        status: hasIssue ? "warning" : "success",
        duration: 7500,
        isClosable: true,
      });
    } finally {
      setAddingMode(null);
    }
  };

  const handleRemoveTrack = (index: number) => {
    if (audioStopped) return;
    const removed = removeTrack(index);
    if (removed && removed.file) void deleteAudioAsset(removed.file);
  };

  const sourceCapsule = (
    value: "music" | "video",
    label: string
  ) => {
    const active = sourceMode === value;
    return (
      <LiquidGlassCard
        flex={1}
        px={4}
        py={2}
        borderRadius="full"
        cursor={audioStopped ? "not-allowed" : "pointer"}
        aria-disabled={audioStopped}
        onClick={() => {
          if (audioStopped) return;
          if (value === "video") {
            setSourceMode("video");
            return;
          }
          // 选候选音乐：如果已经有候选音乐就直接自动播放当前曲目（之前需要再点一次列表才行）
          if (tracks.length === 0) {
            setSourceMode("music");
            return;
          }
          if (sourceMode !== "music") {
            playTrackAt(currentIndex);
          } else if (!isPlaying) {
            togglePlay();
          }
        }}
        border="1px solid"
        borderColor={active ? getActiveColor() : "transparent"}
        bg={active ? `${getActiveColor()}15` : "transparent"}
        textAlign="center"
      >
        <Text
          fontSize="sm"
          color={active ? modeButtonActiveColor : labelColor}
          fontWeight="medium"
        >
          {label}
        </Text>
      </LiquidGlassCard>
    );
  };

  const modeCapsule = (value: "sequential" | "random", label: string) => {
    const active = playMode === value;
    return (
      <LiquidGlassCard
        px={3}
        py={1.5}
        borderRadius="full"
        cursor={audioStopped ? "not-allowed" : "pointer"}
        aria-disabled={audioStopped}
        onClick={() => {
          if (audioStopped) return;
          setPlayMode(value);
        }}
        border="1px solid"
        borderColor={active ? getActiveColor() : cardBorder}
        bg={active ? `${getActiveColor()}15` : "transparent"}
      >
        <Text
          fontSize="xs"
          color={active ? modeButtonActiveColor : labelColor}
          fontWeight="medium"
        >
          {label}
        </Text>
      </LiquidGlassCard>
    );
  };

  return (
    <Box>
      {/* 总开关：停止播放音乐 → 下方全部变灰且真正不可点击，必须先取消这里才能操作 */}
      <Box mb={6}>
        <LiquidGlassCard
          px={4}
          py={3}
          borderRadius="full"
          boxShadow="sm"
          minW={0}
          border="1px solid"
          borderColor={audioStopped ? "red.400" : "transparent"}
        >
          <HStack justify="space-between" spacing={3}>
            <Box flex={1} minW={0}>
              <Text fontSize="sm" color={labelColor} fontWeight="medium">
                停止播放音乐
              </Text>
              <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                勾选后立即停止全部声音，并锁定下方所有音频设置（全部置灰、不可点击）；必须先取消勾选才能继续操作
              </Text>
            </Box>
            <ThemeSwitch
              size="md"
              flexShrink={0}
              isChecked={audioStopped}
              onChange={() => setAudioStopped(!audioStopped)}
            />
          </HStack>
        </LiquidGlassCard>
      </Box>

      <Box
        opacity={audioStopped ? 0.45 : 1}
        filter={audioStopped ? "grayscale(1)" : undefined}
        pointerEvents={audioStopped ? "none" : "auto"}
        userSelect={audioStopped ? "none" : undefined}
        aria-disabled={audioStopped}
        transition="opacity 0.2s, filter 0.2s"
      >
      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          音频来源
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <HStack spacing={2}>
              {sourceCapsule("music", "候选音乐")}
              {sourceCapsule("video", "MP4 自带音乐")}
            </HStack>
            <Text fontSize="xs" color={subLabelColor}>
              两个只能选一个：选候选音乐会自动关闭壁纸自带音乐，反之亦然，不会同时出声。MP4 自带音乐仅对动态视频 / 工坊视频 / 时间变换这类视频背景生效。
            </Text>

            <Divider borderColor={cardBorder} />

            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  播放模式
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  {playMode === "random"
                    ? "随机挑下一首（不会连续重复当前这首）"
                    : "按列表顺序依次播放，播完回到第一首"}
                </Text>
              </Box>
              <HStack spacing={2} flexShrink={0}>
                {modeCapsule("sequential", "顺序播放")}
                {modeCapsule("random", "随机播放")}
              </HStack>
            </HStack>

            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  无限循环当前这一首
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  开启后只重复播放当前曲目，不再切到下一首
                </Text>
              </Box>
              <ThemeSwitch
                size="md"
                isChecked={loopSingle}
                isDisabled={audioStopped}
                onChange={() => {
                  if (audioStopped) return;
                  const next = !loopSingle;
                  setLoopSingle(next);
                  if (next) {
                    toast({
                      title: "选择了无限循环",
                      status: "info",
                      duration: 2500,
                      isClosable: true,
                    });
                  }
                }}
              />
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          候选音乐
        </Text>
        <LiquidGlassCard px={4} py={3} boxShadow="sm" minW={0}>
          <VStack spacing={3} align="stretch">
            <HStack justify="space-between" spacing={3}>
              <Box flex={1} minW={0}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  候选音乐列表（{tracks.length}）
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                  添加 MP3 会自动复制到程序根目录 audio/，换电脑也能用；点击卡片播放，长按卡片上下拖动调整播放顺序；「添加文件夹」会批量导入整个文件夹（含子文件夹）里的 MP3，文件名过于离谱的会提示改名
                </Text>
              </Box>
              <HStack spacing={2} flexShrink={0}>
                <LiquidGlassButton
                  size="xs"
                  borderRadius="full"
                  leftIcon={<LuPlus size={12} />}
                  isLoading={addingMode === "file"}
                  loadingText="添加中"
                  isDisabled={audioStopped || adding}
                  onClick={() => void handleAddMusic()}
                  flexShrink={0}
                >
                  添加音乐
                </LiquidGlassButton>
                <LiquidGlassButton
                  size="xs"
                  variant="outline"
                  borderRadius="full"
                  isLoading={addingMode === "folder"}
                  loadingText="批量添加中"
                  isDisabled={audioStopped || adding}
                  onClick={() => void handleAddMusicFolder()}
                  flexShrink={0}
                >
                  添加文件夹
                </LiquidGlassButton>
              </HStack>
            </HStack>

            {tracks.length === 0 ? (
              <Text fontSize="xs" color={subLabelColor}>
                还没有候选音乐，点击右上角「添加音乐」选择一个 MP3。
              </Text>
            ) : (
              <VStack spacing={2} align="stretch">
                {tracks.map((track, index) => {
                  const active = index === currentIndex && sourceMode === "music";
                  const isDragging = draggingId === track.id;
                  return (
                    <Box
                      key={track.id}
                      ref={(el: HTMLDivElement | null) => {
                        rowRefs.current[track.id] = el;
                      }}
                      display="flex"
                      alignItems="center"
                      gap={2}
                      px={3}
                      py={2}
                      borderRadius="xl"
                      border="1px solid"
                      borderColor={active ? getActiveColor() : cardBorder}
                      bg={active ? `${getActiveColor()}15` : "transparent"}
                      cursor={audioStopped ? "not-allowed" : isDragging ? "grabbing" : "grab"}
                      opacity={isDragging ? 0.7 : 1}
                      userSelect="none"
                      transition={draggingId ? "none" : "all 0.15s"}
                      aria-disabled={audioStopped}
                      title="点击播放；长按拖动调整顺序"
                      onPointerDown={(e) => handleRowPointerDown(e, track)}
                      onPointerMove={handleRowPointerMove}
                      onPointerUp={handleRowPointerUp}
                      onPointerCancel={handleRowPointerUp}
                      onClick={() => {
                        if (audioStopped) return;
                        if (suppressClickRef.current) {
                          suppressClickRef.current = false;
                          return;
                        }
                        playTrackAt(index);
                      }}
                    >
                      <Text fontSize="xs" color={subLabelColor} letterSpacing="-2px" flexShrink={0}>
                        ⋮⋮
                      </Text>
                      <Text fontSize="xs" color={subLabelColor} w="18px" textAlign="right" flexShrink={0}>
                        {index + 1}
                      </Text>
                      <Text fontSize="sm" color={labelColor} flex={1} minW={0} noOfLines={1}>
                        {track.name}
                      </Text>
                      {active && (
                        <Text fontSize="10px" color={getActiveColor()} flexShrink={0}>
                          {isPlaying ? "播放中" : "已暂停"}
                        </Text>
                      )}
                      <IconButton
                        aria-label="删除音乐"
                        icon={<LuTrash2 size={13} />}
                        size="xs"
                        variant="ghost"
                        color={subLabelColor}
                        flexShrink={0}
                        isDisabled={audioStopped}
                        _hover={{ color: "red.400" }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (audioStopped) return;
                          handleRemoveTrack(index);
                        }}
                      />
                    </Box>
                  );
                })}
              </VStack>
            )}
          </VStack>
        </LiquidGlassCard>
      </Box>

      <Box mb={6}>
        <LiquidGlassCard px={5} py={4} boxShadow="sm" borderRadius="full" minW={0}>
          <HStack justify="space-between" mb={2}>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              全局音乐音量
            </Text>
            <Text fontSize="sm" color={getActiveColor()} fontWeight="bold">
              {volume}%
            </Text>
          </HStack>
          <Slider
            value={volume}
            min={0}
            max={200}
            step={1}
            isDisabled={audioStopped}
            onChange={(val) => {
              if (audioStopped) return;
              setVolume(val);
            }}
          >
            <SliderTrack bg={cmv("gray.200", "gray.700")}>
              <SliderFilledTrack bg={getActiveColor()} />
            </SliderTrack>
            <SliderThumb />
          </Slider>
          <Text fontSize="xs" color={subLabelColor} mt={2}>
            对「候选音乐」和「MP4 自带音乐」同时生效；拉到 200% 为两倍音量，超过 100% 可能出现音频失真。
          </Text>
        </LiquidGlassCard>
      </Box>
      </Box>
    </Box>
  );
}

/** 关于页「项目作者」彩蛋文案（纯文本；三处触发共用同一个弹窗组件） */
const AUTHOR_EGG_TEXT_RAPID = "别点啦 没东西 有这时间不如点个star!(︺︹︺)";
const AUTHOR_EGG_TEXT_999 =
  "哇，恭喜你，竟然点击了999次，不管你是改了源代码，还是真的点了999次，都证明你非常有毅力Ciallo～(∠・ω< )⌒☆（接下来真的啥都没了，不要点了）";
const AUTHOR_EGG_TEXT_9999 =
  "牛逼，还真点了这么多次，说实话，我也没想到这个能写点啥，反正... ...你很有毅力就对了";

function AboutSettings() {
  const { t } = useTranslation();
  const { getActiveColor } = useThemeColor();
  const toast = useDynamicIsland("settings");
  const titleColor = useColorModeValue("gray.800", "#ffffff");
  const labelColor = useColorModeValue("gray.700", "#ffffff");
  const subLabelColor = useColorModeValue("gray.500", "#ffffff");
  const inputBg = useColorModeValue("white", "whiteAlpha.200");
  // 链接色跟随深浅主题（以前固定 #3B82F6，深色背景上对比度偏低）
  const linkColor = useColorModeValue("#2563EB", "#60A5FA");
  const [versionExpanded, setVersionExpanded] = useState(false);

  // 应用名称（与标题栏共用同一个存储键）
  const [appName, setAppName] = useState("Zeray-CardDock");
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  // 公告板：默认读根目录「公告.txt」，用户改过则用用户内容
  const [noticeText, setNoticeText] = useState("");
  const [isEditingNotice, setIsEditingNotice] = useState(false);
  const [noticeDraft, setNoticeDraft] = useState("");
  const [noticeLoading, setNoticeLoading] = useState(true);

  // 读取根目录「公告.txt」作为默认公告内容
  const loadDefaultNotice = async (): Promise<string> => {
    try {
      const resp = await fetch("./公告.txt", { cache: "no-store" });
      return resp.ok ? (await resp.text()).trim() : "";
    } catch {
      return "";
    }
  };

  useEffect(() => {
    (async () => {
      // ---- 名称 ----
      let name = "";
      try {
        name = (await store.get<string>(LOGO_NAME_STORE_KEY)) || "";
      } catch {
        name = "";
      }
      if (!name) name = localStorage.getItem(LOGO_NAME_STORE_KEY) || "";
      if (name) setAppName(name);

      // ---- 公告 ----
      let saved = "";
      try {
        saved = (await store.get<string>(NOTICE_STORE_KEY)) || "";
      } catch {
        saved = "";
      }
      if (!saved) saved = localStorage.getItem(NOTICE_STORE_KEY) || "";

      if (saved) {
        setNoticeText(saved);
        setNoticeLoading(false);
        return;
      }

      // 没改过 → 读取根目录的 公告.txt
      setNoticeText(await loadDefaultNotice());
      setNoticeLoading(false);
    })();
  }, []);

  const saveName = async () => {
    const value = nameDraft.trim() || "Zeray-CardDock";
    setAppName(value);
    setIsEditingName(false);
    try {
      await store.set(LOGO_NAME_STORE_KEY, value);
      await store.save();
      localStorage.setItem(LOGO_NAME_STORE_KEY, value);
    } catch {
      localStorage.setItem(LOGO_NAME_STORE_KEY, value);
    }
    // 广播出去：标题栏是常驻挂载的，不通知它就不会刷新
    window.dispatchEvent(new CustomEvent("logo-name-changed", { detail: value }));
  };

  const saveNotice = async () => {
    const value = noticeDraft.trim();
    setIsEditingNotice(false);
    // 留空保存 = 恢复默认：删掉自定义公告并重新读取根目录的 公告.txt
    if (!value) {
      await resetNotice();
      return;
    }
    setNoticeText(value);
    try {
      await store.set(NOTICE_STORE_KEY, value);
      await store.save();
      localStorage.setItem(NOTICE_STORE_KEY, value);
    } catch {
      localStorage.setItem(NOTICE_STORE_KEY, value);
    }
  };

  const resetNotice = async () => {
    // 键名是「恢复默认」，默认值 = 根目录的 公告.txt。
    // 之前只清空了内存和 store，没重新读文件，导致点完之后：
    //   编辑框里还留着旧的自定义内容 / 退出编辑后显示「（暂无公告）」
    // 直到刷新页面才变回默认 —— 和按钮语义不符，看起来像没生效。
    try {
      await store.delete(NOTICE_STORE_KEY);
      await store.save();
      localStorage.removeItem(NOTICE_STORE_KEY);
    } catch {
      localStorage.removeItem(NOTICE_STORE_KEY);
    }
    const restored = await loadDefaultNotice();
    setNoticeText(restored);
    setNoticeDraft(restored);
  };

  /** 打开项目 GitHub（后端用系统默认浏览器打开；失败弹提示） */
  const openProjectRepo = async () => {
    const r = await openUrl(APP_REPO_URL);
    if (!r.ok) {
      toast({
        title: "打开链接失败",
        description: r.message || "请检查系统默认浏览器设置",
        status: "error",
        duration: 3500,
        isClosable: true,
      });
    }
  };

  /* ── 关于页「项目作者」小彩蛋 ─────────────────────────────────────────
   * 每次点击累计 +1（持久化到设置.json 的 about-author-egg-clicks，重启/手改源码都接着算）：
   *   · 10 秒内点满 15 次        → 弹一次「别点啦 没东西…」
   *   · 累计跨过 999             → 弹「哇，恭喜你，竟然点击了999次…」
   *   · 累计跨过 9999            → 弹「牛逼，还真点了这么多次…」
   * 优先级 9999 > 999 > 10 秒 15 次；每次点击只弹一个；累计到 9999 之后不再弹 15 次提醒。
   */
  const [eggDialogText, setEggDialogText] = useState<string | null>(null);
  const authorClicksRef = useRef(0);
  const authorClickStampsRef = useRef<number[]>([]);
  const authorClickPersistTimerRef = useRef<number | null>(null);
  /** 「10 秒内 15 次」彩蛋是否已经弹过（只触发一次，持久化，重启也不再弹） */
  const authorRapidShownRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [saved, rapidShown] = await Promise.all([
          store.get<number>("about-author-egg-clicks"),
          store.get<boolean>("about-author-egg-rapid-shown"),
        ]);
        if (cancelled) return;
        if (typeof saved === "number" && Number.isFinite(saved) && saved > 0) {
          authorClicksRef.current = Math.round(saved);
        }
        if (rapidShown === true) authorRapidShownRef.current = true;
      } catch {
        /* 读取失败从 0 开始 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistAuthorClicksDebounced = () => {
    if (authorClickPersistTimerRef.current !== null) {
      window.clearTimeout(authorClickPersistTimerRef.current);
    }
    authorClickPersistTimerRef.current = window.setTimeout(() => {
      authorClickPersistTimerRef.current = null;
      void store
        .set("about-author-egg-clicks", authorClicksRef.current)
        .then(() => store.save())
        .catch(() => {});
    }, 350);
  };

  useEffect(() => {
    return () => {
      if (authorClickPersistTimerRef.current !== null) {
        window.clearTimeout(authorClickPersistTimerRef.current);
        authorClickPersistTimerRef.current = null;
        void store
          .set("about-author-egg-clicks", authorClicksRef.current)
          .then(() => store.save())
          .catch(() => {});
      }
    };
  }, []);

  const handleAuthorClick = () => {
    const now = Date.now();
    const prev = authorClicksRef.current;
    const next = prev + 1;
    authorClicksRef.current = next;

    // 10 秒滑动窗口
    const stamps = authorClickStampsRef.current.filter((ts) => now - ts < 10000);
    stamps.push(now);
    let rapidTriggered = false;
    if (stamps.length >= 15) {
      rapidTriggered = true;
      stamps.length = 0; // 弹过之后重新计数下一轮
    }
    authorClickStampsRef.current = stamps;
    persistAuthorClicksDebounced();

    let text: string | null = null;
    if (prev < 9999 && next >= 9999) {
      text = AUTHOR_EGG_TEXT_9999;
    } else if (prev < 999 && next >= 999) {
      text = AUTHOR_EGG_TEXT_999;
    } else if (rapidTriggered && next < 9999 && !authorRapidShownRef.current) {
      // 10 秒内 15 次只触发一次（整段彩蛋总共只弹 3 次：极速 / 999 / 9999）
      authorRapidShownRef.current = true;
      text = AUTHOR_EGG_TEXT_RAPID;
      void store
        .set("about-author-egg-rapid-shown", true)
        .then(() => store.save())
        .catch(() => {});
    }
    if (text) setEggDialogText(text);
  };

  const curRelease = currentRelease();
  const prevRelease = previousRelease();

  return (
    <Box>
      <Text fontSize="lg" fontWeight="bold" mb={6} color={titleColor}>
        {t("settings.aboutSettings.title")}
      </Text>

      {/* 应用名称：一整个大字体居中，可点击编辑
          外层套 LiquidGlassCard：否则白字直接压在亮色壁纸上完全看不见 */}
      <LiquidGlassCard mb={5} py={7} px={4} boxShadow="sm">
        <VStack spacing={2} align="center">
          {isEditingName ? (
            <HStack spacing={2}>
              <Input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void saveName();
                  if (e.key === "Escape") setIsEditingName(false);
                }}
                size="lg"
                w="320px"
                textAlign="center"
                fontSize="3xl"
                fontWeight="bold"
                borderRadius="xl"
                bg={inputBg}
                autoFocus
              />
              <IconButton
                aria-label="保存名称"
                icon={<LuCheck size={15} />}
                size="sm"
                borderRadius="full"
                colorScheme="green"
                onClick={() => void saveName()}
              />
              <IconButton
                aria-label="取消"
                icon={<LuX size={15} />}
                size="sm"
                borderRadius="full"
                variant="ghost"
                onClick={() => setIsEditingName(false)}
              />
            </HStack>
          ) : (
            <HStack spacing={2} role="button" cursor="pointer" onClick={() => {
              setNameDraft(appName);
              setIsEditingName(true);
            }} _hover={{ opacity: 0.8 }} transition="opacity 0.2s">
              <Text
                fontSize="5xl"
                fontWeight="bold"
                color={titleColor}
                letterSpacing="0.02em"
                lineHeight="1.2"
              >
                {appName}
              </Text>
              <IconButton
                aria-label="编辑应用名称"
                icon={<LuPencil size={14} />}
                size="sm"
                variant="ghost"
                borderRadius="full"
                color={subLabelColor}
                opacity={0.5}
                _hover={{ opacity: 1 }}
                title="点击编辑名称"
                onClick={(e) => {
                  e.stopPropagation();
                  setNameDraft(appName);
                  setIsEditingName(true);
                }}
              />
            </HStack>
          )}
        </VStack>
      </LiquidGlassCard>

      {/* 公告板：一整块，默认读根目录 公告.txt */}
      <Box mb={4}>
        <HStack justify="space-between" mb={2}>
          <Text
            fontSize="xs"
            fontWeight="semibold"
            color={subLabelColor}
            textTransform="uppercase"
            letterSpacing="0.05em"
          >
            公告
          </Text>
          {!isEditingNotice && (
            <Button
              size="xs"
              variant="ghost"
              leftIcon={<LuPencil size={12} />}
              color={subLabelColor}
              onClick={() => {
                setNoticeDraft(noticeText);
                setIsEditingNotice(true);
              }}
            >
              编辑
            </Button>
          )}
        </HStack>
        <LiquidGlassCard px={4} py={3} boxShadow="sm">
          {isEditingNotice ? (
            <VStack align="stretch" spacing={2}>
              <Textarea
                value={noticeDraft}
                onChange={(e) => setNoticeDraft(e.target.value)}
                placeholder="在这里写公告内容；留空保存则恢复读取根目录的 公告.txt"
                minH="120px"
                fontSize="sm"
                borderRadius="lg"
                resize="vertical"
                bg={inputBg}
              />
              <HStack justify="space-between">
                <Button size="xs" variant="ghost" color={subLabelColor} onClick={() => void resetNotice()}>
                  恢复默认
                </Button>
                <HStack spacing={2}>
                  <Button size="xs" variant="ghost" onClick={() => setIsEditingNotice(false)}>
                    取消
                  </Button>
                  <Button size="xs" colorScheme="green" onClick={() => void saveNotice()}>
                    保存
                  </Button>
                </HStack>
              </HStack>
            </VStack>
          ) : (
            <Text fontSize="sm" color={labelColor} whiteSpace="pre-wrap" lineHeight="tall">
              {noticeLoading ? "读取中…" : noticeText || "（暂无公告，可点击右上角「编辑」填写）"}
            </Text>
          )}
        </LiquidGlassCard>
      </Box>

      {/* 关于本程序：正中间（同样套玻璃卡片保证可读） */}
      <LiquidGlassCard py={6} px={4} textAlign="center" boxShadow="sm">
        <Text fontSize="2xs" color={subLabelColor} textTransform="uppercase" letterSpacing="0.08em" mb={1}>
          关于本程序
        </Text>
        <Text fontSize="2xl" fontWeight="bold" color={getActiveColor()} letterSpacing="0.02em">
          Zeray-CardDock
        </Text>
        <Text fontSize="2xs" color={subLabelColor} mt={1}>
          卡片式分类管理启动器 · GPL-3.0
        </Text>
        <Text fontSize="2xs" color={subLabelColor} mt={1}>
          界面基于 NexBox（GPL-3.0）移植
        </Text>

        {/* 项目作者（上移一点并整体加大，点它有小彩蛋）/ 项目链接 */}
        <VStack spacing={1} mt={2} align="center">
          <Box
            as="button"
            type="button"
            aria-label="项目作者：Zeray"
            data-about-author="1"
            onClick={handleAuthorClick}
            px={3}
            py={0.5}
            border="none"
            bg="transparent"
            borderRadius="full"
            cursor="pointer"
            userSelect="none"
            lineHeight={1.3}
            transition="transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1), background 0.2s ease"
            _hover={{ background: "var(--z-field-bg-hover)" }}
            _active={{ transform: "scale(0.94)" }}
          >
            <Text fontSize="15px" color={labelColor} fontWeight="medium" display="inline">
              项目作者：<Text as="span" fontSize="18px" fontWeight="bold" color={labelColor}>{APP_AUTHOR}</Text>
            </Text>
          </Box>
          <HStack spacing={1} justify="center" align="center">
            <Text fontSize="13px" color={subLabelColor}>
              项目链接:
            </Text>
            <a
              href={APP_REPO_URL}
              onClick={(e) => {
                e.preventDefault();
                void openProjectRepo();
              }}
              style={{
                color: linkColor,
                fontSize: "13px",
                fontWeight: 500,
                textDecoration: "underline",
                textUnderlineOffset: "2px",
                cursor: "pointer",
              }}
              data-about-repo-link="1"
              title={APP_REPO_URL}
            >
              {APP_REPO_URL}
            </a>
          </HStack>
        </VStack>

        {/* 当前版本 + 展开对比上一版本；点版本号打开 GitHub 项目 */}
        <Box mt={4} data-about-version-block="1">
          <HStack spacing={1.5} justify="center" align="center">
            <Text fontSize="12px" color={subLabelColor}>
              当前版本:
            </Text>
            <a
              href={APP_REPO_URL}
              onClick={(e) => {
                e.preventDefault();
                void openProjectRepo();
              }}
              style={{
                color: linkColor,
                fontSize: "12px",
                fontWeight: 600,
                textDecoration: "underline",
                textUnderlineOffset: "2px",
                cursor: "pointer",
              }}
              data-about-version="1"
              title={`在 GitHub 打开 ${APP_REPO_URL}`}
            >
              {APP_VERSION}
            </a>
            <Box
              as="button"
              aria-label={versionExpanded ? "收起版本对比" : "展开版本对比"}
              aria-expanded={versionExpanded}
              onClick={() => setVersionExpanded((v) => !v)}
              display="inline-flex"
              alignItems="center"
              justifyContent="center"
              w="20px"
              h="20px"
              borderRadius="full"
              color={subLabelColor}
              cursor="pointer"
              _hover={{ color: labelColor, bg: "var(--z-field-bg-hover)" }}
              transition="transform 0.2s ease, background 0.15s ease"
              transform={versionExpanded ? "rotate(180deg)" : "rotate(0deg)"}
              data-about-version-toggle="1"
            >
              <LuChevronDown size={14} />
            </Box>
          </HStack>

          {versionExpanded && (
            <Box
              mt={2}
              px={4}
              py={3}
              borderRadius="14px"
              bg="var(--z-field-bg)"
              border="1px solid var(--z-field-border)"
              textAlign="left"
              data-about-version-panel="1"
            >
              <Text fontSize="12px" fontWeight="semibold" color={labelColor} mb={1}>
                本版本（{curRelease.version}）对比上一版本（{prevRelease?.version ?? "无"}）的更新：
              </Text>
              {curRelease.sections.map((sec) => (
                <Box key={sec.title} mt={1.5}>
                  <Text fontSize="11px" color={getActiveColor()} fontWeight="semibold" mb={0.5}>
                    {sec.title}
                  </Text>
                  <VStack align="stretch" spacing={0.5}>
                    {sec.items.map((line, i) => (
                      <Text key={i} fontSize="11px" color={labelColor} lineHeight="tall">
                        · {line}
                      </Text>
                    ))}
                  </VStack>
                </Box>
              ))}
              {prevRelease && (
                <Text fontSize="10.5px" color={subLabelColor} mt={2}>
                  上一版本（{prevRelease.version}，{prevRelease.date}）的主要更新：
                  {prevRelease.sections.flatMap((s) => s.items).slice(0, 2).join("；")}
                </Text>
              )}
            </Box>
          )}
        </Box>
      </LiquidGlassCard>

      {/* 项目作者小彩蛋弹窗（纯文本 + 知道啦 / 就点） */}
      <AuthorEggDialog
        isOpen={eggDialogText !== null}
        text={eggDialogText ?? ""}
        onClose={() => setEggDialogText(null)}
      />
    </Box>
  );
}

export default function SettingsPage() {
  const [activeItem, setActiveItem] = useState("general");
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const { jellyBounceEnabled } = useBackground();
  const lazyFallbackColor = useColorModeValue("gray.500", "whiteAlpha.700");
  const isFirstRender = useRef(true);
  // 优化项「分页按需加载」默认关闭：关闭时进入设置页就把三个分页全部预取，切换无等待（等同优化前）
  const [lazyPagesEnabled] = useOptimizationFlag("optimization-lazy-pages");
  useEffect(() => {
    if (lazyPagesEnabled) return;
    void import("@/pages/AdvancedPage");
    void import("@/pages/BatchPage");
    void import("@/pages/OptimizationPage");
  }, [lazyPagesEnabled]);

  // 支持通过 URL ?section=xxx 定位子菜单（如托盘"检查更新"导航到 /settings?section=about）
  useEffect(() => {
    const section = searchParams.get("section");
    if (section && settingItems.some((item) => item.id === section)) {
      setActiveItem(section);
    }
  }, [searchParams]);

  // 子菜单切换时触发果冻弹跳动画（跳过首次挂载，避免与路由切换动画重复）
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (!jellyBounceEnabled) return;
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
  }, [activeItem, jellyBounceEnabled]);

  return (
    <Flex gap={6} pt={8}>
      <Box w="180px" flexShrink={0} position="sticky" top={8} alignSelf="flex-start">
        <VStack spacing={0.5} align="stretch">
          {settingItems.map((item) => {
            const isActive = activeItem === item.id;

            return (
              <LiquidGlassMenuItem
                key={item.id}
                isActive={isActive}
                onClick={() => setActiveItem(item.id)}
                icon={item.icon}
              >
                {/* 老分页走 i18n key；「批量」是新加的，直接给中文（语言包里还没有它，
                    硬编码反而更稳 —— 缺 key 时 t() 会回显原始 key，界面会出现 "settings.batch"） */}
                {"labelKey" in item ? t(item.labelKey) : item.label}
              </LiquidGlassMenuItem>
            );
          })}
        </VStack>
      </Box>

      {/* ⚠️ minW={0} 必须保留：Flex 子项默认 min-width:auto，设置页里一旦出现
          横向内容很多的行（如 24 个工坊壁纸卡片），内容区的 min-content 宽度会把
          整个 Flex 撑宽到屏幕外，表现为「窗口还是小窗、界面却像最大化被裁掉」。 */}
      <Box flex={1} minW={0}>
        {/* 直接渲染子菜单，不做 motion 动画：opacity/transform 动画会让 backdrop-filter 失效，
            导致液态玻璃卡片在切换时先透明、动画结束后瞬间出现模糊 */}
        <div key={activeItem} style={{ position: 'relative', zIndex: 1 }}>
          {activeItem === "general" && <GeneralSettings />}
          {activeItem === "appearance" && <AppearanceSettings />}
          <Suspense fallback={<Box py={10} textAlign="center" fontSize="sm" color={lazyFallbackColor}>加载中…</Box>}>
            {activeItem === "advanced" && <AdvancedPage />}
            {activeItem === "optimization" && <OptimizationPage />}
            {activeItem === "batch" && <BatchPage />}
          </Suspense>
          {activeItem === "audio" && <AudioSettings />}
          {activeItem === "about" && <AboutSettings />}
        </div>
      </Box>
    </Flex>
  );
}
