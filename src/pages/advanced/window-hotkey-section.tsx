// 从 src/pages/AdvancedPage.tsx 的 AdvancedPage 拆分：主窗口置顶与全局热键管理卡片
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
import { RefreshCw, RotateCcw, Plus, X } from "lucide-react";

export function WindowHotkeySection(props: Record<string, any>) {
  const { alwaysOnTop, applyGlobalHotkeys, dividerColor, handleAlwaysOnTopToggle, hotkeyBusy, hotkeyCombos, hotkeyRecording, hotkeyResults, hotkeyRowBg, hotkeySupported, labelColor, ontopBusy, setHotkeyRecording, subLabelColor } = props;
  return (
    <>
<LiquidGlassCard mb={4} px={4} py={3} boxShadow="sm">
        <HStack justify="space-between">
          <Box flex={1}>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              主窗口置顶
            </Text>
            <Text fontSize="xs" color={subLabelColor} mt={0.5}>
              开启后主窗口始终显示在其他程序之上，切到别的软件时灵动岛也不会被遮挡。
              注意：这不会让灵动岛凭空出现——它要在有提示、播放音乐或下载时才弹出。
            </Text>
          </Box>
          <ThemeSwitch
            size="md"
            isChecked={alwaysOnTop}
            isDisabled={ontopBusy}
            onChange={() => void handleAlwaysOnTopToggle()}
          />
        </HStack>
      </LiquidGlassCard>

      {/* 全局热键管理（唤出 / 隐藏主窗口） */}
      <LiquidGlassCard mb={4} px={4} py={5} boxShadow="sm">
        <VStack align="stretch" spacing={4}>
          <Box>
            <Text fontSize="sm" color={labelColor} fontWeight="medium">
              全局热键管理
            </Text>
            <Text fontSize="xs" color={subLabelColor} mt={0.5} lineHeight="tall">
              自定义「唤出 / 隐藏主窗口」的全局组合键：程序在后台或别的窗口里也能直接按。
              每个组合最多 3 个键（含修饰键，例如 Ctrl+Alt+Z、Ctrl+Shift+F8），至少要有一个修饰键。
              支持同时绑定多个组合键，防止某个组合被其它软件吞掉；一般只推荐绑定 1 个，作为备用再多绑 1~3 个即可。
            </Text>
          </Box>

          <Divider borderColor={dividerColor} />

          {!hotkeySupported && (
            <Text fontSize="xs" color="orange.400">
              当前环境不支持全局热键（仅 Windows 桌面版可用）。
            </Text>
          )}

          {hotkeyCombos.length === 0 ? (
            <Text fontSize="xs" color={subLabelColor}>
              还没有绑定任何全局热键。
            </Text>
          ) : (
            <VStack align="stretch" spacing={2}>
              {hotkeyCombos.map((combo) => {
                const st = hotkeyResults[combo];
                const failed = !!st && st.ok === false;
                return (
                  <HStack
                    key={combo}
                    justify="space-between"
                    spacing={3}
                    px={3}
                    py={2}
                    borderRadius="10px"
                    bg={hotkeyRowBg}
                    border="1px solid"
                    borderColor={dividerColor}
                  >
                    <HStack spacing={3} flex={1} minW={0}>
                      <Box
                        px={2.5}
                        py={1}
                        borderRadius="8px"
                        bg="rgba(var(--z-accent-rgb), 0.16)"
                        border="1px solid var(--z-accent-border)"
                        fontFamily="mono"
                        fontSize="xs"
                        fontWeight="semibold"
                        color={labelColor}
                        whiteSpace="nowrap"
                      >
                        {combo}
                      </Box>
                      <Text
                        fontSize="xs"
                        color={!hotkeySupported ? subLabelColor : failed ? "red.400" : "green.400"}
                        fontWeight="medium"
                        isTruncated
                        title={failed ? st?.message : undefined}
                      >
                        {!hotkeySupported
                          ? "当前环境不支持"
                          : failed
                            ? st?.message || "注册失败"
                            : st
                              ? "已生效"
                              : "待注册"}
                      </Text>
                    </HStack>
                    <Button
                      size="xs"
                      variant="ghost"
                      h="26px"
                      px={2}
                      borderRadius="full"
                      color={subLabelColor}
                      _hover={{ bg: "rgba(255,100,100,0.16)", color: "red.300" }}
                      isDisabled={hotkeyBusy || !hotkeySupported}
                      onClick={() => {
                        void applyGlobalHotkeys(hotkeyCombos.filter((c) => c !== combo));
                      }}
                      aria-label={`删除 ${combo}`}
                    >
                      <X size={13} />
                    </Button>
                  </HStack>
                );
              })}
            </VStack>
          )}

          <HStack spacing={2} flexWrap="wrap">
            <Button
              size="sm"
              h="32px"
              px={4}
              borderRadius="full"
              bg="rgba(var(--z-accent-rgb), 0.20)"
              color="var(--z-text)"
              border="1px solid var(--z-accent-border)"
              fontSize="12px"
              fontWeight="normal"
              _hover={{ bg: "rgba(var(--z-accent-rgb), 0.34)" }}
              isDisabled={!hotkeySupported || hotkeyBusy}
              onClick={() => setHotkeyRecording((v) => !v)}
            >
              {hotkeyRecording ? "请按下组合键…（Esc 取消）" : "添加组合键"}
            </Button>
            {hotkeyCombos.length > 0 && (
              <>
                <Button
                  size="sm"
                  h="32px"
                  px={3}
                  borderRadius="full"
                  variant="ghost"
                  fontSize="12px"
                  color={subLabelColor}
                  _hover={{ bg: "rgba(var(--z-accent-rgb), 0.14)", color: labelColor }}
                  isDisabled={!hotkeySupported || hotkeyBusy}
                  onClick={() => void applyGlobalHotkeys(hotkeyCombos)}
                >
                  重新注册
                </Button>
                <Button
                  size="sm"
                  h="32px"
                  px={3}
                  borderRadius="full"
                  variant="ghost"
                  fontSize="12px"
                  color={subLabelColor}
                  _hover={{ bg: "rgba(255,100,100,0.14)", color: "red.300" }}
                  isDisabled={!hotkeySupported || hotkeyBusy}
                  onClick={() => void applyGlobalHotkeys([])}
                >
                  清空
                </Button>
              </>
            )}
          </HStack>

          {hotkeyRecording && (
            <Text fontSize="xs" color="var(--z-text-sub)" lineHeight="tall">
              正在录制：请直接按下组合键（按住修饰键再按一个主键，最多 3 个键）。按 Esc 取消。
              例如：Ctrl + Alt + Z、Ctrl + Shift + F8。
            </Text>
          )}
        </VStack>
      </LiquidGlassCard>
    </>
  );
}
