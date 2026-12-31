// 从 src/components/home/launcher-modals.tsx 拆分：删除分页选择与通用确认弹窗
import {
  Box,
  Button,
  FormControl,
  FormHelperText,
  FormLabel,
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
  SimpleGrid,
  Spinner,
  Text,
  Tooltip,
  VStack,
} from "@chakra-ui/react";
import { AlertTriangle, Check, ImagePlus, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  LauncherIconView,
  PRESET_ICONS,
  isImageIcon,
  presetKeyOf,
} from "@/components/home/launcher-icons";
import { TEXT_MAIN, TEXT_SUB, panelProps } from "./modal-common";

/* ------------------------------------------------------------------ */
/*                       删除分页（选 + 二次确认）                        */
/* ------------------------------------------------------------------ */

export interface DeleteTabNode {
  tabId: string;
  name: string;
  icon: string;
  itemCount: number;
  /** 这次会连带删掉多少个 library 副本 */
  libraryCount: number;
  deletable: boolean;
  /** 不可删时的原因（主页 / 最后一个分页） */
  reason?: string;
}

export interface DeletePageNode {
  pageId: string;
  name: string;
  icon: string;
  /** 整页一起删时的统计 */
  itemCount: number;
  libraryCount: number;
  deletable: boolean;
  reason?: string;
  tabs: DeleteTabNode[];
}

export interface DeletePick {
  kind: "big" | "small";
  pageId: string;
  tabId?: string;
  name: string;
  itemCount: number;
  libraryCount: number;
}

export interface DeletePageModalProps {
  isOpen: boolean;
  nodes: DeletePageNode[];
  onClose: () => void;
  onDelete: (pick: DeletePick) => void;
}

/**
 * 删除分页：先出列表（左图标右名字），选中一个点「卸载」，
 * 再弹一层确认写清后果（条目全消失 + library 副本一起删），确认后才真删。
 */
