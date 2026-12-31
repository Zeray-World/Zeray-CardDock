// 从 src/components/home/launcher-tools.tsx 拆分：移动到分页弹窗
import {
  Box,
  Button,
  Flex,
  HStack,
  IconButton,
  Input,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Spinner,
  Text,
  VStack,
} from "@chakra-ui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { LauncherItem } from "@/lib/launchers";
import { ACCENT, TEXT_MAIN, TEXT_SUB, panelProps } from "./launcher-tool-common";

/* ------------------------------------------------------------------ */
/*                      移动到其它分页                                 */
/* ------------------------------------------------------------------ */

export interface MoveTarget {
  pageId: string;
  tabId: string;
  pageName: string;
  tabName: string;
}

export interface MoveToPageModalProps {
  isOpen: boolean;
  item: LauncherItem | null;
  /** 可选目标（已排除卡片当前所在的小分页） */
  targets: MoveTarget[];
  onClose: () => void;
  onMove: (target: MoveTarget) => void;
}

export function MoveToPageModal({ isOpen, item, targets, onClose, onMove }: MoveToPageModalProps) {
  const [picked, setPicked] = useState<string>("");

  useEffect(() => {
    if (!isOpen) return;
    setPicked("");
  }, [isOpen, item?.id]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="md" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="15px">
          移动到其它分页
          <Text as="span" fontSize="12px" fontWeight="normal" color={TEXT_SUB} ml={2}>
            「{item?.name ?? ""}」
          </Text>
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />
        <ModalBody pb={2}>
          {targets.length === 0 ? (
            <Text fontSize="12.5px" color={TEXT_SUB} lineHeight="tall">
              没有别的分页可放。先去「添加分页」建一个，再回来移动。
            </Text>
          ) : (
            <VStack align="stretch" spacing={1.5} maxH="320px" overflowY="auto" pr={1}>
              {targets.map((t) => {
                const key = `${t.pageId}|${t.tabId}`;
                const active = picked === key;
                return (
                  <HStack
                    key={key}
                    as="button"
                    spacing={2.5}
                    px={3}
                    py={2}
                    borderRadius="11px"
                    bg={active ? "rgba(var(--z-accent-rgb), 0.28)" : "var(--z-field-bg)"}
                    border="1px solid"
                    borderColor={active ? "rgba(var(--z-accent-rgb), 0.60)" : "var(--z-field-border)"}
                    color={TEXT_MAIN}
                    cursor="pointer"
                    transition="all 0.15s ease"
                    _hover={{ bg: active ? "rgba(var(--z-accent-rgb), 0.36)" : "var(--z-field-bg-hover)" }}
                    onClick={() => setPicked(key)}
                  >
                    <Text fontSize="9.5px" color={TEXT_SUB} flexShrink={0}>
                      {active ? "●" : "○"}
                    </Text>
                    <Text fontSize="12.5px" noOfLines={1}>
                      {t.pageName}
                      <Text as="span" color={TEXT_SUB}>
                        {" / "}
                        {t.tabName}
                      </Text>
                    </Text>
                  </HStack>
                );
              })}
            </VStack>
          )}
        </ModalBody>
        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "var(--z-field-bg-hover)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            bg={`linear-gradient(135deg, ${ACCENT} 0%, var(--z-accent-2) 100%)`}
            color="var(--z-on-accent)"
            _hover={{ filter: "brightness(1.08)" }}
            isDisabled={!picked}
            onClick={() => {
              const t = targets.find((x) => `${x.pageId}|${x.tabId}` === picked);
              if (t) onMove(t);
            }}
          >
            移动
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
