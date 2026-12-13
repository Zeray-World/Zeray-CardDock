/**
 * 「打开失败」错误对话框
 * ======================
 *
 * 为什么单独做这个而不是弹个 toast
 * ------------------------------
 * 用户原话：
 *   「先说内置查看器打开失败，之后打印出错误原因，右下角有一个复制，
 *    可以完整复制错误原因，方便发给别人分析，然后复制的左边有一个小按钮，
 *    点击之后就可以用内置查看器打开。」
 *
 * toast 的问题是：几秒就消失、文字截断、没法复制。
 * 而"系统默认打开失败"往往是**系统文件关联坏了**这类问题，
 * 用户需要把完整错误发给别人看才能定位，所以必须：
 *   1. 完整显示错误原文（可滚动、可选中）
 *   2. 一键复制全部
 *   3. 旁边直接给一个「用内置查看器打开」的补救按钮
 *
 * 典型触发场景（实测）：
 *   系统里 `.jpg` 的默认关联指向一个已不存在的 AppX 应用 →
 *   `os.startfile` 抛 `WinError 575 应用程序无法正常启动`。
 *   这时内置查看器反而是能用的（它自己解码，不依赖系统关联）。
 */

import {
  Box,
  Button,
  HStack,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Text,
  VStack,
} from "@chakra-ui/react";
import { AlertTriangle, Check, Copy, Eye } from "lucide-react";
import { useEffect, useState } from "react";
import type { LauncherItem } from "@/lib/launchers";

const PANEL_BG = "rgba(16,20,30,0.97)";
const TEXT_MAIN = "#F3F6FF";
const TEXT_SUB = "rgba(214,226,245,0.62)";
const DANGER = "#FF7A7A";

export interface OpenFailure {
  /** 打开的是哪张卡片 */
  item: LauncherItem;
  /** 用哪种方式打开失败的（用于文案：「系统默认程序」/「启动程序」） */
  via: string;
  /** 后端返回的完整错误信息（原样显示 + 可复制） */
  message: string;
}

interface OpenFailureDialogProps {
  failure: OpenFailure | null;
  onClose: () => void;
  /**
   * 用内置查看器打开这张卡（补救按钮）。
   * 不传 = 不显示这个按钮（比如目录卡没有"查看器"这回事）。
   */
  onOpenInternal?: (item: LauncherItem) => void;
}

