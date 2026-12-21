"use client";

/**
 * 关于页「项目作者」小彩蛋弹窗
 * --------------------------------
 * 外观沿用求 Star 弹窗（同一个 Modal + LiquidGlassCard + 主题 token），
 * 但只显示纯文本：上方居中提示文案，下方「知道啦」/「就点」两个按钮。
 * 文案由调用方（关于页点击计数逻辑）传入，三个触发节点共用本组件。
 */
import { Button, HStack, Modal, ModalContent, ModalOverlay, Text, VStack } from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { useThemeSurface } from "@/hooks/use-theme-surface";

interface AuthorEggDialogProps {
  isOpen: boolean;
  /** 纯文本提示文案 */
  text: string;
  /** 点「知道啦」或「就点」：都只是关掉弹窗，不打开浏览器 */
  onClose: () => void;
}

export function AuthorEggDialog({ isOpen, text, onClose }: AuthorEggDialogProps) {
  const t = useThemeSurface();

  return (
    // 只能点下方两个按钮关闭：点遮罩、按 Esc 一律无效（没有右上角关闭按钮）
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      isCentered
      motionPreset="none"
      closeOnOverlayClick={false}
      closeOnEsc={false}
    >
      <ModalOverlay bg="var(--z-overlay)" backdropFilter="var(--z-backdrop)" />
      <ModalContent bg="transparent" boxShadow="none" maxW="460px" mx={4} p={0}>
        <LiquidGlassCard px={6} py={5} data-author-egg-dialog="1">
          <VStack spacing={4} align="stretch">
            <Text
              fontSize="15px"
              fontWeight="semibold"
              color={t.cardText}
              lineHeight="1.7"
              textAlign="center"
              whiteSpace="pre-wrap"
              wordBreak="break-word"
              data-author-egg-text="1"
            >
              {text}
            </Text>
            <HStack spacing={2.5}>
              <Button
                flex={1}
                size="sm"
                h="36px"
                borderRadius="full"
                bg={t.cardOverlayBg}
                color={t.cardText}
                border="1px solid"
                borderColor={t.cardOverlayBorder}
                fontSize="12.5px"
                fontWeight="medium"
                _hover={{ bg: t.cardOverlayBgHover, color: t.cardText }}
                onClick={onClose}
                data-author-egg-close="1"
              >
                知道啦
              </Button>
              <Button
                flex={1}
                size="sm"
                h="36px"
                borderRadius="full"
                bg={t.accent}
                color={t.onAccent}
                border="1px solid"
                borderColor={t.accent}
                fontSize="12.5px"
                fontWeight="bold"
                boxShadow={`0 8px 20px -10px ${t.accent}`}
                _hover={{ filter: "brightness(1.08)" }}
                _active={{ transform: "scale(0.97)" }}
                onClick={onClose}
                data-author-egg-star="1"
              >
                就点
              </Button>
            </HStack>
          </VStack>
        </LiquidGlassCard>
      </ModalContent>
    </Modal>
  );
}
