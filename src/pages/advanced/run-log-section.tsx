// 从 src/pages/AdvancedPage.tsx 的 AdvancedPage 拆分：运行日志面板与日志查看弹窗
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
import {
  setAlwaysOnTop,
  getAlwaysOnTop,
  listBackups,
  restoreBackup,
  deleteBackups,
  openFolder,
  extractProgramIcon,
  pickBackgroundFile,
  saveLauncherIcon,
  getThumbnailCacheInfo,
  clearThumbnailCache,
  getArchiveTools,
  installArchiveBackend,
  setGlobalHotkeys,
  setHotkeySuspended,
  readMainLog,
  clearMainLog,
  openMainLogFolder,
  openMainLogFile,
  type BackupItem,
  type ArchiveToolsStatus,
  type GlobalHotkeyResult,
} from "@/lib/native-bridge";

export function RunLogSection(props: Record<string, any>) {
  const { cardBorder, handleClearMainLog, labelColor, logBusy, logLoading, logModalOpen, logText, refreshMainLog, setLogModalOpen, subLabelColor, toast } = props;
  return (
    <>
<Box mt={5}>
        <LiquidGlassCard px={4} py={4} boxShadow="sm">
          <VStack spacing={3} align="stretch">
            <HStack justify="space-between" flexWrap="wrap" spacing={2}>
              <Box>
                <Text fontSize="sm" fontWeight="semibold" color={labelColor}>
                  运行日志（排查问题用）
                </Text>
                <Text fontSize="xs" color={subLabelColor} mt={1}>
                  后端与前端关键操作记录在同一文件 main.log（超过 1MB 自动滚动保留最近内容）。遇到问题时可以查看或清掉旧日志复现。
                </Text>
              </Box>
            </HStack>
            <HStack spacing={2} flexWrap="wrap">
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                bg="rgba(var(--z-accent-rgb), 0.20)"
                color="var(--z-text)"
                border="1px solid var(--z-accent-border)"
                fontSize="12px"
                fontWeight="normal"
                _hover={{ bg: "rgba(var(--z-accent-rgb), 0.34)" }}
                onClick={() => {
                  setLogModalOpen(true);
                  void refreshMainLog();
                }}
              >
                一键查看日志
              </Button>
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                variant="outline"
                borderColor={cardBorder}
                color={labelColor}
                fontSize="12px"
                fontWeight="normal"
                isLoading={logBusy}
                onClick={() => void handleClearMainLog()}
              >
                一键清除日志
              </Button>
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                variant="ghost"
                fontSize="12px"
                fontWeight="normal"
                color={subLabelColor}
                onClick={() => {
                  void openMainLogFolder().then((r) => {
                    if (!r.ok) toast({ title: "打开失败", description: r.message, status: "error", duration: 3200, isClosable: true });
                  });
                }}
              >
                打开文件所在位置
              </Button>
              <Button
                size="sm"
                h="32px"
                px={3.5}
                borderRadius="full"
                variant="ghost"
                fontSize="12px"
                fontWeight="normal"
                color={subLabelColor}
                onClick={() => {
                  void openMainLogFile().then((r) => {
                    if (!r.ok) toast({ title: "打开失败", description: r.message, status: "error", duration: 3200, isClosable: true });
                  });
                }}
              >
                用记事本打开
              </Button>
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </Box>

      {/* 日志查看弹窗 */}
      <Modal isOpen={logModalOpen} onClose={() => setLogModalOpen(false)} isCentered size="3xl">
        <ModalOverlay bg="var(--z-overlay)" backdropFilter="var(--z-backdrop)" />
        <ModalContent bg="var(--z-panel-bg)" border="1px solid var(--z-panel-border)" borderRadius="20px" color={labelColor} mx={4}>
          <ModalHeader fontSize="15px">main.log 最新日志（末尾 400 行）</ModalHeader>
          <ModalCloseButton color={subLabelColor} />
          <ModalBody pb={2}>
            <Box
              as="pre"
              maxH="58vh"
              overflow="auto"
              px={3}
              py={2.5}
              borderRadius="md"
              border="1px solid"
              borderColor={cardBorder}
              bg="rgba(0,0,0,0.28)"
              fontSize="11px"
              lineHeight="1.55"
              whiteSpace="pre-wrap"
              wordBreak="break-all"
              userSelect="text"
            >
              {logLoading ? "正在读取日志…" : logText || "（暂无日志）"}
            </Box>
          </ModalBody>
          <ModalFooter gap={2}>
            <Button size="sm" variant="outline" borderColor={cardBorder} color={labelColor} isLoading={logLoading} onClick={() => void refreshMainLog()}>
              刷新
            </Button>
            <Button size="sm" variant="ghost" color={subLabelColor} onClick={() => setLogModalOpen(false)}>
              关闭
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
}
