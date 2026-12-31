// 从 src/pages/AdvancedPage.tsx 的 AdvancedPage 拆分：GPU 硬件加速设置卡片
import {
  Box,
  Divider,
  HStack,
  VStack,
  Text,
  Badge,
  Button,
  Input,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Spinner,
  useColorModeValue,
} from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { ThemeSwitch } from "@/components/special/theme-switch";

export function GpuAccelSection(props: Record<string, any>) {
  const { amberText, gpuAccel, handleToggleGpuAccel, labelColor, subLabelColor } = props;
  return (
    <>
<Box mb={4}>
        <Text
          fontSize="xs"
          fontWeight="semibold"
          color={subLabelColor}
          mb={3}
          textTransform="uppercase"
          letterSpacing="0.05em"
        >
          性能（实验）
        </Text>
        <LiquidGlassCard px={4} py={4} boxShadow="sm">
          <VStack align="stretch" spacing={2.5}>
            <HStack justify="space-between" align="flex-start" spacing={4}>
              <Box flex={1}>
                <Text fontSize="sm" color={labelColor} fontWeight="medium">
                  GPU 硬件加速（实验）
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
                  默认关闭（软件渲染最稳定）。开启后让界面使用显卡渲染，滚动、视频和模糊效果会更流畅；
                  但部分显卡驱动可能导致闪屏、黑屏甚至打不开程序，因此标为实验功能，修改后需重启程序生效。
                </Text>
              </Box>
              <ThemeSwitch size="md" isChecked={gpuAccel} onChange={() => void handleToggleGpuAccel()} />
            </HStack>
            <Box
              px={3}
              py={2}
              borderRadius="lg"
              bg="rgba(255,184,77,0.12)"
              border="1px solid rgba(255,184,77,0.38)"
            >
              <Text fontSize="xs" color={amberText} lineHeight="tall">
                如果开启后程序打不开或一直黑屏：用记事本打开程序目录的 <b>设置.json</b>，找到{" "}
                <b>"gpu-acceleration-enabled": true</b>，把 true 改成 false 保存，再重新启动即可恢复。
              </Text>
            </Box>
          </VStack>
        </LiquidGlassCard>
      </Box>
    </>
  );
}
