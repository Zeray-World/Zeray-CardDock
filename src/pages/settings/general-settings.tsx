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
import { useThemeColor } from "@/contexts/theme-color-context";
import { PRESET_COLORS, hexToRgba } from "@/lib/color-utils";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { CustomSelect } from "@/components/special/custom-select";
import { store } from "@/lib/store";
import { win } from "@/lib/window-bridge";
import {
  STARTUP_PAGES,
  STARTUP_PAGE_STORE_KEY,
  isValidStartupPage,
  readStartupPage,
} from "@/config/startup-pages";
import { GREETING_INTERVAL_OPTIONS, GREETING_COLOR_VALUES, MAX_GREETINGS, MAX_GREETING_LENGTH, normalizeGreeting, normalizeGreetingList, normalizeInterval, normalizeMode, readGreetingSettingsSync, loadGreetingSettings, saveGreetingSettings, type GreetingRotateMode, type GreetingColor, type GreetingSettings } from "@/lib/greeting-rotation";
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

export function GeneralSettings() {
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
  // 环境检测提醒：true=启动时检测（每次都显示）；false=以后不再提醒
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
      await store.save();
      toast({
        title: next ? "已恢复环境检测提醒" : "已关闭环境检测提醒",
        description: next
          ? "重新启动程序后会重新弹出环境检测"
          : "以后启动不再弹出环境检测；可随时在本页重新开启",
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
                开启后，每次启动都会显示检测窗口，即使环境已齐全。关闭后直接启动。
                在检测窗口点击「以后不再提醒」也会关闭此项，可在这里重新开启。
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
