import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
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
import { LiquidGlassMenuItem } from "@/components/special/liquid-glass-menu-item";
import { useOptimizationFlag } from "@/lib/optimization-settings";
import { useSearchParams } from "react-router-dom";
import { GeneralSettings } from "./settings/general-settings";
import { AppearanceSettings } from "./settings/appearance-settings";
import { AudioSettings } from "./settings/audio-settings";
import { AboutSettings } from "./settings/about-settings";

const AdvancedPage = lazy(() => import("@/pages/AdvancedPage"));

const BatchPage = lazy(() => import("@/pages/BatchPage"));

const OptimizationPage = lazy(() => import("@/pages/OptimizationPage"));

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
