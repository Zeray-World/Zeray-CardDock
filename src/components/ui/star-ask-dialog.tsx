"use client";

/**
 * 求 Star 弹窗（启动次数达到 3 / 20 / 100 次时弹出）
 * ---------------------------------------------------
 * 由 MainLayout 在启动时调后端 launch_stats("on_launch") 触发；
 * 文案里的 N 是本次命中的里程碑次数（不是累计启动次数本身）。
 *
 * 三个操作（和用户约定一致）：
 *   - 顶部蓝色长条（文字「使用 N 次啦，要不要点个 star？求求！」）：点击用默认
 *     浏览器打开 GitHub 项目，并写 opened=true，以后永远不再提醒；
 *   - 左边紫色「下次再说」：只关掉本次，以后到 20 / 100 次仍会提醒；
 *   - 右边紫色「点过啦」：写 done=true，以后永远不再提醒。
 *
 * 弹窗样式跟随程序主题（液态玻璃 / 毛玻璃 / 纯色 + 明暗模式）。
 */

import {
  Box,
  Button,
  HStack,
  Image,
  Modal,
  ModalContent,
  ModalOverlay,
  Text,
  VStack,
} from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { useThemeSurface } from "@/hooks/use-theme-surface";
import { APP_REPO_URL } from "@/config/app-info";

interface StarAskDialogProps {
  isOpen: boolean;
  /** 本次命中的启动次数（3 / 20 / 100） */
  count: number;
  /** 用户点左边紫色「下次再说」 */
  onLater: () => void;
  /** 用户点右边紫色「点过啦」 */
  onDone: () => void;
  /** 用户点蓝色项目链接（由上层负责打开浏览器并写 opened=true） */
  onOpenRepo: () => void;
}

export function StarAskDialog({
  isOpen,
  count,
  onLater,
  onDone,
  onOpenRepo,
}: StarAskDialogProps) {
  const t = useThemeSurface();

  return (
    <Modal isOpen={isOpen} onClose={onLater} isCentered motionPreset="none">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent bg="transparent" boxShadow="none" maxW="380px" p={0}>
        <LiquidGlassCard px={5} py={4.5} data-star-ask-dialog="1">
          <VStack spacing={3} align="stretch">
            {/* 顶部蓝色长条：整条可点，点开 GitHub 并永久不再提醒 */}
            <Box
              as="button"
              onClick={onOpenRepo}
              display="block"
              w="100%"
              px={4}
              py={2.5}
              borderRadius="full"
              bg="#29B6F6"
              color="#062A3A"
              fontSize="14px"
              fontWeight="semibold"
              lineHeight="1.5"
              textAlign="center"
              cursor="pointer"
              border="none"
              boxShadow="0 8px 20px -10px rgba(41,182,246,0.85)"
              _hover={{ bg: "#4FC3F7" }}
              _active={{ transform: "scale(0.98)" }}
              transition="background 0.15s ease, transform 0.1s ease"
              data-star-ask-link="1"
              title={APP_REPO_URL}
            >
              使用 {count} 次啦，要不要点个 star？求求！
            </Box>

            {/* 表情包：黑色区域就是它（1.ico 转成的 PNG） */}
            <Box
              display="flex"
              justifyContent="center"
              data-star-ask-image="1"
            >
              <Image
                src="./star-please.png"
                alt="求求啦"
                draggable={false}
                w="200px"
                h="200px"
                borderRadius="16px"
                objectFit="cover"
                userSelect="none"
                boxShadow="0 10px 26px -14px rgba(0,0,0,0.65)"
              />
            </Box>

            {/* 左紫：下次再说；右紫：点过啦 */}
            <HStack justify="space-between" spacing={3} pt={1}>
              <Button
                flex={1}
                size="sm"
                h="36px"
                borderRadius="full"
                bg="rgba(139,92,246,0.22)"
                color="#E9D5FF"
                border="1px solid rgba(167,139,250,0.55)"
                fontSize="13px"
                fontWeight="medium"
                _hover={{ bg: "rgba(139,92,246,0.36)", color: "#fff" }}
                onClick={onLater}
                data-star-ask-later="1"
              >
                下次再说
              </Button>
              <Button
                flex={1}
                size="sm"
                h="36px"
                borderRadius="full"
                bg="rgba(139,92,246,0.22)"
                color="#E9D5FF"
                border="1px solid rgba(167,139,250,0.55)"
                fontSize="13px"
                fontWeight="medium"
                _hover={{ bg: "rgba(139,92,246,0.36)", color: "#fff" }}
                onClick={onDone}
                data-star-ask-done="1"
              >
                点过啦
              </Button>
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </ModalContent>
    </Modal>
  );
}
