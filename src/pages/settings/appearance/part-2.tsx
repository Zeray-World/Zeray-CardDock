// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：背景壁纸细分内容（第 2 段）
import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
import { ThemeSwitch } from "@/components/special/theme-switch";

export function BgPart2(props: Record<string, any>) {
  const { backgroundMode, carouselEnabled, labelColor, setCarouselEnabled, subLabelColor, t } = props;
  return (
    <>
{backgroundMode === "image" && (
                  <HStack justify="space-between" w="full">
                    <Box>
                      <Text fontSize="sm" color={labelColor} fontWeight="medium">
                        {t("settings.appearanceSettings.carouselLabel")}
                      </Text>
                      <Text fontSize="xs" color={subLabelColor} mt={0.5}>
                        {t("settings.appearanceSettings.carouselDescImage")}
                      </Text>
                    </Box>
                    <ThemeSwitch
                      size="md"
                      isChecked={carouselEnabled}
                      onChange={() => setCarouselEnabled(!carouselEnabled)}
                    />
                  </HStack>
                )}
    </>
  );
}
