"use client";

/**
 * 退出确认弹窗（自绘，跟随程序主题 / 液态玻璃）
 *
 * 为什么不用系统原生对话框：原生 MessageBox 不受主题控制，和整个界面
 * 完全不是一个风格；而且原生框放不下「不再提醒 / 缩小到托盘」这两个选项。
 *
 * 勾选行为（和用户约定的一致）：
 *   - 只勾「缩小到托盘」：退出时收进托盘；下次打开弹窗默认仍然勾选（跨重启保存）
 *   - 只勾「不再提醒」：下次直接退出，不再弹窗（关闭行为写成「直接退出」）
 *   - 两个都勾：下次直接收进托盘，不再弹窗（关闭行为写成「最小化到托盘」）
 *   - 想恢复弹窗：设置 → 通用 → 关闭行为 → 「每次询问」
 */

import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  HStack,
  Modal,
  ModalContent,
  ModalOverlay,
  Text,
} from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { useThemeSurface } from "@/hooks/use-theme-surface";

interface ExitConfirmDialogProps {
  isOpen: boolean;
  /** 「缩小到托盘」上次的勾选状态（跨重启保存） */
  initialMinimize: boolean;
  onCancel: () => void;
  onConfirm: (minimize: boolean, remember: boolean) => void;
}

export function ExitConfirmDialog({
  isOpen,
  initialMinimize,
  onCancel,
  onConfirm,
}: ExitConfirmDialogProps) {
  // 文字/按钮颜色跟着主题走（液态玻璃 / 毛玻璃 / 纯色 + 明暗模式）
  const t = useThemeSurface();
  const [minimize, setMinimize] = useState(initialMinimize);
  const [remember, setRemember] = useState(false);

  // 每次打开都同步一次默认勾选；「不再提醒」每次都从没勾选开始 ——
  // 它一旦生效就不会再弹窗，预勾选只会让用户误触后永久关掉提醒。
  useEffect(() => {
    if (isOpen) {
      setMinimize(initialMinimize);
      setRemember(false);
    }
  }, [isOpen, initialMinimize]);

  return (
    <Modal isOpen={isOpen} onClose={onCancel} isCentered motionPreset="none">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent bg="transparent" boxShadow="none" maxW="430px" p={0}>
        <LiquidGlassCard px={5} py={4.5} data-exit-dialog="1">
          <Text fontSize="15px" fontWeight="semibold" color={t.cardText} mb={1.5}>
            确认退出吗
          </Text>
          <Text fontSize="11.5px" color={t.cardTextSub} lineHeight="1.6" mb={3}>
            退出后程序会停止运行；如果只是想暂时收起来，可以勾选「缩小到托盘」。
          </Text>

          <HStack spacing={5} align="center" mb={4}>
            <Checkbox
              size="sm"
              isChecked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              colorScheme="blue"
              sx={{
                "& .chakra-checkbox__label": { fontSize: "12px", color: t.cardText },
              }}
            >
              不再提醒
            </Checkbox>
            <Checkbox
              size="sm"
              isChecked={minimize}
              onChange={(e) => setMinimize(e.target.checked)}
              colorScheme="blue"
              sx={{
                "& .chakra-checkbox__label": { fontSize: "12px", color: t.cardText },
              }}
            >
              缩小到托盘
            </Checkbox>
          </HStack>

          <HStack justify="flex-end" spacing={2}>
            <Button
              size="sm"
              h="32px"
              px={4}
              borderRadius="full"
              bg={t.cardOverlayBg}
              color={t.cardTextSub}
              backdropFilter={t.backdropFilter}
              fontSize="12.5px"
              fontWeight="normal"
              _hover={{ bg: t.cardOverlayBgHover, color: t.cardText }}
              onClick={onCancel}
            >
              取消
            </Button>
            <Button
              size="sm"
              h="32px"
              px={4}
              borderRadius="full"
              bg="rgba(255,80,80,0.16)"
              color="#FFD7D7"
              border="1px solid rgba(255,140,140,0.42)"
              fontSize="12.5px"
              fontWeight="medium"
              _hover={{ bg: "rgba(140,36,36,0.66)", color: "#fff" }}
              onClick={() => onConfirm(minimize, remember)}
            >
              退出
            </Button>
          </HStack>

          {/* 右下角放一个极小的说明，避免用户不知道去哪里恢复 */}
          <Box mt={3}>
            <Text fontSize="10px" color={t.cardTextMuted} textAlign="right">
              勾选「不再提醒」后，可在 设置 → 通用 → 关闭行为 改回「每次询问」
            </Text>
          </Box>
        </LiquidGlassCard>
      </ModalContent>
    </Modal>
  );
}
