// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：主题明暗与字体设置卡片
import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { CustomSelect } from "@/components/special/custom-select";
import { cmv } from "@/lib/cmv";

export function ThemeFontSection(props: Record<string, any>) {
  const { appIconCustom, appIconPreview, cardBorder, handlePickAppIcon, handleResetAppIcon, handleThemeChange, labelColor, subLabelColor, t, themeMode, themeOptions } = props;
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
    </>
  );
}
