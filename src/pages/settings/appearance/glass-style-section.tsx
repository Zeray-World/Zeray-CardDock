// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：玻璃质感、果冻弹跳与模糊滑块卡片
import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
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
import { PRESET_COLORS, hexToRgba } from "@/lib/color-utils";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { LiquidGlassButton } from "@/components/special/liquid-glass-button";
import { ThemeSwitch } from "@/components/special/theme-switch";
import { CustomSelect } from "@/components/special/custom-select";
import { cmv } from "@/lib/cmv";

export function GlassStyleSection(props: Record<string, any>) {
  const { font, fontOptions, getActiveColor, glassSectionBorder, glassStyle, importCustomFont, importing, islandGlassMode, islandLiquidGlassEnabled, jellyBounceEnabled, labelColor, liquidGlassBlur, liquidGlassEnabled, removeCustomFont, setFont, setGlassStyle, setIslandGlassMode, setIslandLiquidGlassEnabled, setJellyBounceEnabled, setLiquidGlassBlur, subLabelColor, t, toast } = props;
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
    </>
  );
}
