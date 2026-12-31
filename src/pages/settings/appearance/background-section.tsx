// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：背景壁纸来源选择与模糊设置大卡片
import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { cmv } from "@/lib/cmv";
import { BgTimeBackground } from "./time-background";
import { BgMixedVideoTime } from "./mixed-video-time";
import { BgDynamicVideo } from "./dynamic-video";
import { BgPart2 } from "./part-2";
import { BgModeButtons } from "./mode-buttons";

export function BackgroundWallpaperSection(props: Record<string, any>) {
  const { activeBgIndex, activeDynamicVideoIndex, activeSlotBorder, activeTimeGroup, backgroundBlur, backgroundMode, cardBorder, carouselEnabled, customBgActive, customBgImages, deleteTimeBgGroup, dynamicBgVideos, emptySlotBg, emptySlotBorder, getActiveColor, handleActivateTimeGroup, handleAddClick, handleAddTimeGroup, handleImageUpload, handleTimeGroupVideoAdd, handleVideoAddClick, inputColorScheme, labelColor, lastCustomBgModeRef, modeButtonActiveColor, newTimeGroupId, removeCustomBgImage, removeDynamicBgVideo, removeTimeBgGroupVideo, renameTimeBgGroup, setActiveBgIndex, setActiveDynamicVideoIndex, setBackgroundBlur, setBackgroundMode, setCarouselEnabled, setTimeBgBoundary, setWallpaperEngineEnabled, subLabelColor, t, timeBgBoundaries, timeBgGroups, timeBgNow, toast, wallpaperEngineEnabled } = props;
  return (
    <>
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
                <BgModeButtons
  backgroundMode={backgroundMode}
  cardBorder={cardBorder}
  getActiveColor={getActiveColor}
  labelColor={labelColor}
  modeButtonActiveColor={modeButtonActiveColor}
  setBackgroundMode={setBackgroundMode}
  t={t}
/>

                {/* 自动轮播：自定义图片与多个视频壁纸共用同一个开关 */}
                <BgPart2
  backgroundMode={backgroundMode}
  carouselEnabled={carouselEnabled}
  labelColor={labelColor}
  setCarouselEnabled={setCarouselEnabled}
  subLabelColor={subLabelColor}
  t={t}
/>

                {/* 视频壁纸的轮换规则与切换时机 */}
                <BgDynamicVideo
  activeBgIndex={activeBgIndex}
  activeSlotBorder={activeSlotBorder}
  backgroundMode={backgroundMode}
  cardBorder={cardBorder}
  customBgImages={customBgImages}
  emptySlotBg={emptySlotBg}
  emptySlotBorder={emptySlotBorder}
  handleAddClick={handleAddClick}
  handleImageUpload={handleImageUpload}
  labelColor={labelColor}
  removeCustomBgImage={removeCustomBgImage}
  setActiveBgIndex={setActiveBgIndex}
  subLabelColor={subLabelColor}
/>

                <BgMixedVideoTime
  activeDynamicVideoIndex={activeDynamicVideoIndex}
  activeSlotBorder={activeSlotBorder}
  backgroundMode={backgroundMode}
  cardBorder={cardBorder}
  dynamicBgVideos={dynamicBgVideos}
  emptySlotBg={emptySlotBg}
  emptySlotBorder={emptySlotBorder}
  handleVideoAddClick={handleVideoAddClick}
  removeDynamicBgVideo={removeDynamicBgVideo}
  setActiveDynamicVideoIndex={setActiveDynamicVideoIndex}
  subLabelColor={subLabelColor}
  t={t}
  timeBgGroups={timeBgGroups}
  toast={toast}
/>

                <BgTimeBackground
  activeTimeGroup={activeTimeGroup}
  backgroundMode={backgroundMode}
  cardBorder={cardBorder}
  deleteTimeBgGroup={deleteTimeBgGroup}
  emptySlotBg={emptySlotBg}
  emptySlotBorder={emptySlotBorder}
  getActiveColor={getActiveColor}
  handleActivateTimeGroup={handleActivateTimeGroup}
  handleAddTimeGroup={handleAddTimeGroup}
  handleTimeGroupVideoAdd={handleTimeGroupVideoAdd}
  inputColorScheme={inputColorScheme}
  labelColor={labelColor}
  newTimeGroupId={newTimeGroupId}
  removeTimeBgGroupVideo={removeTimeBgGroupVideo}
  renameTimeBgGroup={renameTimeBgGroup}
  setTimeBgBoundary={setTimeBgBoundary}
  subLabelColor={subLabelColor}
  t={t}
  timeBgBoundaries={timeBgBoundaries}
  timeBgGroups={timeBgGroups}
  timeBgNow={timeBgNow}
  toast={toast}
/>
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
    </>
  );
}
