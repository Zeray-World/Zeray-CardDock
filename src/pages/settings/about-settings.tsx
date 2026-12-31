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
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { AuthorEggDialog } from "@/components/ui/author-egg-dialog";
import { store } from "@/lib/store";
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
import { LOGO_NAME_STORE_KEY, NOTICE_STORE_KEY } from "./settings-keys";

/** 关于页「项目作者」彩蛋文案（纯文本；三处触发共用同一个弹窗组件） */
export const AUTHOR_EGG_TEXT_RAPID = "别点啦 没东西 有这时间不如点个star!(︺︹︺)";

export const AUTHOR_EGG_TEXT_999 =
  "哇，恭喜你，竟然点击了999次，不管你是改了源代码，还是真的点了999次，都证明你非常有毅力Ciallo～(∠・ω< )⌒☆（接下来真的啥都没了，不要点了）";

export const AUTHOR_EGG_TEXT_9999 =
  "牛逼，还真点了这么多次，说实话，我也没想到这个能写点啥，反正... ...你很有毅力就对了";

export function AboutSettings() {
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