/** 复制到剪贴板，返回是否成功（WebView2 里 navigator.clipboard 通常可用） */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 落到下面的兜底 */
  }
  // 兜底：老式 execCommand（WebView2 里一般用不到，但便宜）
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function OpenFailureDialog({
  failure,
  onClose,
  onOpenInternal,
}: OpenFailureDialogProps) {
  const [copied, setCopied] = useState(false);

  // 每次打开新错误时重置「已复制」状态
  useEffect(() => {
    if (failure) setCopied(false);
  }, [failure]);

  if (!failure) return null;

  const item = failure.item;
  const canOpenInternal = !!onOpenInternal && !item.isDir;

  /** 复制出去的内容：把上下文也带上，方便别人一眼看懂 */
  const fullText = [
    "【Zeray-CardDock 打开失败】",
    `卡片名称：${item.name}`,
    `文件路径：${item.path}`,
    `打开方式：${failure.via}`,
    `是否副本：${item.copied ? "是（library 里的副本）" : "否（引用原文件）"}`,
    "",
    "错误信息：",
    failure.message,
  ].join("\n");

  return (
    <Modal isOpen onClose={onClose} isCentered size="lg" motionPreset="scale">
      <ModalOverlay bg="rgba(6,10,20,0.72)" backdropFilter="blur(6px)" />
      <ModalContent
        mx={4}
        bg={PANEL_BG}
        border="1px solid rgba(255,122,122,0.38)"
        borderRadius="18px"
        backdropFilter="blur(26px) saturate(1.3)"
        boxShadow="0 30px 80px -30px rgba(0,0,0,0.95)"
        color={TEXT_MAIN}
        data-open-failure-dialog="1"
      >
        <ModalHeader fontSize="16px" fontWeight="bold" pb={1}>
          <HStack spacing={2}>
            <Box color={DANGER} display="grid" placeItems="center">
              <AlertTriangle size={17} />
            </Box>
            <Text>打不开这个文件</Text>
          </HStack>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={3} pt={1}>
          <VStack align="stretch" spacing={3}>
            <Box>
              <Text fontSize="12.5px" color={TEXT_SUB} noOfLines={2} title={item.path}>
                {item.name}
              </Text>
              <Text fontSize="11px" color="rgba(214,226,245,0.42)" noOfLines={1} title={item.path}>
                {item.path}
              </Text>
            </Box>

            <Box>
              <Text fontSize="11.5px" color={TEXT_SUB} mb={1}>
                用「{failure.via}」打开时出错，完整原因：
              </Text>
              {/* 错误原文：可选中、可滚动。不给 noOfLines 限制 —— 
                  用户要的就是"完整"看到它 */}
              <Box
                px={3}
                py={2.5}
                borderRadius="10px"
                bg="rgba(255,122,122,0.08)"
                border="1px solid rgba(255,122,122,0.26)"
                maxH="180px"
                overflowY="auto"
                userSelect="text"
                data-open-failure-message="1"
              >
                <Text
                  fontSize="11.5px"
                  color="rgba(255,214,214,0.95)"
                  whiteSpace="pre-wrap"
                  wordBreak="break-all"
                  lineHeight="tall"
                  fontFamily="ui-monospace, Consolas, monospace"
                >
                  {failure.message || "（后端没有返回具体原因）"}
                </Text>
              </Box>
            </Box>

            <Text fontSize="11px" color={TEXT_SUB} lineHeight="tall">
              常见原因：系统里这个文件类型的默认打开程序没设好、或指向了一个已经卸载的软件。
              可以点下面的「用内置查看器打开」应急，或者右键文件 →「打开方式」重新指定一个程序。
            </Text>
          </VStack>
        </ModalBody>

        <ModalFooter pt={1}>
          <HStack spacing={2} w="100%" justify="flex-end">
            <Button
              size="sm"
              variant="ghost"
              color={TEXT_SUB}
              _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
              onClick={onClose}
            >
              关闭
            </Button>

            {canOpenInternal && (
              <Button
                size="sm"
                variant="ghost"
                color="#BFD4FF"
                leftIcon={<Eye size={14} />}
                _hover={{ bg: "rgba(120,160,255,0.18)", color: "#fff" }}
                onClick={() => {
                  onOpenInternal?.(item);
                  onClose();
                }}
                data-open-failure-internal="1"
              >
                用内置查看器打开
              </Button>
            )}

            {/* 复制按钮在右下角（用户明确要求的位置），图标跟着状态变 ✓ */}
            <Button
              size="sm"
              bg={copied ? "rgba(72,187,120,0.22)" : "rgba(255,255,255,0.12)"}
              color={copied ? "#9AE6B4" : TEXT_MAIN}
              border="1px solid"
              borderColor={copied ? "rgba(72,187,120,0.45)" : "rgba(255,255,255,0.20)"}
              leftIcon={copied ? <Check size={14} /> : <Copy size={14} />}
              _hover={{ bg: copied ? "rgba(72,187,120,0.30)" : "rgba(255,255,255,0.20)" }}
              onClick={() => {
                void (async () => {
                  const ok = await copyText(fullText);
                  setCopied(ok);
                  if (!ok) {
                    // 复制失败也要让用户有办法拿到错误：全选那块文本手动复制
                    const el = document.querySelector(
                      "[data-open-failure-message]"
                    ) as HTMLElement | null;
                    if (el) {
                      const range = document.createRange();
                      range.selectNodeContents(el);
                      const sel = window.getSelection();
                      sel?.removeAllRanges();
                      sel?.addRange(range);
                    }
                  }
                })();
              }}
              data-open-failure-copy="1"
            >
              {copied ? "已复制" : "复制错误"}
            </Button>
          </HStack>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