export function DeletePageModal({ isOpen, nodes, onClose, onDelete }: DeletePageModalProps) {
  const [sel, setSel] = useState<DeletePick | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSel(null);
    setConfirming(false);
  }, [isOpen]);

  const pickRow = (node: DeletePageNode, tab?: DeleteTabNode) => {
    if (tab) {
      if (!tab.deletable) return;
      setSel({
        kind: "small",
        pageId: node.pageId,
        tabId: tab.tabId,
        name: tab.name,
        itemCount: tab.itemCount,
        libraryCount: tab.libraryCount,
      });
      return;
    }
    if (!node.deletable) return;
    setSel({
      kind: "big",
      pageId: node.pageId,
      name: node.name,
      itemCount: node.itemCount,
      libraryCount: node.libraryCount,
    });
  };

  const isSel = (node: DeletePageNode, tab?: DeleteTabNode) => {
    if (!sel) return false;
    if (tab) return sel.kind === "small" && sel.pageId === node.pageId && sel.tabId === tab.tabId;
    return sel.kind === "big" && sel.pageId === node.pageId;
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="md" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="16px" fontWeight="bold">
          {confirming ? "确认删除" : "删除分页"}
        </ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />

        <ModalBody pb={2}>
          {!confirming ? (
            <VStack align="stretch" spacing={2.5}>
              <Text fontSize="12px" color={TEXT_SUB}>
                选一个要删掉的分页。「主页」和「设置」不能删。
              </Text>
              <Box
                maxH="340px"
                overflowY="auto"
                pr={1}
                sx={{
                  "&::-webkit-scrollbar": { width: "5px" },
                  "&::-webkit-scrollbar-thumb": {
                    background: "rgba(255,255,255,0.18)",
                    borderRadius: "3px",
                  },
                }}
              >
                <VStack align="stretch" spacing={1.5}>
                  {nodes.map((node) => (
                    <Box key={node.pageId}>
                      {/* 大分页一行：点它 = 删整页 */}
                      <Box
                        as="button"
                        type="button"
                        w="100%"
                        textAlign="left"
                        onClick={() => pickRow(node)}
                        cursor={node.deletable ? "pointer" : "not-allowed"}
                        opacity={node.deletable ? 1 : 0.55}
                        px={3}
                        py={2.5}
                        borderRadius="12px"
                        border="1px solid"
                        borderColor={
                          isSel(node) ? "var(--z-accent)" : "rgba(255,255,255,0.10)"
                        }
                        bg={isSel(node) ? "var(--z-accent-soft)" : "rgba(255,255,255,0.04)"}
                        transition="all 0.15s ease"
                        _hover={
                          node.deletable
                            ? { bg: "rgba(255,255,255,0.09)" }
                            : { bg: "rgba(255,255,255,0.04)" }
                        }
                      >
                        <HStack spacing={2.5}>
                          <Flex
                            w="26px"
                            h="26px"
                            flexShrink={0}
                            align="center"
                            justify="center"
                            borderRadius="8px"
                            bg="rgba(255,255,255,0.10)"
                            color="#E6F0FF"
                          >
                            <LauncherIconView icon={node.icon} size={15} />
                          </Flex>
                          <Box flex={1} minW={0}>
                            <Text fontSize="13px" color={TEXT_MAIN} noOfLines={1}>
                              {node.name}
                            </Text>
                            <Text fontSize="11px" color={TEXT_SUB} mt={0.5}>
                              大分页 · {node.tabs.length} 个小分页 · {node.itemCount} 个条目
                              {node.libraryCount > 0 ? ` · ${node.libraryCount} 个副本` : ""}
                            </Text>
                          </Box>
                          {!node.deletable && (
                            <Text fontSize="11px" color="var(--z-text-muted)" flexShrink={0}>
                              {node.reason ?? "不能删"}
                            </Text>
                          )}
                        </HStack>
                      </Box>

                      {/* 小分页缩进一行一个 */}
                      <VStack align="stretch" spacing={1} pl={5} pr={0} mt={1}>
                        {node.tabs.map((tab) => (
                          <Box
                            key={tab.tabId}
                            as="button"
                            type="button"
                            w="100%"
                            textAlign="left"
                            onClick={() => pickRow(node, tab)}
                            cursor={tab.deletable ? "pointer" : "not-allowed"}
                            opacity={tab.deletable ? 1 : 0.5}
                            px={2.5}
                            py={2}
                            borderRadius="10px"
                            border="1px solid"
                            borderColor={
                              isSel(node, tab) ? "var(--z-accent)" : "transparent"
                            }
                            bg={isSel(node, tab) ? "var(--z-accent-soft)" : "transparent"}
                            transition="all 0.15s ease"
                            _hover={tab.deletable ? { bg: "rgba(255,255,255,0.07)" } : undefined}
                          >
                            <HStack spacing={2}>
                              <LauncherIconView icon={tab.icon} size={13} />
                              <Text fontSize="12.5px" color={TEXT_MAIN} noOfLines={1} flex={1}>
                                {tab.name}
                              </Text>
                              <Text fontSize="10.5px" color={TEXT_SUB} flexShrink={0}>
                                {tab.itemCount} 个
                                {!tab.deletable && tab.reason ? ` · ${tab.reason}` : ""}
                              </Text>
                            </HStack>
                          </Box>
                        ))}
                      </VStack>
                    </Box>
                  ))}
                </VStack>
              </Box>
            </VStack>
          ) : (
            <VStack align="stretch" spacing={2.5}>
              <Text fontSize="14px" color={TEXT_MAIN} fontWeight="medium">
                {sel?.kind === "big" ? `删除大分页「${sel.name}」？` : `删除分页「${sel?.name}」？`}
              </Text>
              <Text fontSize="12.5px" color={TEXT_SUB} lineHeight="tall">
                这个分页里的 <b style={{ color: "#FFC9C9" }}>{sel?.itemCount ?? 0} 个条目</b>会全部消失。
                {sel?.kind === "big" ? "它下面的小分页也会一起删掉。" : ""}
              </Text>
              {(sel?.libraryCount ?? 0) > 0 && (
                <Text fontSize="12.5px" color={TEXT_SUB} lineHeight="tall">
                  其中 <b style={{ color: "#FFC9C9" }}>{sel?.libraryCount} 个</b>是复制到程序根目录的，
                  它们在 <code>library/</code> 里的文件也会一起删除。
                </Text>
              )}
              <Text fontSize="12.5px" color="#FF9B9B" lineHeight="tall">
                此操作不可恢复。
              </Text>
            </VStack>
          )}
        </ModalBody>

        <ModalFooter pt={3}>
          {!confirming ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                mr={2}
                color={TEXT_SUB}
                _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
                onClick={onClose}
              >
                取消
              </Button>
              <Button
                size="sm"
                px={5}
                borderRadius="full"
                leftIcon={<Trash2 size={14} />}
                bg={sel ? "linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)" : "rgba(255,255,255,0.10)"}
                color={sel ? "#fff" : "rgba(255,255,255,0.45)"}
                _hover={sel ? { filter: "brightness(1.08)" } : undefined}
                _active={sel ? { transform: "scale(0.97)" } : undefined}
                isDisabled={!sel}
                onClick={() => setConfirming(true)}
              >
                卸载
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                mr={2}
                color={TEXT_SUB}
                _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
                onClick={() => setConfirming(false)}
              >
                返回
              </Button>
              <Button
                size="sm"
                px={5}
                borderRadius="full"
                leftIcon={<Trash2 size={14} />}
                bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
                color="#fff"
                _hover={{ filter: "brightness(1.08)" }}
                _active={{ transform: "scale(0.97)" }}
                onClick={() => sel && onDelete(sel)}
              >
                确认删除
              </Button>
            </>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                          确认弹窗                                    */
/* ------------------------------------------------------------------ */

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmText?: string;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmText = "删除",
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered size="sm" motionPreset="scale">
      <ModalOverlay bg="var(--z-overlay)" backdropFilter={`var(--z-backdrop)`} />
      <ModalContent {...panelProps} mx={4}>
        <ModalHeader fontSize="15px">{title}</ModalHeader>
        <ModalCloseButton
          color={TEXT_SUB}
          bg="transparent"
          borderRadius="full"
          _hover={{ bg: "rgba(255,255,255,0.12)", color: TEXT_MAIN }}
          _focus={{ boxShadow: "none" }}
        />
        <ModalBody pb={2}>
          <Text fontSize="13px" color={TEXT_SUB} lineHeight="tall" whiteSpace="pre-wrap">
            {description}
          </Text>
        </ModalBody>
        <ModalFooter pt={3}>
          <Button
            size="sm"
            variant="ghost"
            mr={2}
            color={TEXT_SUB}
            _hover={{ bg: "rgba(255,255,255,0.10)", color: TEXT_MAIN }}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            size="sm"
            px={5}
            borderRadius="full"
            bg="linear-gradient(135deg, #FF6B6B 0%, #E03B3B 100%)"
            color="#fff"
            boxShadow="0 8px 22px -10px rgba(224,59,59,0.95)"
            _hover={{ filter: "brightness(1.08)" }}
            _active={{ transform: "scale(0.97)" }}
            leftIcon={<X size={14} />}
            onClick={onConfirm}
          >
            {confirmText}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
