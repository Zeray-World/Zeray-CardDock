// 从 src/pages/settings/appearance-settings.tsx 的 AppearanceSettings 拆分：灵动岛常驻与全屏模式卡片
import { Box, Flex, HStack, Text, Badge, VStack, Divider, useColorModeValue, Button, IconButton, Input, Slider, SliderTrack, SliderFilledTrack, SliderThumb, Tooltip, Textarea } from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { ThemeSwitch } from "@/components/special/theme-switch";

export function IslandFullscreenSection(props: Record<string, any>) {
  const { fullscreenBusy, fullscreenSettings, handleToggleFullscreen, islandMusicResidentEnabled, labelColor, setIslandMusicResidentEnabled, subLabelColor } = props;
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
    </>
  );
}
