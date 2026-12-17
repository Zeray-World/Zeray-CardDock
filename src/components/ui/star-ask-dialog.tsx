"use client";

/**
 * 求 Star 弹窗（启动次数达到 3 / 20 / 100 次时弹出）
 * ---------------------------------------------------
 * 由 MainLayout 在启动时调后端 launch_stats("on_launch") 触发；
 * 文案里的 N 是本次命中的里程碑次数（不是累计启动次数本身）。
 *
 * 布局：横向长方形（左边 Ciallo 文本 + 缩小图标；右边提示文案、项目链接、三个按钮）。
 * 配色：沿用主题（液态玻璃 / 毛玻璃 / 纯色 + 明暗模式），面板背景虚化。
 *
 * 四个操作（和用户约定一致）：
 *   - 蓝色项目链接「项目链接: https://github.com/Zeray-World/Zeray-CardDock」：
 *     点击用默认浏览器打开 GitHub，并写 opened=true，以后永远不再提醒；
 *   - 左边「下次再说」：只关掉本次，以后到 20 / 100 次仍会提醒；
 *   - 中间「点过啦」：写 done=true，以后永远不再提醒；
 *   - 右边「现在就去点」（主题色实底，最显眼）：打开 GitHub，并写 opened=true，
 *     以后永远不再提醒。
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
  useColorModeValue,
} from "@chakra-ui/react";
import { LiquidGlassCard } from "@/components/special/liquid-glass-card";
import { useThemeSurface } from "@/hooks/use-theme-surface";
import { APP_REPO_URL } from "@/config/app-info";

interface StarAskDialogProps {
  isOpen: boolean;
  /** 本次命中的启动次数（3 / 20 / 100） */
  count: number;
  /** 用户点左边「下次再说」 */
  onLater: () => void;
  /** 用户点中间「点过啦」 */
  onDone: () => void;
  /** 用户点项目链接或「现在就去点」（由上层负责打开浏览器并写 opened=true） */
  onOpenRepo: () => void;
}

export function StarAskDialog({
  isOpen,
  count,
  onLater,
  onDone,
  onOpenRepo,
}: StarAskDialogProps) {
  // 沿用主题的面板 token（背景虚化由 LiquidGlassCard 负责）
  const t = useThemeSurface();
  const linkColor = useColorModeValue("#2563EB", "#60A5FA");

  return (
    <Modal isOpen={isOpen} onClose={onLater} isCentered motionPreset="none">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent bg="transparent" boxShadow="none" maxW="620px" mx={4} p={0}>
        <LiquidGlassCard px={6} py={5} data-star-ask-dialog="1">
          <HStack align="center" spacing={5}>
            {/* 左边：Ciallo 文本在上，缩小后的表情包在下 */}
            <VStack spacing={1} align="center" flexShrink={0} w="136px">
              <Text
                fontSize="12px"
                fontWeight="bold"
                color={t.accent}
                letterSpacing="0.02em"
                whiteSpace="nowrap"
                data-star-ask-ciallo="1"
              >
                Ciallo～(∠・ω&lt; )⌒☆
              </Text>
              <Image
                src="./star-please.png"
                alt="求求啦"
                draggable={false}
                w="120px"
                h="120px"
                borderRadius="16px"
                objectFit="cover"
                userSelect="none"
                boxShadow="0 10px 26px -14px rgba(0,0,0,0.65)"
                data-star-ask-image="1"
              />
            </VStack>

            {/* 右边：提示文案 + 项目链接 + 三个按钮 */}
            <VStack align="stretch" spacing={3} flex={1} minW={0}>
              <Text
                fontSize="15px"
                fontWeight="semibold"
                color={t.cardText}
                lineHeight="1.5"
                data-star-ask-prompt="1"
              >
                使用 {count} 次啦，要不要点个 star？求求！
              </Text>

              {/* 项目链接：蓝色、可点击，点击打开 GitHub 并永久不再提醒 */}
              <Text fontSize="12.5px" color={t.cardTextSub} data-star-ask-link-row="1">
                项目链接:
                <a
                  href={APP_REPO_URL}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenRepo();
                  }}
                  style={{
                    color: linkColor,
                    fontWeight: 500,
                    textDecoration: "underline",
                    textUnderlineOffset: "2px",
                    cursor: "pointer",
                    marginLeft: "4px",
                    wordBreak: "break-all",
                  }}
                  data-star-ask-link="1"
                  title={APP_REPO_URL}
                >
                  {APP_REPO_URL}
                </a>
              </Text>

              {/* 三个按钮：下次再说 / 点过啦（主题次要按钮） + 现在就去点（主题色实底，最显眼） */}
              <HStack spacing={2.5} pt={1}>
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
                  bg={t.cardOverlayBg}
                  color={t.cardText}
                  border="1px solid"
                  borderColor={t.cardOverlayBorder}
                  fontSize="12.5px"
                  fontWeight="medium"
                  _hover={{ bg: t.cardOverlayBgHover, color: t.cardText }}
                  onClick={onDone}
                  data-star-ask-done="1"
                >
                  点过啦
                </Button>
                <Button
                  flex={1.15}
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
                  onClick={onOpenRepo}
                  data-star-ask-open-now="1"
                >
                  现在就去点
                </Button>
              </HStack>
            </VStack>
          </HStack>
        </LiquidGlassCard>
      </ModalContent>
    </Modal>
  );
}
